// The background worker (compose service "worker", same image as the API, `node dist/worker.js`).
// It sends the webhook outbox, so slow or failing receivers never compete with people's requests
// for the API's event loop, sockets or database connections, and exactly one sender runs while two
// API copies overlap during a release. The API runs with WEBHOOK_WORKER=off. The API and the
// worker talk only through the database (webhook_deliveries is the queue): no broker, no HTTP.
// No port: Docker's health check reads the heartbeat file below.
import { writeFileSync } from 'node:fs';
import { WebhookWorker } from './modules/integrations/application/webhook-worker.js';
import { loadEnv } from './platform/config/env.js';
import { SecretBox } from './platform/crypto/secretbox.js';
import { createDb } from './platform/db/db.js';
import { JobRunner } from './platform/jobs/runner.js'; // os-s1
import { loadRegistrations } from './platform/registrations.js'; // os-s1

const TICK_MS = 10_000; // as the loop inside the API
const MAX_WAIT_MS = 5 * 60_000;
/** A pass running longer than this counts as stuck: the heartbeat stops and Docker sees it. */
const STUCK_MS = 5 * 60_000;
const HEARTBEAT = '/tmp/worker-heartbeat';

const env = loadEnv();
// Two connections: one pass at a time, never more than a short claim or update transaction.
const db = createDb(env.DATABASE_URL, undefined, env.DATABASE_SSL, 2);
const webhooks = new WebhookWorker(db, env, new SecretBox(env.APP_ENCRYPTION_KEY));
const jobs = new JobRunner(db); // os-s1
await loadRegistrations(); // os-s1: approval kinds and job handlers of every module
const log = (level: 'info' | 'error', msg: string) =>
  (level === 'error' ? console.error : console.log)(`[worker] ${msg}`);

let stopping = false;
let failures = 0;
let passStarted = 0;
let pass: Promise<void> = Promise.resolve();
let timer: NodeJS.Timeout | undefined;

// Alive = the event loop turns and no pass is stuck. It does not depend on the database: a
// database outage must not make Docker restart the worker over and over.
const beat = setInterval(() => {
  if (!passStarted || Date.now() - passStarted < STUCK_MS) writeFileSync(HEARTBEAT, '');
}, 5_000);
writeFileSync(HEARTBEAT, '');

function schedule() {
  // Failed passes in a row (database down) back off: 10 s, 20 s, 40 s ... at most 5 minutes.
  const wait = Math.min(TICK_MS * 2 ** failures, MAX_WAIT_MS);
  if (!stopping) timer = setTimeout(run, wait);
}

function run() {
  passStarted = Date.now();
  pass = webhooks
    .runOnce()
    .then(async (n) => {
      if (n) log('info', `sent ${n} webhook deliveries`);
      const j = await jobs.tick(); // os-s1
      if (j.claimed) log('info', `jobs: ${j.done} done, ${j.failed} to retry, ${j.dead} dead`); // os-s1
      if (failures) log('info', 'database reachable again');
      failures = 0;
    })
    .catch((e: unknown) => {
      failures++;
      log('error', `pass failed (${failures} in a row): ${e instanceof Error ? e.message : e}`);
    })
    .finally(() => {
      passStarted = 0;
      schedule();
    });
}

// Graceful stop: no new pass, let the running one finish (its sends and updates), then close.
// A delivery cut off by a hard kill is retried when its lease ends, never lost.
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  clearInterval(beat);
  log('info', `${signal}: finishing the current pass`);
  await pass;
  await db.close();
  process.exit(0);
}
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));

log('info', 'started');
run();
