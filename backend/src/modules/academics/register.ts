import { z } from 'zod';
import { registerApprovalKind } from '../../platform/approvals/registry.js';
import { registerJobHandler } from '../../platform/jobs/registry.js';
import { GENERATE_JOB, runTimetableGeneration } from './timetable-gen/application/generation.job.js';
import {
  loadVersion,
  publishVersion,
  reopenVersion,
} from './timetable-gen/application/publish.js';
import { AppError } from '../../platform/errors/app-error.js';

// os-s7: the timetable generator's approval kind and background job.

// Publishing a timetable is approved by someone who can manage academics (the institute may edit
// the rule, or switch it off, under Approval Rules). The approval's hooks run in the decision's own
// transaction, so a version is published completely or not at all.
registerApprovalKind({
  kind: 'timetable_publish',
  title: 'Timetable publication',
  defaultPolicy: { steps: [{ permission: 'academics:manage' }] },
  async onApproved({ tx, actor, request, note }) {
    const v = await loadVersion(tx, request.subjectId, true);
    if (v.status !== 'submitted') throw new AppError('TIMETABLE_VERSION_LOCKED');
    await publishVersion(tx, actor, v, { note });
  },
  async onRejected({ tx, actor, request, note }) {
    await reopenVersion(tx, actor, request.subjectId, { rejected: true, note });
  },
  async onCancelled({ tx, actor, request }) {
    await reopenVersion(tx, actor, request.subjectId, { rejected: false });
  },
  async summarize({ tx, request }) {
    const v = await loadVersion(tx, request.subjectId).catch(() => null);
    return v ? { link: `/academics/timetable/generator/${v.id}` } : undefined;
  },
});

registerJobHandler(GENERATE_JOB, runTimetableGeneration, {
  title: 'Make a timetable',
  payload: z.object({ versionId: z.string().uuid() }),
  // The result is stored on the version, even when the solver fails; a retry only covers a crash.
  maxAttempts: 3,
  timeoutMs: 4 * 60_000,
});
