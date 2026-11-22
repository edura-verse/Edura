import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorIn, actorOf } from '../../../platform/authz/actor.js';
import { PeopleToolsService } from '../application/people-tools.service.js';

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

  /** Rows are checked first with `dryRun: true`; the same rows are then sent with `dryRun: false`. */
  @RequirePermission('people:manage')
  @Post('import/students')
  @HttpCode(200)
  import(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        rows: z.array(z.unknown()).min(1).max(300),
        dryRun: z.boolean().default(true),
        campusId: id.optional(),
      })
      .parse(raw);
    return this.tools.importStudents(actorIn(a, b.campusId), b.rows, b.dryRun);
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
    return this.tools.bulk(actorOf(a), b.kind, b.action, b.userIds);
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
