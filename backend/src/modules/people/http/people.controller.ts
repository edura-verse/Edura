import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { PeopleService } from '../application/people.service.js';

// Pakistani mobile numbers: 03xx xxxxxxx, +92 3xx xxxxxxx, 0092 / 92 prefixes. Stored as +923xxxxxxxxx.
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .refine((v) => /^(\+92|0092|92|0)3\d{9}$/.test(v), 'must be a Pakistani mobile number')
  .transform((v) => `+92${v.slice(-10)}`);

const name = z.string().trim().min(2).max(100);
const email = z.string().trim().email().max(254);

const teacherBody = z.object({ name, email });
const studentBody = z.object({
  name,
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9._-]{2,29}$/),
  guardian: z.object({ name, email, phone }),
});

@Controller('people')
export class PeopleController {
  constructor(@Inject(PeopleService) private readonly people: PeopleService) {}

  private actor = (a: AuthContext) => ({
    institutionId: a.institutionId as string,
    userId: a.userId,
  });

  @RequirePermission('people:read')
  @Get('staff')
  staff(@Auth() a: AuthContext) {
    return this.people.listStaff(this.actor(a));
  }

  @RequirePermission('people:read')
  @Get('students')
  students(@Auth() a: AuthContext) {
    return this.people.listStudents(this.actor(a));
  }

  @RequirePermission('people:manage')
  @Post('teachers')
  @HttpCode(201)
  addTeacher(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.people.addTeacher(this.actor(a), teacherBody.parse(raw));
  }

  @RequirePermission('people:manage')
  @Post('students')
  @HttpCode(201)
  addStudent(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.people.addStudent(this.actor(a), studentBody.parse(raw));
  }

  @RequirePermission('people:manage')
  @Post(':membershipId/reset-password')
  @HttpCode(200)
  reset(@Auth() a: AuthContext, @Param('membershipId') id: string) {
    return this.people.resetPassword(this.actor(a), z.string().uuid().parse(id));
  }
}
