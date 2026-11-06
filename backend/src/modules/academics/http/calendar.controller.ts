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
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { audiencesOf, CalendarService } from '../application/calendar.service.js';
import { isoDate, name, text, uuid } from './schemas.js';

const event = z
  .object({
    title: name,
    category: z.enum(['event', 'holiday', 'exam', 'meeting', 'deadline', 'other']).default('event'),
    startsOn: isoDate,
    endsOn: isoDate,
    description: text(2000).nullable().optional(),
    audience: z
      .array(z.enum(['staff', 'students', 'guardians']))
      .min(1)
      .default(['staff', 'students', 'guardians']),
  })
  .refine((e) => e.endsOn >= e.startsOn, {
    message: 'must not end before it starts',
    path: ['endsOn'],
  });
const create = z.intersection(event, z.object({ publish: z.boolean().optional() }));
const patch = z.object({
  title: name.optional(),
  category: z.enum(['event', 'holiday', 'exam', 'meeting', 'deadline', 'other']).optional(),
  startsOn: isoDate.optional(),
  endsOn: isoDate.optional(),
  description: text(2000).nullable().optional(),
  audience: z
    .array(z.enum(['staff', 'students', 'guardians']))
    .min(1)
    .optional(),
});
const q = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  category: z.string().max(20).optional(),
});

@Controller('calendar')
export class CalendarController {
  constructor(@Inject(CalendarService) private readonly svc: CalendarService) {}

  /** Managers see drafts; everyone else sees published events for their own audience only. */
  @SessionOnly()
  @Get()
  list(@Auth() a: AuthContext, @Query() query: unknown) {
    return this.svc.list(actorOf(a), {
      manager: a.permissions.has('academics:manage'),
      audiences: audiencesOf(a.roles),
      ...q.parse(query),
    });
  }

  @RequirePermission('academics:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(actorOf(a), create.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Patch(':id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.update(actorOf(a), uuid.parse(id), patch.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Post(':id/publish')
  @HttpCode(204)
  async publish(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.setStatus(actorOf(a), uuid.parse(id), 'published');
  }

  @RequirePermission('academics:manage')
  @Post(':id/unpublish')
  @HttpCode(204)
  async unpublish(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.setStatus(actorOf(a), uuid.parse(id), 'draft');
  }

  @RequirePermission('academics:manage')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.remove(actorOf(a), uuid.parse(id));
  }
}
