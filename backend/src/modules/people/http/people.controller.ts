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
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorIn, actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { SecurityService } from '../../../platform/security/security.service.js';
import { PeopleService } from '../application/people.service.js';
import { SignInService } from '../application/sign-in.service.js';

// Pakistani mobile numbers: 03xx xxxxxxx, +92 3xx xxxxxxx, 0092 / 92 prefixes. Stored as +923xxxxxxxxx.
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .refine((v) => /^(\+92|0092|92|0)3\d{9}$/.test(v), 'must be a Pakistani mobile number')
  .transform((v) => `+92${v.slice(-10)}`);

const name = z.string().trim().min(2).max(100);
const email = z.string().trim().email().max(254);

// At organization level the add forms pick the campus; inside a campus it is implied.
const campusId = z.string().uuid().optional();
const optText = (n: number) => z.string().trim().max(n).nullable().optional();
/** The school's custom fields by key; each value is checked against its definition in the service. */
const custom = z
  .record(z.string().max(40), z.union([z.string().max(500), z.number(), z.boolean(), z.null()]))
  .optional();
const salary = z.number().int().min(0).max(1_000_000_000);
/** Employment details: asked when a staff member is added, editable later (PATCH .../profile). */
const staffProfile = z.object({
  employeeId: optText(30),
  designation: optText(100),
  department: optText(100),
  phone: phone.nullable().optional(),
  qualifications: optText(300),
  joinedOn: isoDate.nullable().optional(),
  // Monthly, in paisa (up to PKR 10 million). Required for new staff and never cleared afterwards.
  // An emptied field (null) leaves the salary as it is: a salary can be changed, not cleared.
  salaryMinor: salary
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  specialization: optText(200),
  subjectIds: z.array(z.string().uuid()).max(40).optional(),
  custom,
});
/** Adding someone: the details are asked up front, and the monthly salary is compulsory. */
const newStaffDetails = staffProfile.extend({ salaryMinor: salary });
// Without an email a staff member gets a username; they add their own at first sign-in.
const teacherBody = z.object({
  name,
  email: email.optional(),
  campusId,
  details: newStaffDetails,
});
/** A parent's details: all optional (spec 2026-12-15 §2.2); without an email the parent gets a username. */
const guardianForm = z
  .object({ name: name.optional(), email: email.optional(), phone: phone.optional() })
  .default({});
/** One row of a bulk student import (spec 2026-12-15 §4.4). */
export const importRow = z.object({
  name,
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9._-]{2,29}$/),
  classId: z.string().uuid().optional(),
  /**
   * What the file says about where the student goes. A row that names a class and has no `classId`
   * is refused with the reason; it is never added without a class by accident.
   */
  place: z
    .object({
      className: z.string().max(100),
      section: z.string().max(100),
      campus: z.string().max(100),
    })
    .partial()
    .optional(),
  guardian: guardianForm.optional(),
  profile: z.unknown().optional(),
  /** "Already added?" ticked: add it although a student of that name is in the class. */
  confirmDuplicate: z.boolean().optional(),
});
/** One enrolment form (Add student, and each form in the Student Store). */
export const studentForm = z.object({
  name,
  email: email.optional(),
  phone: phone.optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9._-]{2,29}$/),
  guardian: guardianForm,
  placement: z
    .object({
      classId: z.string().uuid(),
      rollNo: z.string().trim().min(1).max(20),
    })
    .optional(),
  custom,
});
const studentBody = z.object({
  name,
  email: email.optional(),
  phone: phone.optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9._-]{2,29}$/),
  guardian: guardianForm,
  campusId,
  placement: z
    .object({
      classId: z.string().uuid(),
      rollNo: z.string().trim().min(1).max(20),
    })
    .optional(),
  custom,
});

export const staffBody = z.object({
  name,
  email: email.optional(),
  roleKey: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  campusId,
  details: newStaffDetails,
});
export const studentProfile = z.object({
  admissionNo: optText(30),
  gender: z.enum(['male', 'female', 'other']).nullable().optional(),
  // A student cannot be born in the future (or before 1950).
  dateOfBirth: isoDate
    .refine((d) => d >= '1950-01-01' && d <= new Date().toISOString().slice(0, 10), {
      message: 'must be a real date of birth',
    })
    .nullable()
    .optional(),
  phone: phone.nullable().optional(),
  address: optText(300),
  emergencyName: optText(100),
  emergencyPhone: phone.nullable().optional(),
  custom,
});
const listQ = z.object({ archived: z.enum(['true', 'false']).optional() });
const uid = z.string().uuid();

/**
 * Staff added at organization level without a campus get their role in every campus (see
 * createMembership); like every "All campuses" choice, only the owner may make it. A picked campus
 * has already narrowed the session to that campus (AuthGuard), so orgLevel means none was picked.
 */
export function allCampusesOwnerOnly(a: AuthContext) {
  // An Institute Administrator runs their whole institute, so they may choose it too.
  if (a.orgLevel && !a.roles.some((r) => r === 'owner' || r === 'institute_admin'))
    throw new AppError('CAMPUS_SHARED_OWNER_ONLY');
}

@Controller('people')
export class PeopleController {
  constructor(
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(SignInService) private readonly signIn: SignInService,
  ) {}

