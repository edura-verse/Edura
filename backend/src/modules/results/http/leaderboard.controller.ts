import { Body, Controller, Get, HttpCode, Inject, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { type BoardScope, LeaderboardService } from '../application/leaderboard.service.js';
import { PARTS, type Weights } from '../application/leaderboard-score.js';

const id = z.string().uuid();
const term = z.union([id, z.literal('year')]).optional();
const weights = z
  .object(Object.fromEntries(PARTS.map((p) => [p, z.number().int().min(0).max(100)])))
  .refine(
    (w) => Object.values(w).some((v) => (v as number) > 0),
    'give at least one part a weight',
  );

const scope = (a: AuthContext): BoardScope => ({
  ...actorOf(a),
  all:
    a.permissions.has('results:manage') ||
    a.permissions.has('results:approve') ||
    a.permissions.has('results:publish'),
});

/** Class leaderboard (spec 2026-12-08): staff see the whole class, students and guardians the top 10. */
@Controller('results/leaderboard')
export class LeaderboardController {
  constructor(@Inject(LeaderboardService) private readonly svc: LeaderboardService) {}

  @RequirePermission('results:read')
  @Get('classes')
  classes(@Auth() a: AuthContext) {
    return this.svc.classes(scope(a));
  }

  @RequirePermission('results:read')
  @Get('weights')
  weights(@Auth() a: AuthContext) {
    return this.svc.weights(actorOf(a));
  }

  @RequirePermission('results:manage')
  @Put('weights')
  @HttpCode(204)
  async setWeights(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.svc.setWeights(actorOf(a), weights.parse(raw) as Weights);
  }

  @SessionOnly()
  @Get('mine')
  mine(
    @Auth() a: AuthContext,
    @Query('studentId') studentId?: string,
    @Query('termId') termId?: string,
  ) {
    if (!a.roles.some((r) => r === 'student' || r === 'guardian'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return this.svc.mine(
      actorOf(a),
      studentId ? id.parse(studentId) : undefined,
      term.parse(termId || undefined),
    );
  }

  @RequirePermission('results:read')
  @Get()
  board(
    @Auth() a: AuthContext,
    @Query('classId') classId: string,
    @Query('termId') termId?: string,
  ) {
    return this.svc.board(scope(a), id.parse(classId), term.parse(termId || undefined));
  }
}
