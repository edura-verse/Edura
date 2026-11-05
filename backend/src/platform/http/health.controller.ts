import { Controller, Get, HttpException, Inject } from '@nestjs/common';
import { Public } from '../authz/access.js';
import { Db } from '../db/db.js';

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
      throw new HttpException('not_ready', 503);
    }
  }
}
