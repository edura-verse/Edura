import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { AcademicsService } from '../application/academics.service.js';
import { isoDate, name, phone, text, uuid } from './schemas.js';

const session = z.object({
  name,
  startsOn: isoDate,
  endsOn: isoDate,
  isCurrent: z.boolean().optional(),
});
const term = z.object({
  sessionId: uuid,
  name,
  startsOn: isoDate,
  endsOn: isoDate,
  isCurrent: z.boolean().optional(),
});
const periodPatch = z
  .object({ name: name.optional(), startsOn: isoDate.optional(), endsOn: isoDate.optional() })
  .refine((p) => Object.keys(p).length > 0, 'nothing to change');
const section = z.object({
  name,
  sortOrder: z.number().int().min(0).max(1000).optional(),
  sessionId: uuid.optional(),
});
const copyStructure = z.object({
  fromSessionId: uuid,
  includeTeachers: z.boolean().default(false),
});
/** `?sessionId=` picks the academic year; absent means the current one. */
const yearQuery = (q: unknown) => z.object({ sessionId: uuid.optional() }).parse(q ?? {}).sessionId;
const klass = z
  .object({
    sectionId: uuid,
    // Left out: the level's own name ("Grade 5").
    name: name.optional(),
    /** Place on the PG..Grade 12 ladder (CLASS_LEVELS index); left out for a custom class. */
    level: z.number().int().min(0).max(14).optional(),
    capacity: z.number().int().min(1).max(500).optional(),
    classTeacherUserId: uuid.optional(),
  })
  .refine((k) => k.name !== undefined || k.level !== undefined, {
    path: ['name'],
    message: 'a class needs a name or a level',
  });
const klassPatch = z.object({
  sectionId: uuid.optional(),
  name: name.optional(),
  level: z.number().int().min(0).max(14).nullable().optional(),
  capacity: z.number().int().min(1).max(500).nullable().optional(),
  classTeacherUserId: uuid.nullable().optional(),
});
const roomType = z.enum(['classroom', 'lab', 'computer', 'hall']);
const room = z.object({
  name,
  capacity: z.number().int().min(1).max(1000).optional(),
  roomType: roomType.optional(), // os-s7
});
const roomPatch = z
  .object({
    name: name.optional(),
    capacity: z.number().int().min(1).max(1000).nullable().optional(),
    roomType: roomType.optional(),
  })
  .refine((r) => Object.keys(r).length > 0, 'nothing to change');
/** ISO 4217, as the server's own ICU lists it. */
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const settings = z.object({
  displayName: name.nullable().optional(),
  address: text().nullable().optional(),
  city: text(100).nullable().optional(),
  phone: phone.nullable().optional(),
  email: z.string().trim().email().max(254).nullable().optional(),
  // An IANA name as it is written ("Asia/Karachi"), never an abbreviation or another spelling.
  timezone: z
    .string()
    .refine((z) => {
      if (!/^(UTC|[A-Z][A-Za-z_-]+(\/[A-Z][A-Za-z0-9_+-]+)+)$/.test(z)) return false;
      try {
        new Intl.DateTimeFormat('en', { timeZone: z });
        return true;
      } catch {
        return false;
      }
    }, 'choose a time zone from the list')
    .optional(),
  currency: z
    .string()
    .refine((c) => CURRENCIES.has(c), 'choose a currency from the list')
    .optional(),
  locale: z.enum(['en', 'ur']).optional(),
  brandColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  passingPercent: z.number().int().min(1).max(100).optional(),
  workingDays: z.array(z.coerce.number().int().min(1).max(7)).min(1).max(7).optional(),
});

