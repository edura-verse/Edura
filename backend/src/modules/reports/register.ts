import { registerJobHandler } from '../../platform/jobs/registry.js';
import { ReportsService } from './application/reports.service.js';
import { registerInstituteReports } from './definitions/institute.js';
import { registerOrganizationReports } from './definitions/organization.js';

let done = false;
/** Registers every report once (idempotent). Each stage adds its own `register*` call here. */
export function registerAllReports() {
  if (done) return;
  done = true;
  registerInstituteReports();
  registerOrganizationReports();
}

// os-s10: scheduled reports run on the platform job queue (platform/jobs), once an hour for every
// institute. A schedule at 07:00 Pakistan time goes out in the 07:00 hour. Safe to repeat: each due
// schedule is claimed and moved to its next time before the file is built.
registerJobHandler(
  'reports.run_due',
  async (ctx) => {
    await new ReportsService(ctx.db).runInstitute(ctx.job.institutionId);
  },
  { title: 'Send scheduled reports', schedule: 'hourly', maxAttempts: 3 },
);
