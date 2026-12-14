import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../../../platform/errors/app-error.js';
import { BillingService } from '../application/billing.service.js';

/** Feature keys held in plans.features (migration 0039). Basic features carry no key. */
export type Feature =
  | 'finance'
  | 'report_cards'
  | 'staff_attendance'
  | 'custom_roles'
  | 'library'
  | 'incidents'
  | 'requisitions'
  | 'learning'
  | 'literacy'
  | 'games'
  | 'meetings'
  // Student phone alerts in school hours (spec 2026-12-05).
  | 'phone_alerts'
  // More than one institute in the organization (Enterprise).
  | 'organizations'
  // Public API keys and webhooks (Enterprise, spec 2026-12-08 §6).
  | 'integrations'
  // os-s3: HR records, exit workflow and appraisals (Standard and up). Leave is on every plan.
  | 'hr'
  // os-s4: salary structures, payroll runs and payslips (Standard and up, decision D1).
  | 'payroll'
  // Admission CRM: enquiries, pipeline, public enquiry form (Standard and up; os-s5, D1).
  | 'admissions'
  // Templates, audience builder, campaigns, scheduling, channel providers and delivery reports (Standard and up).
  | 'comms_channels' // os-s6
  // Timetable generator, scheduling setup and versions (Standard and up; the manual editor is on every plan). os-s7
  | 'timetable_generator'
  // os-s8: stock, assets and purchase orders (Enterprise).
  | 'inventory'
  // os-s9: AI teacher suite (Enterprise, decision D1).
  | 'ai_teacher'
  // os-s10: organization reports, comparison and shared library; franchise billing (Enterprise, D1).
  | 'org_reports'
  | 'franchise';

const FEATURE_KEY = 'edura:feature';

/**
 * Runs after the global AuthGuard (controller guards always do), so req.auth is the verified
 * session. Fails closed: no session or no school means no feature.
 */
@Injectable()
export class PlanGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(BillingService) private readonly billing: BillingService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<Feature | undefined>(FEATURE_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!feature) return true;
    const auth = ctx.switchToHttp().getRequest<FastifyRequest>().auth;
    if (!auth?.institutionId) throw new AppError('TENANT_NOT_SELECTED');
    const plan = await this.billing.planOf(auth.institutionId, auth.userId);
    if (!plan.features.includes(feature))
      throw new AppError('PLAN_FEATURE_NOT_INCLUDED', { feature });
    return true;
  }
}

/** The route (or every route of the controller) belongs to a paid plan feature. */
export const RequireFeature = (feature: Feature) =>
  applyDecorators(SetMetadata(FEATURE_KEY, feature), UseGuards(PlanGuard));
