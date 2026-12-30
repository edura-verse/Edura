import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorIn, actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { PeopleToolsService } from '../application/people-tools.service.js';
import { allCampusesOwnerOnly } from './people.controller.js';

const id = z.string().uuid();
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('student-tools')
export class PeopleToolsController {
  constructor(@Inject(PeopleToolsService) private readonly tools: PeopleToolsService) {}

  @RequirePermission('people:read')
  @Get('students/:userId/family')
  family(@Auth() a: AuthContext, @Param('userId') uid: string) {
    return this.tools.family(actorOf(a), id.parse(uid));
  }

  @RequirePermission('people:manage')
  @Patch('guardian-links')
  @HttpCode(204)
  async relationship(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.tools.setRelationship(
      actorOf(a),
      z
        .object({
          guardianUserId: id,
          studentUserId: id,
          relationship: z.string().trim().min(2).max(40),
        })
        .parse(raw),
    );
  }

  @RequirePermission('people:manage')
  @Get('students/:userId/notes')
  notes(@Auth() a: AuthContext, @Param('userId') uid: string) {
    return this.tools.notes(actorOf(a), id.parse(uid));
  }

  @RequirePermission('people:manage')
  @Post('students/:userId/notes')
  @HttpCode(201)
  addNote(@Auth() a: AuthContext, @Param('userId') uid: string, @Body() raw: unknown) {
    return this.tools.addNote(
      actorOf(a),
      id.parse(uid),
      z
        .object({
          category: z.enum(['general', 'behaviour', 'health', 'achievement']).default('general'),
          body: z.string().trim().min(2).max(4000),
        })
        .parse(raw),
    );
  }

  /**
   * Reads a PDF or CSV list (raw bytes, Content-Type: application/octet-stream) into import rows.
   * Nothing is saved: the rows come back to be checked and then sent to the import below.
   */
  @RequirePermission('people:manage')
  @Post('import/read')
  @HttpCode(200)
  read(@Auth() a: AuthContext, @Body() body: unknown, @Query('kind') kind?: string) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    return this.tools.readImport(
      actorOf(a),
      z.enum(['students', 'staff']).parse(kind),
      new Uint8Array(body),
    );
  }

  /** Staff rows, checked then added like the Add staff form. `defaults` fill what a row leaves out. */
  @RequirePermission('people:manage')
  @Post('import/staff')
  @HttpCode(200)
  importStaff(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        rows: z.array(z.unknown()).min(1).max(300),
        dryRun: z.boolean().default(true),
        campusId: id.optional(),
        defaults: z
          .object({
            roleKey: z
              .string()
              .regex(/^[a-z][a-z0-9_]{1,40}$/)
              .optional(),
            salaryMinor: z.number().int().min(0).max(1_000_000_000).optional(),
          })
          .default({}),
      })
      .parse(raw);
    allCampusesOwnerOnly(a);
    return this.tools.importStaff(
      actorIn(a, b.campusId),
      b.rows,
      b.dryRun,
      b.defaults,
      a.permissions,
    );
  }

  /** Rows are checked first with `dryRun: true`; the same rows are then sent with `dryRun: false`. */
  @RequirePermission('people:manage')
  @Post('import/students')
  @HttpCode(200)
  import(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        rows: z.array(z.unknown()).min(1).max(2000),
        dryRun: z.boolean().default(true),
        campusId: id.optional(),
      })
      .parse(raw);
    return this.tools.importStudents(
      actorIn(a, b.campusId),
      b.rows,
      b.dryRun,
      a.roles.includes('owner'),
    );
  }

  @RequirePermission('people:manage')
  @Post('bulk')
  @HttpCode(200)
  bulk(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        kind: z.enum(['student', 'staff']),
        action: z.enum(['archive', 'restore']),
        userIds: z.array(id).min(1).max(200),
      })
      .parse(raw);
    return this.tools.bulk(actorOf(a), a.permissions, b.kind, b.action, b.userIds);
  }

  @RequirePermission('people:read')
  @Get('export/students.xlsx')
  async students(@Auth() a: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    reply
      .header('content-type', XLSX)
      .header('content-disposition', 'attachment; filename="students.xlsx"');
    return this.tools.exportStudents(actorOf(a));
  }

  @RequirePermission('people:read')
  @Get('export/staff.xlsx')
  async staff(@Auth() a: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    reply
      .header('content-type', XLSX)
      .header('content-disposition', 'attachment; filename="staff.xlsx"');
    return this.tools.exportStaff(actorOf(a));
  }
}
