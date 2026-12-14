import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import type { ApprovalActor } from '../../../../platform/approvals/engine.js';
import { Auth, type AuthContext, RequirePermission } from '../../../../platform/authz/access.js';
import { actorIn, actorOf } from '../../../../platform/authz/actor.js';
import { RequireFeature } from '../../../billing/http/require-feature.js';
import { name, uuid } from '../../http/schemas.js';
import { GenerationService } from '../application/generation.service.js';
import { SchedulingService } from '../application/scheduling.service.js';
import { VersionsService } from '../application/versions.service.js';

const day = z.number().int().min(1).max(7);
const roomType = z.enum(['classroom', 'lab', 'computer', 'hall']);
const campus = z.object({ campusId: uuid.optional() });
/** The caller as the approvals engine wants it (the actor plus the permissions held). */
const approver = (a: AuthContext): ApprovalActor => ({ ...actorOf(a), permissions: a.permissions });
/** The campus a call works in: the one picked, else the only campus an organization-level member has. */
const scoped = (a: AuthContext, q: unknown) => {
  const picked = campus.parse(q).campusId;
  return actorIn(a, picked ?? (a.orgLevel && a.campuses.length === 1 ? a.campuses[0]?.id : null));
};

const requirements = z.object({
  rows: z
    .array(
      z.object({
        classId: uuid,
        subjectId: uuid,
        periodsPerWeek: z.number().int().min(0).max(60).optional(),
        needsRoomType: roomType.nullable().optional(),
        allowDouble: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(1000),
});
const availability = z.object({
  cells: z
    .array(z.object({ day, periodId: uuid, kind: z.enum(['unavailable', 'preferred']) }))
    .max(500),
});
const limit = z.number().int().min(1).max(60).nullable();
const limits = z.object({ maxPerDay: limit, maxPerWeek: limit, maxConsecutive: limit });
const fixed = z.object({
  classId: uuid,
  subjectId: uuid,
  day,
  periodId: uuid,
  teacherUserId: uuid.nullable().optional(),
  roomId: uuid.nullable().optional(),
});
const generate = z.object({
  name: name.optional(),
  classIds: z.array(uuid).max(500).optional(),
  timeBudgetSec: z.number().int().min(5).max(120).optional(),
  seed: z
    .number()
    .int()
    .min(0)
    .max(2 ** 31 - 1)
    .optional(),
});
const draft = z.object({ name, from: z.enum(['empty', 'live']).default('empty') });
const entry = z.object({
  classId: uuid,
  subjectId: uuid,
  day,
  periodId: uuid,
  teacherUserId: uuid.nullable().optional(),
  roomId: uuid.nullable().optional(),
});
const slot = z.object({
  classId: uuid,
  day: z.coerce.number().int().min(1).max(7),
  periodId: uuid,
});
const view = z.object({
  classId: uuid.optional(),
  teacherUserId: uuid.optional(),
  roomId: uuid.optional(),
});

/**
 * Timetable generator (Standard plan and up). The manual editor in `TimetableController` stays on
 * every plan; everything here sits behind the `timetable_generator` plan feature.
 */
@RequireFeature('timetable_generator')
@Controller('timetable')
export class TimetableGenController {
  constructor(
    @Inject(SchedulingService) private readonly setup: SchedulingService,
    @Inject(GenerationService) private readonly gen: GenerationService,
    @Inject(VersionsService) private readonly versions: VersionsService,
  ) {}

  // ── scheduling setup ───────────────────────────────────────────────────
  @RequirePermission('academics:read')
  @Get('scheduling')
  getSetup(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.setup.getSetup(scoped(a, q));
  }

  @RequirePermission('academics:manage')
  @Put('scheduling/requirements')
  setRequirements(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.setup.setRequirements(actorIn(a, null), requirements.parse(raw).rows);
  }

  @RequirePermission('academics:manage')
  @Put('scheduling/availability/:staffUserId')
  @HttpCode(204)
  async setAvailability(
    @Auth() a: AuthContext,
    @Param('staffUserId') staffUserId: string,
    @Body() raw: unknown,
    @Query() q: unknown,
  ) {
    await this.setup.setAvailability(
      scoped(a, q),
      uuid.parse(staffUserId),
      availability.parse(raw).cells,
    );
  }

  @RequirePermission('academics:manage')
  @Put('scheduling/limits/:staffUserId')
  @HttpCode(204)
  async setLimits(
    @Auth() a: AuthContext,
    @Param('staffUserId') staffUserId: string,
    @Body() raw: unknown,
  ) {
    await this.setup.setLimits(actorIn(a, null), uuid.parse(staffUserId), limits.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Post('scheduling/fixed')
  @HttpCode(201)
  addFixed(@Auth() a: AuthContext, @Body() raw: unknown, @Query() q: unknown) {
    return this.setup.addFixed(scoped(a, q), fixed.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('scheduling/fixed/:id')
  @HttpCode(204)
  async removeFixed(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.setup.removeFixed(actorIn(a, null), uuid.parse(id));
  }

  // ── generating ─────────────────────────────────────────────────────────
  @RequirePermission('academics:manage')
  @Post('versions/generate')
  @HttpCode(202)
  generate(@Auth() a: AuthContext, @Body() raw: unknown, @Query() q: unknown) {
    return this.gen.start(scoped(a, q), generate.parse(raw));
  }

  // ── versions ───────────────────────────────────────────────────────────
  @RequirePermission('academics:read')
  @Get('versions')
  list(@Auth() a: AuthContext) {
    return this.versions.list(actorIn(a, null));
  }

  @RequirePermission('academics:manage')
  @Post('versions')
  @HttpCode(201)
  createDraft(@Auth() a: AuthContext, @Body() raw: unknown, @Query() q: unknown) {
    return this.versions.createDraft(scoped(a, q), draft.parse(raw));
  }

  @RequirePermission('academics:read')
  @Get('versions/:id')
  get(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.versions.get(actorIn(a, null), uuid.parse(id));
  }

  @RequirePermission('academics:read')
  @Get('versions/:id/entries')
  entries(@Auth() a: AuthContext, @Param('id') id: string, @Query() q: unknown) {
    return this.versions.entries(actorIn(a, null), uuid.parse(id), view.parse(q));
  }

  @RequirePermission('academics:read')
  @Get('versions/:id/check')
  check(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.versions.check(actorIn(a, null), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Put('versions/:id/entries')
  setEntry(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.versions.setEntry(actorIn(a, null), uuid.parse(id), entry.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('versions/:id/entries')
  clearEntry(@Auth() a: AuthContext, @Param('id') id: string, @Query() q: unknown) {
    const s = slot.parse(q);
    return this.versions.clearEntry(actorIn(a, null), uuid.parse(id), s.classId, s.day, s.periodId);
  }

  /** Sends the draft for approval (Approvals, kind `timetable_publish`); published at once when nobody else could approve. */
  @RequirePermission('academics:manage')
  @Post('versions/:id/submit')
  @HttpCode(200)
  submit(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.versions.submit(approver(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Post('versions/:id/withdraw')
  @HttpCode(204)
  async withdraw(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.versions.withdraw(approver(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Delete('versions/:id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.versions.remove(actorIn(a, null), uuid.parse(id));
  }
}
