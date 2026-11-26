import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { isoDate, name, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { LibraryService } from '../application/library.service.js';

const book = z.object({
  isbn: z
    .string()
    .trim()
    .regex(/^[0-9Xx-]{10,17}$/, 'not an ISBN')
    .optional(),
  title: name,
  author: text(100).optional(),
  publisher: text(100).optional(),
  category: text(60).optional(),
  copies: z.number().int().min(1).max(1000),
});
const issue = z.object({ bookId: uuid, borrowerUserId: uuid, dueOn: isoDate });

@RequireFeature('library')
@Controller('library')
export class LibraryController {
  constructor(@Inject(LibraryService) private readonly svc: LibraryService) {}

  @RequirePermission('library:read')
  @Get('books')
  catalog(@Auth() a: AuthContext, @Query('q') q?: string) {
    return this.svc.catalog(actorOf(a), q?.slice(0, 80));
  }

  @RequirePermission('library:manage')
  @Post('books')
  @HttpCode(201)
  add(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.addBook(actorOf(a), book.parse(raw));
  }

  @RequirePermission('library:manage')
  @Patch('books/:id')
  @HttpCode(204)
  async copies(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.setCopies(
      actorOf(a),
      uuid.parse(id),
      z.object({ copies: z.number().int().min(0).max(1000) }).parse(raw).copies,
    );
  }

  @RequirePermission('library:manage')
  @Get('borrowers')
  borrowers(@Auth() a: AuthContext) {
    return this.svc.borrowers(actorOf(a));
  }

  @RequirePermission('library:read')
  @Get('loans')
  loans(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = z
      .object({ open: z.enum(['true', 'false']).optional(), borrowerUserId: uuid.optional() })
      .parse(q);
    return this.svc.loans(actorOf(a), {
      open: f.open === 'true',
      borrowerUserId: f.borrowerUserId,
    });
  }

  @RequirePermission('library:manage')
  @Post('loans')
  @HttpCode(201)
  issue(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.issue(actorOf(a), issue.parse(raw));
  }

  @RequirePermission('library:manage')
  @Post('loans/:id/return')
  @HttpCode(200)
  returnLoan(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.returnLoan(actorOf(a), uuid.parse(id));
  }
}
