import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { Db } from '../db/db.js';
import { JobRunner } from './runner.js';

/** Runs due jobs inside the API process when JOBS_WORKER=on (development; production uses the worker service). */
@Injectable()
export class JobsWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private readonly runner: JobRunner;

  constructor(
    @Inject(Db) db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.runner = new JobRunner(db);
  }

  onApplicationBootstrap() {
    if (this.env.JOBS_WORKER === 'on')
      this.timer = setInterval(() => {
        if (this.busy) return;
        this.busy = true;
        void this.runner
          .tick()
          .catch(() => undefined)
          .finally(() => {
            this.busy = false;
          });
      }, 10_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }
}
