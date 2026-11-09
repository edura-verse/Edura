import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { CoursesService, type Scope } from '../application/courses.service.js';

const id = z.string().uuid();
const createBody = z.object({
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().max(20).optional(),
  classId: id,
  teacherUserId: id.optional(),
});
const updateBody = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  code: z.string().trim().max(20).nullable().optional(),
  classId: id.optional(),
  teacherUserId: id.nullable().optional(),
});
const studentsBody = z.object({ studentUserIds: z.array(id).min(1).max(500) });

export const scopeOf = (a: AuthContext): Scope => ({
  ...actorOf(a),
  all: a.permissions.has('courses:manage'),
});

@Controller('courses')
export class CoursesController {
  constructor(@Inject(CoursesService) private readonly courses: CoursesService) {}

  @RequirePermission('courses:read')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.courses.list(scopeOf(a));
  }

  @RequirePermission('courses:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.courses.create(scopeOf(a), createBody.parse(raw));
  }

  @RequirePermission('courses:read')
  @Get(':id')
  get(@Auth() a: AuthContext, @Param('id') cid: string) {
    return this.courses.get(scopeOf(a), id.parse(cid));
  }

  @RequirePermission('courses:manage')
  @Patch(':id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') cid: string, @Body() raw: unknown) {
    await this.courses.update(scopeOf(a), id.parse(cid), updateBody.parse(raw));
  }

  @RequirePermission('courses:manage')
  @Get(':id/available-students')
  available(@Auth() a: AuthContext, @Param('id') cid: string) {
    return this.courses.availableStudents(scopeOf(a), id.parse(cid));
  }

  @RequirePermission('courses:manage')
  @Post(':id/students')
  @HttpCode(200)
  addStudents(@Auth() a: AuthContext, @Param('id') cid: string, @Body() raw: unknown) {
    return this.courses.addStudents(
      scopeOf(a),
      id.parse(cid),
      studentsBody.parse(raw).studentUserIds,
    );
  }
}
