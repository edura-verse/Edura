import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { scopeOf } from '../../courses/http/courses.controller.js';
import { ACTIVITIES } from '../application/catalog.js';
import { LiteracyService } from '../application/literacy.service.js';

const id = z.string().uuid();
const level = z.number().int().min(1).max(3);

@RequireFeature('literacy')
@Controller('literacy')
export class LiteracyController {
  constructor(@Inject(LiteracyService) private readonly svc: LiteracyService) {}

  private student(a: AuthContext) {
    if (!a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return actorOf(a);
  }

  @SessionOnly()
  @Get('catalog')
  catalog() {
    return ACTIVITIES;
  }

  // ── Student ────────────────────────────────────────────────────────────
  @SessionOnly()
  @Get('mine')
  mine(@Auth() a: AuthContext) {
    return this.svc.mine(this.student(a));
  }

  @SessionOnly()
  @Post('sessions')
  @HttpCode(200)
  start(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.start(
      this.student(a),
      z.object({ activity: z.string().max(30), level, assignmentId: id.optional() }).parse(raw),
    );
  }

  @SessionOnly()
  @Get('sessions/:sessionId')
  session(@Auth() a: AuthContext, @Param('sessionId') sid: string) {
    return this.svc.session(this.student(a), id.parse(sid));
  }

  @SessionOnly()
  @Post('sessions/:sessionId/finish')
  @HttpCode(200)
  finish(@Auth() a: AuthContext, @Param('sessionId') sid: string, @Body() raw: unknown) {
    return this.svc.finish(
      this.student(a),
      id.parse(sid),
      z.object({ answers: z.record(z.string().max(20), z.string().max(20)) }).parse(raw).answers,
    );
  }

  // ── Teacher ────────────────────────────────────────────────────────────
  @RequirePermission('assessments:manage')
  @Post('assignments')
  @HttpCode(201)
  assign(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.assign(
      scopeOf(a),
      z
        .object({
          activity: z.string().max(30),
          level,
          dueOn: z.iso.date().nullable().optional(),
          classId: id.optional(),
          studentIds: z.array(id).max(500).optional(),
        })
        .parse(raw),
    );
  }

  @RequirePermission('assessments:read')
  @Get('assignments')
  assignments(@Auth() a: AuthContext) {
    return this.svc.assignments(scopeOf(a));
  }

  @RequirePermission('assessments:read')
  @Get('assignments/:assignmentId')
  review(@Auth() a: AuthContext, @Param('assignmentId') aid: string) {
    return this.svc.review(scopeOf(a), id.parse(aid));
  }
}
