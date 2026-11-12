import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { CoursesService, type Scope } from '../application/courses.service.js';

const id = z.string().uuid();
/** One class (`classId`) or several (`classIds`): the course is created for each. */
const createBody = z
  .object({
    name: z.string().trim().min(2).max(100),
    code: z.string().trim().max(20).optional(),
    classId: id.optional(),
    classIds: z.array(id).min(1).max(200).optional(),
    teacherUserId: id.optional(),
  })
  .refine((b) => b.classId || b.classIds?.length, {
    message: 'choose at least one class',
    path: ['classIds'],
  });
const classesBody = z.object({ classIds: z.array(id).min(1).max(200) });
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
    const { classId, classIds, ...b } = createBody.parse(raw);
    return this.courses.create(scopeOf(a), {
      ...b,
      classIds: classIds ?? (classId ? [classId] : []),
    });
  }

  /** "Use these courses in other campuses" (organization level). Declared before :id routes. */
  @RequirePermission('courses:manage')
  @Post('copy-to-campuses')
  @HttpCode(200)
  copy(@Auth() a: AuthContext, @Body() raw: unknown) {
    const body = z.object({ fromCampusId: id, toCampusIds: z.array(id).min(1).max(50) }).parse(raw);
    if (!a.orgLevel) throw new AppError('CAMPUS_NOT_ALLOWED');
    const mine = (c: string) => a.campuses.some((x) => x.id === c);
    if (!mine(body.fromCampusId) || !body.toCampusIds.every(mine))
      throw new AppError('CAMPUS_NOT_ALLOWED');
    return this.courses.copyToCampuses(actorOf(a), {
      fromCampusId: body.fromCampusId,
      toCampusIds: [...new Set(body.toCampusIds)],
    });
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
  @Post(':id/classes')
  @HttpCode(200)
  addClasses(@Auth() a: AuthContext, @Param('id') cid: string, @Body() raw: unknown) {
    return this.courses.addClasses(scopeOf(a), id.parse(cid), classesBody.parse(raw).classIds);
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
