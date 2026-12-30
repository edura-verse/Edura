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
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate, name, text, uuid } from '../../academics/http/schemas.js';
import { PeopleService } from '../../people/application/people.service.js';
import { HomeworkService } from '../application/homework.service.js';

const scope = (a: AuthContext) => ({ ...actorOf(a), admin: a.permissions.has('academics:manage') });
const create = z.object({
  classId: uuid,
  subjectId: uuid.optional(),
  title: name,
  instructions: text(3000).optional(),
  dueOn: isoDate,
  maxMarks: z.number().min(1).max(1000).optional(),
  attachmentRef: text(300).optional(),
});
const change = z
  .object({
    title: name.optional(),
    instructions: text(3000).nullable().optional(),
    dueOn: isoDate.optional(),
    maxMarks: z.number().min(1).max(1000).nullable().optional(),
    attachmentRef: text(300).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to change');
const grade = z.object({
  marks: z.number().min(0).max(1000).optional(),
  feedback: text(1000).optional(),
  /** Handed in on paper (true), or not after all (false). */
  handedIn: z.boolean().optional(),
});
const submit = z
  .object({ answer: text(5000).optional(), attachmentRef: text(300).optional() })
  .refine((b) => b.answer || b.attachmentRef, 'write an answer or add a link');

@Controller('homework')
export class HomeworkController {
  constructor(
    @Inject(HomeworkService) private readonly svc: HomeworkService,
    @Inject(PeopleService) private readonly people: PeopleService,
  ) {}

  @RequirePermission('homework:manage')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(scope(a));
  }

  /** What a due date may be for a class, and the date the form starts with. */
  @RequirePermission('homework:manage')
  @Get('dates')
  dates(@Auth() a: AuthContext, @Query('classId') classId?: string) {
    return this.svc.dates(scope(a), classId ? uuid.parse(classId) : undefined);
  }

  @RequirePermission('homework:manage')
  @Patch(':id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.update(scope(a), uuid.parse(id), change.parse(raw));
  }

  @RequirePermission('homework:manage')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.remove(scope(a), uuid.parse(id));
  }

  @RequirePermission('homework:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(scope(a), create.parse(raw));
  }

  /** Students and guardians: the homework of their own class(es). Scope comes from the session. */
  @SessionOnly()
  @Get('mine')
  async mine(@Auth() a: AuthContext) {
    const actor = actorOf(a);
    const kids = await this.people.ownedStudents(actor);
    return this.svc.forStudents(
      actor,
      kids.map((k) => k.userId),
    );
  }

  @SessionOnly()
  @Post(':id/submit')
  @HttpCode(200)
  async submit(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    if (!a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED'); // only students hand work in
    return this.svc.submit(actorOf(a), uuid.parse(id), submit.parse(raw));
  }

  @RequirePermission('homework:manage')
  @Get(':id')
  detail(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.detail(scope(a), uuid.parse(id));
  }

  @RequirePermission('homework:manage')
  @Put(':id/grade/:studentUserId')
  @HttpCode(204)
  async grade(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('studentUserId') sid: string,
    @Body() raw: unknown,
  ) {
    await this.svc.grade(scope(a), uuid.parse(id), uuid.parse(sid), grade.parse(raw));
  }
}
