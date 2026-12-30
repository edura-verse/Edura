import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { LibraryService } from '../application/library.service.js';

const book = z.object({
  isbn: z
    .string()
    .trim()
    .regex(/^[0-9Xx-]{10,17}$/, 'not an ISBN')
    .optional(),
  title: z.string().trim().min(1).max(200),
  author: text(100).optional(),
  publisher: text(100).optional(),
  category: text(60).optional(),
  copies: z.number().int().min(1).max(1000),
});
// Cells as the file has them: the service says what is wrong with each, so the lengths here are only a ceiling.
const cell = z.string().max(2000).optional();
const importBody = z.object({
  rows: z
    .array(
      z.object({
        isbn: cell,
        title: cell,
        author: cell,
        publisher: cell,
        category: cell,
        copies: cell,
      }),
    )
    .min(1)
    .max(2000),
  dryRun: z.boolean(),
});
const fileFormat = z.enum(['csv', 'xlsx']).default('xlsx');
const TYPES = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const download = (reply: FastifyReply, format: 'csv' | 'xlsx', name: string) => {
  reply.header('content-type', TYPES[format]);
  reply.header('content-disposition', `attachment; filename="${name}.${format}"`);
};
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

  /** Reads a CSV or Excel catalogue (raw bytes) into rows and a guess at its columns. */
  @RequirePermission('library:manage')
  @Post('import/read')
  @HttpCode(200)
  read(@Body() body: unknown) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    return this.svc.readImport(new Uint8Array(body));
  }

  @RequirePermission('library:manage')
  @Post('import')
  @HttpCode(200)
  import(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = importBody.parse(raw);
    return this.svc.importBooks(actorOf(a), b.rows, b.dryRun);
  }

  @RequirePermission('library:manage')
  @Get('import/template')
  template(@Res({ passthrough: true }) reply: FastifyReply, @Query('format') format?: string) {
    const f = fileFormat.parse(format);
    download(reply, f, 'books-template');
    return this.svc.template(f);
  }

  @RequirePermission('library:manage')
  @Get('export')
  export(
    @Auth() a: AuthContext,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query('format') format?: string,
  ) {
    const f = fileFormat.parse(format);
    download(reply, f, `library-${new Date().toISOString().slice(0, 10)}`);
    return this.svc.export(actorOf(a), f);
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
