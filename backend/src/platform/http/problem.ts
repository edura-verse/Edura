import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ZodError } from 'zod';

/** RFC 9457 problem+json. Internal errors never leak details. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger('http');

  catch(err: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    let status = 500;
    let code = 'internal_error';
    let detail: unknown;
    if (err instanceof ZodError) {
      status = 400;
      code = 'validation_failed';
      detail = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    } else if (err instanceof HttpException) {
      status = err.getStatus();
      const body = err.getResponse();
      code = typeof body === 'string' ? body : ((body as { message?: string }).message ?? 'error');
      if (typeof code !== 'string') code = 'error';
    } else {
      this.log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    }
    void reply
      .status(status)
      .header('content-type', 'application/problem+json')
      .send({ type: 'about:blank', status, code, detail });
  }
}