  private actor = actorOf;

  @RequirePermission('people:read')
  @Get('staff')
  async staff(@Auth() a: AuthContext, @Query() q: unknown) {
    const rows = await this.people.listStaff(this.actor(a), {
      archived: listQ.parse(q).archived === 'true',
    });
    // Salaries belong to payroll (os-s4): only payroll:read holders see them, and each person their own.
    return a.permissions.has('payroll:read')
      ? rows
      : rows.map((r) => ({ ...r, salaryMinor: r.userId === a.userId ? r.salaryMinor : null }));
  }

  @RequirePermission('people:read')
  @Get('students')
  students(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.people.listStudents(this.actor(a), {
      archived: listQ.parse(q).archived === 'true',
    });
  }

  @RequirePermission('people:manage')
  @Post('staff')
  @HttpCode(201)
  addStaff(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { campusId: c, ...body } = staffBody.parse(raw);
    allCampusesOwnerOnly(a);
    return this.people.addStaff(actorIn(a, c), body, a.permissions);
  }

  /** Never-paid students only (pending payment, on no quote). */
  @RequirePermission('people:manage')
  @Delete('students/:userId')
  @HttpCode(204)
  async deletePending(@Auth() a: AuthContext, @Param('userId') id: string) {
    await this.people.deletePending(this.actor(a), uid.parse(id));
  }

  @RequirePermission('people:manage')
  @Patch('students/:userId/profile')
  @HttpCode(204)
  async studentProfile(@Auth() a: AuthContext, @Param('userId') id: string, @Body() raw: unknown) {
    await this.people.updateStudentProfile(this.actor(a), uid.parse(id), studentProfile.parse(raw));
  }

  @RequirePermission('people:manage')
  @Patch('staff/:userId/profile')
  @HttpCode(204)
  async staffProfile(@Auth() a: AuthContext, @Param('userId') id: string, @Body() raw: unknown) {
    await this.people.updateStaffProfile(this.actor(a), uid.parse(id), staffProfile.parse(raw));
  }

  @RequirePermission('people:manage')
  @Post(':kind/:userId/archive')
  @HttpCode(200)
  archive(@Auth() a: AuthContext, @Param('kind') kind: string, @Param('userId') id: string) {
    return this.people.setArchived(
      this.actor(a),
      a.permissions,
      z.enum(['student', 'staff']).parse(kind),
      uid.parse(id),
      true,
    );
  }

  @RequirePermission('people:manage')
  @Post(':kind/:userId/restore')
  @HttpCode(200)
  restore(@Auth() a: AuthContext, @Param('kind') kind: string, @Param('userId') id: string) {
    return this.people.setArchived(
      this.actor(a),
      a.permissions,
      z.enum(['student', 'staff']).parse(kind),
      uid.parse(id),
      false,
    );
  }

  @RequirePermission('people:manage')
  @Post('teachers')
  @HttpCode(201)
  addTeacher(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { campusId: c, ...body } = teacherBody.parse(raw);
    allCampusesOwnerOnly(a);
    return this.people.addTeacher(actorIn(a, c), body);
  }

  @RequirePermission('people:manage')
  @Post('students')
  @HttpCode(201)
  addStudent(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { campusId: c, ...body } = studentBody.parse(raw);
    return this.people.addStudent(actorIn(a, c), body);
  }

  /** Printable sign-in details (new temporary passwords) for students who never set their own. */
  @RequirePermission('people:manage')
  @Post('students/sign-in-sheet')
  @HttpCode(200)
  signInSheet(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { userIds } = z.object({ userIds: z.array(uid).min(1).max(500) }).parse(raw);
    return this.signIn.sheet(this.actor(a), a.permissions, userIds);
  }

  @RequirePermission('people:manage')
  @Post('students/:userId/send-sign-in')
  @HttpCode(200)
  sendSignIn(@Auth() a: AuthContext, @Param('userId') id: string) {
    return this.signIn.sendToParent(this.actor(a), a.permissions, uid.parse(id));
  }

  /** Name (staff and students) or email (Super Admin only) typed wrongly. */
  @RequirePermission('people:manage')
  @Patch(':userId/account')
  @HttpCode(204)
  async account(@Auth() a: AuthContext, @Param('userId') id: string, @Body() raw: unknown) {
    const body = z
      .object({ name: name.nullish(), email: email.nullish() })
      .refine((b) => b.name || b.email, 'nothing to change')
      .parse(raw);
    await this.signIn.correct(
      this.actor(a),
      a.permissions,
      a.roles.includes('owner'),
      uid.parse(id),
      { name: body.name ?? undefined, email: body.email ?? undefined },
    );
  }

  @RequirePermission('people:manage')
  @Post(':membershipId/reset-password')
  @HttpCode(200)
  async reset(@Auth() a: AuthContext, @Param('membershipId') id: string) {
    const { tempPassword, userId } = await this.people.resetPassword(
      this.actor(a),
      a.permissions,
      z.string().uuid().parse(id),
    );
    this.security.clearAccount(userId); // a new temporary password ends any wait at once
    return { tempPassword }; // the person's id is not the client's business
  }
}
