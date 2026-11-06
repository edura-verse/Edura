import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../authz/access.js';
import { Db } from '../db/db.js';
import { AppError } from '../errors/app-error.js';

@Controller()
export class HealthController {
  constructor(@Inject(Db) private readonly db: Db) {}

  @Public()
  @Get('healthz')
  healthz() {
    return { status: 'ok' };
  }

  @Public()
  @Get('readyz')
  async readyz() {
    try {
      await this.db.ping();
      return { status: 'ready' };
    } catch {
      throw new AppError('SERVICE_NOT_READY');
    }
  }
}
