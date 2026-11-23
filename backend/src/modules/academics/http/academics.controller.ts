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
} from '@nestjs/common';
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
  name: name.optional(),
  level: z.number().int().min(0).max(14).nullable().optional(),
  capacity: z.number().int().min(1).max(500).nullable().optional(),
  classTeacherUserId: uuid.nullable().optional(),
});
const subject = z.object({
  name,
  code: text(20).optional(),
  category: text(50).optional(),
  description: text().optional(),
});
const subjectPatch = z.object({
  name: name.optional(),
  code: text(20).nullable().optional(),
  category: text(50).nullable().optional(),
  description: text().nullable().optional(),
  active: z.boolean().optional(),
});
const room = z.object({ name, capacity: z.number().int().min(1).max(1000).optional() });
const settings = z.object({
  displayName: name.nullable().optional(),
  address: text().nullable().optional(),
  phone: phone.nullable().optional(),
  email: z.string().trim().email().max(254).nullable().optional(),
  timezone: z
    .string()
    .refine((z) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: z });
        return true;
      } catch {
        return false;
      }
    }, 'unknown time zone')
    .optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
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
  @Put('academics/classes/:id/subjects/:subjectId')
  @HttpCode(204)
  async assignSubject(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    const { teacherUserId } = z
      .object({ teacherUserId: uuid.nullable().optional() })
      .parse(raw ?? {});
    await this.svc.assignSubject(actorOf(a), uuid.parse(id), uuid.parse(sid), teacherUserId);
  }

  @RequirePermission('academics:manage')
  @Delete('academics/classes/:id/subjects/:subjectId')
  @HttpCode(204)
  async unassignSubject(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
  ) {
    await this.svc.unassignSubject(actorOf(a), uuid.parse(id), uuid.parse(sid));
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

  // Subjects
  @RequirePermission('academics:read')
  @Get('academics/subjects')
  subjects(@Auth() a: AuthContext) {
    return this.svc.listSubjects(actorOf(a));
  }

  @RequirePermission('academics:manage')
  @Post('academics/subjects')
  @HttpCode(201)
  createSubject(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createSubject(actorOf(a), subject.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Patch('academics/subjects/:id')
  @HttpCode(204)
  async updateSubject(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateSubject(actorOf(a), uuid.parse(id), subjectPatch.parse(raw));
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
}