/** The owner's first-run branding step: a name and a colour are both required. */
const branding = z.object({
  displayName: z.string().trim().min(2).max(100),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const LOGO_MAX = 500 * 1024;
/** PNG or JPEG only, judged by the file's own bytes rather than what the browser claims. */
function logoType(b: Buffer) {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

@Controller()
export class AcademicsController {
  constructor(@Inject(AcademicsService) private readonly svc: AcademicsService) {}

  // Settings
  @RequirePermission('settings:read')
  @Get('settings')
  getSettings(@Auth() a: AuthContext) {
    return this.svc.getSettings(actorOf(a));
  }

  @RequirePermission('settings:manage')
  @Put('settings')
  @HttpCode(204)
  async putSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.svc.updateSettings(actorOf(a), settings.parse(raw));
  }

  /**
   * Saves the name and colour everyone sees and marks the organization's branding as chosen, which
   * opens the portal for an owner who was held on the Branding screen. Safe to repeat: it is also how
   * the Branding tab saves later.
   */
  @RequirePermission('settings:manage')
  @Put('settings/branding')
  @HttpCode(204)
  async putBranding(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.svc.confirmBranding(actorOf(a), branding.parse(raw));
  }

  /** The school logo printed on fee vouchers: raw PNG or JPEG bytes, at most 500 KB. */
  @RequirePermission('settings:manage')
  @Put('settings/logo')
  @HttpCode(204)
  async putLogo(@Auth() a: AuthContext, @Body() body: unknown) {
    if (!Buffer.isBuffer(body)) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    if (body.length > LOGO_MAX) throw new AppError('PAYLOAD_TOO_LARGE');
    const type = logoType(body);
    if (!type) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    await this.svc.updateSettings(actorOf(a), { logo: body, logoType: type });
  }

  @RequirePermission('settings:manage')
  @Delete('settings/logo')
  @HttpCode(204)
  async deleteLogo(@Auth() a: AuthContext) {
    await this.svc.updateSettings(actorOf(a), { logo: null, logoType: null });
  }

  @RequirePermission('settings:read')
  @Get('settings/logo')
  async getLogo(@Auth() a: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const logo = await this.svc.logo(actorOf(a));
    if (!logo) throw new AppError('RESOURCE_NOT_FOUND');
    reply
      .header('content-type', logo.type)
      .header('cache-control', 'private, no-cache')
      .header('x-content-type-options', 'nosniff');
    return logo.bytes;
  }

  // Academic periods
  @RequirePermission('academics:read')
  @Get('academics/sessions')
  sessions(@Auth() a: AuthContext) {
    return this.svc.listSessions(actorOf(a));
  }

  @RequirePermission('academics:manage')
  @Post('academics/sessions')
  @HttpCode(201)
  createSession(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createSession(actorOf(a), session.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Post('academics/sessions/:id/current')
  @HttpCode(204)
  async currentSession(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.setCurrentSession(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Post('academics/sessions/:id/copy-structure')
  @HttpCode(200)
  copyStructure(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.svc.copyStructure(actorOf(a), uuid.parse(id), copyStructure.parse(raw));
  }

  /** "Use this class structure in other campuses" (organization level). */
  @RequirePermission('academics:manage')
  @Post('academics/sessions/:id/copy-to-campuses')
  @HttpCode(200)
  copyToCampuses(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const body = z
      .object({ fromCampusId: uuid, toCampusIds: z.array(uuid).min(1).max(50) })
      .parse(raw);
    if (!a.orgLevel) throw new AppError('CAMPUS_NOT_ALLOWED');
    const mine = (c: string) => a.campuses.some((x) => x.id === c);
    if (!mine(body.fromCampusId) || !body.toCampusIds.every(mine))
      throw new AppError('CAMPUS_NOT_ALLOWED');
    return this.svc.copyToCampuses(actorOf(a), {
      fromSessionId: uuid.parse(id),
      fromCampusId: body.fromCampusId,
      toCampusIds: [...new Set(body.toCampusIds)],
    });
  }

  @RequirePermission('academics:manage')
  @Patch('academics/sessions/:id')
  @HttpCode(204)
  async updateSession(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateSession(actorOf(a), uuid.parse(id), periodPatch.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('academics/sessions/:id')
  @HttpCode(204)
  async deleteSession(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.deleteSession(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Patch('academics/terms/:id')
  @HttpCode(204)
  async updateTerm(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateTerm(actorOf(a), uuid.parse(id), periodPatch.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('academics/terms/:id')
  @HttpCode(204)
  async deleteTerm(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.deleteTerm(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Post('academics/terms')
  @HttpCode(201)
  createTerm(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createTerm(actorOf(a), term.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Post('academics/terms/:id/current')
  @HttpCode(204)
  async currentTerm(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.setCurrentTerm(actorOf(a), uuid.parse(id));
  }

  // Sections
  @RequirePermission('academics:read')
  @Get('academics/sections')
  sections(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.listSections(actorOf(a), yearQuery(q));
  }

  @RequirePermission('academics:manage')
  @Post('academics/sections')
  @HttpCode(201)
  createSection(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createSection(actorOf(a), section.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('academics/sections/:id')
  @HttpCode(204)
  async deleteSection(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.deleteSection(actorOf(a), uuid.parse(id));
  }

  // Classes
  @RequirePermission('academics:read')
  @Get('academics/classes')
  classes(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.listClasses(actorOf(a), yearQuery(q));
  }

  @RequirePermission('academics:manage')
  @Post('academics/classes')
  @HttpCode(201)
  createClass(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createClass(actorOf(a), klass.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Get('academics/unassigned-students')
  unassigned(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.unassignedStudents(actorOf(a), yearQuery(q));
  }

  @RequirePermission('academics:read')
  @Get('academics/classes/:id')
  classDetail(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.classDetail(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Patch('academics/classes/:id')
  @HttpCode(204)
  async updateClass(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateClass(actorOf(a), uuid.parse(id), klassPatch.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('academics/classes/:id')
  @HttpCode(204)
  async deleteClass(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.deleteClass(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Post('academics/classes/:id/students')
  @HttpCode(200)
  enrol(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const { studentUserIds } = z
      .object({ studentUserIds: z.array(uuid).min(1).max(500) })
      .parse(raw);
    return this.svc.enrol(actorOf(a), uuid.parse(id), studentUserIds);
  }

  @RequirePermission('academics:manage')
  @Patch('academics/classes/:id/students/:userId')
  @HttpCode(204)
  async setRollNo(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('userId') uid: string,
    @Body() raw: unknown,
  ) {
    const { rollNo } = z.object({ rollNo: z.string().trim().min(1).max(20).nullable() }).parse(raw);
    await this.svc.setRollNo(actorOf(a), uuid.parse(id), uuid.parse(uid), rollNo);
  }

  @RequirePermission('academics:read')
  @Get('academics/students/:userId/classes')
  studentHistory(@Auth() a: AuthContext, @Param('userId') uid: string) {
    return this.svc.studentHistory(actorOf(a), uuid.parse(uid));
  }

  @RequirePermission('academics:manage')
  @Delete('academics/classes/:id/students/:userId')
  @HttpCode(204)
  async unenrol(@Auth() a: AuthContext, @Param('id') id: string, @Param('userId') uid: string) {
    await this.svc.removeFromClass(actorOf(a), uuid.parse(id), uuid.parse(uid));
  }

  // Subjects: read-only. A subject is made from a course's name (database trigger, 0071).
  @RequirePermission('academics:read')
  @Get('academics/subjects')
  subjects(@Auth() a: AuthContext) {
    return this.svc.listSubjects(actorOf(a));
  }

  // Rooms
  @RequirePermission('academics:read')
  @Get('academics/rooms')
  rooms(@Auth() a: AuthContext) {
    return this.svc.listRooms(actorOf(a));
  }

  @RequirePermission('academics:manage')
  @Post('academics/rooms')
  @HttpCode(201)
  createRoom(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createRoom(actorOf(a), room.parse(raw));
  }

  // os-s7: change a room's name, seats or type (the generator matches lessons to room types).
  @RequirePermission('academics:manage')
  @Patch('academics/rooms/:id')
  @HttpCode(204)
  async updateRoom(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateRoom(actorOf(a), uuid.parse(id), roomPatch.parse(raw));
  }
}
