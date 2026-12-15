import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, Public, SessionOnly } from '../../../platform/authz/access.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { ipKey } from '../../../platform/http/rate-limit.js';
import { phone } from '../../academics/http/schemas.js';
import { AdmissionFamilyService } from '../application/family.service.js';
import { PublicEnquiryService } from '../application/public.service.js';

const opt = <T extends z.ZodTypeAny>(s: T) =>
  z.preprocess((v) => (v === '' ? null : v), s.nullable().optional());
const name = z.string().trim().min(2).max(100);
const today = () => new Date().toISOString().slice(0, 10);

/** Enquiry fields only. `.strict()`: a field that is not on the form is refused, never ignored. */
const publicBody = z
  .object({
    childName: name,
    dateOfBirth: opt(
      isoDate.refine((d) => d >= '1995-01-01' && d <= today(), 'not a real date of birth'),
    ),
    gender: opt(z.enum(['male', 'female', 'other'])),
    desiredClass: opt(z.string().trim().max(60)),
    guardianName: name,
    guardianPhone: phone,
    guardianEmail: opt(z.string().trim().email().max(254)),
    message: opt(z.string().trim().max(1000)),
    campusId: opt(z.string().uuid()),
    idempotencyKey: z.string().uuid(),
    website: z.string().max(200).optional(),
    turnstileToken: z.string().max(2048).optional(),
  })
  .strict();

/** The public enquiry form of an organization (web: /{code}/enquire). No sign-in. */
@Controller('enquire')
export class PublicEnquiryController {
  constructor(@Inject(PublicEnquiryService) private readonly pub: PublicEnquiryService) {}

  @Public()
  @Get(':code')
  form(@Param('code') code: string, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('cache-control', 'no-store');
    return this.pub.form(code);
  }

  @Public()
  @Post(':code')
  @HttpCode(201)
  submit(
    @Param('code') code: string,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply.header('cache-control', 'no-store');
    return this.pub.submit(code, req.ip, ipKey(req.ip), publicBody.parse(raw));
  }
}

/** A guardian's view of their child's application status (web and phone). */
@Controller('me/admissions')
export class AdmissionFamilyController {
  constructor(@Inject(AdmissionFamilyService) private readonly family: AdmissionFamilyService) {}

  @SessionOnly()
  @Get()
  mine(@Auth() a: AuthContext) {
    if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
    if (!a.roles.includes('guardian')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return this.family.mine(a.institutionId, a.userId);
  }
}
