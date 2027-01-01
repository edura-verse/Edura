import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AiRefused, type AiReply, AiService } from '../../../platform/ai/ai.service.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { ERROR_CATALOG, type ErrorCode } from '../../../platform/errors/error-codes.js';
import { RateLimiter } from '../../../platform/http/rate-limit.js';
import { enqueueJob } from '../../../platform/jobs/queue.js'; // os-s9
import { notifyUsers } from '../../communications/application/notify.js';
import { parseBody, type QuestionType, viewFor } from '../../quizzes/application/question-types.js';
import { keyText, seedOf } from '../../results/application/papers.service.js';
import {
  AI_LABEL,
  featureOf,
  INPUTS,
  type Inputs,
  isKind,
  isQuestionKind,
  KIND_LABEL,
  type Kind,
  LONG_KINDS,
} from '../domain/kinds.js';
import {
  aiQuestion,
  extractJson,
  type LessonPlan,
  lessonSectionOut,
  parseOutput,
  type QuestionSet,
  toBody,
  totalMarks,
  validateEdited,
} from '../domain/outputs.js';
import { buildPrompt, buildRegenerate, type Prompt, repair } from '../domain/prompts.js';
import { clean } from '../domain/scrub.js';
import { promptOf, similarInBank } from './bank.js';
import { AiSettingsService } from './settings.service.js';
import { readSource } from './source.js';

const MINUTE = 60_000;
/** A queued or running generation this old was lost (restart, crash): shown as failed, can be retried. */
const STALE_MIN = 10;
/** How long the list of the institute's people names is reused. */
const NAMES_MS = MINUTE;

export interface Usage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}
const none = (): Usage => ({ model: '', inputTokens: 0, outputTokens: 0, costMicroUsd: 0 });

type Row = {
  id: string;
  kind: string;
  title: string;
  status: string;
  inputs: Record<string, unknown>;
  output: unknown;
  error_code: string | null;
  error_message: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
  owner_user_id: string;
};
const COLS = sql`id, kind, title, status, inputs, output, error_code, error_message, model, created_at::text, updated_at::text, owner_user_id`;

/** A PDF's text stays on the server: the page asks for a running draft every few seconds. */
function withoutText(inputs: Record<string, unknown>) {
  if (!inputs.source) return inputs;
  const { text: _, ...source } = inputs.source as Record<string, unknown>;
  return { ...inputs, source };
}

/** What a client sees. Always carries the label; `output` only once the run is done. */
const view = (r: Row, full = true) => ({
  id: r.id,
  kind: r.kind,
  kindLabel: isKind(r.kind) ? KIND_LABEL[r.kind] : r.kind,
  title: r.title,
  status: r.status,
  label: AI_LABEL,
  errorCode: r.error_code,
  errorMessage: r.error_message,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(full ? { inputs: withoutText(r.inputs), output: r.output } : {}),
});

/** A refusal from the AI service -> the error a person is shown. */
function refusal(e: AiRefused): AppError {
  switch (e.reason) {
    case 'quota':
    case 'budget':
    case 'tenant_budget':
      return new AppError('AI_QUOTA_EXCEEDED', { reason: e.reason });
    case 'rate':
      return new AppError('RATE_LIMITED', undefined, 30);
    case 'too_long':
      return new AppError('VALIDATION_FAILED', [{ path: 'notes', message: 'too much text' }]);
    default:
      return new AppError('AI_UNAVAILABLE', { reason: e.reason });
  }
}

const problemOf = (e: unknown) =>
  e instanceof z.ZodError
    ? e.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`)
        .join('; ')
    : e instanceof Error
      ? e.message
      : 'invalid';

/** Walks a value and passes every string in it through the privacy filter. */
function cleanDeep<T>(v: T, names: Iterable<string>, count: { n: number }): T {
  if (typeof v === 'string') {
    const c = clean(v, names);
    count.n += c.removed;
    return c.text as T;
  }
  if (Array.isArray(v)) return v.map((x) => cleanDeep(x, names, count)) as T;
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, cleanDeep(x, names, count)]),
    ) as T;
  return v;
}

/**
 * Lesson plans, worksheets, exam questions and the academic assistant. One flow for all of them:
 * curriculum inputs -> privacy filter -> prompt -> the central AI service -> JSON checked against a
 * schema (one retry) -> saved. Short kinds answer in the request and leave nothing behind if they
 * fail; long kinds are saved as `queued` and written in the background (status queued -> running ->
 * done | failed). A generation never has partial content, and nothing reaches students from here.
 *
 * The long kinds run as a platform job (`ai.generate`, registered in ../register.ts): the row and the
 * job are written in one transaction, a worker takes it, and a run lost to a crash is marked failed by a
 * lazy sweep (the job itself never retries: a retry would count against the quota twice; the person
 * presses "Try again" instead).
 */
/**
 * The service this process built last. The job handler (which Nest does not create) reuses it, so the
 * API process and the tests run a generation with the same AI configuration they were started with;
 * the worker process has none and builds its own from the environment (register.ts).
 */
let latest: GenerationService | undefined;
export const activeGenerationService = () => latest;

@Injectable()
export class GenerationService extends TenantService {
  private readonly log = new Logger('ai-tools');
  private readonly perUser: RateLimiter;
  /** Reading a PDF costs the server time even though no model is asked. */
  private readonly perReader: RateLimiter;
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly nameCache = new Map<string, { at: number; names: string[] }>();

  constructor(
    @Inject(Db) db: Db,
    @Inject(AiService) private readonly ai: AiService,
    @Inject(AiSettingsService) private readonly settings: AiSettingsService,
    @Inject(ENV) env: Env,
  ) {
    super(db);
    this.perUser = new RateLimiter(env.AI_USER_PER_MINUTE, MINUTE);
    this.perReader = new RateLimiter(env.AI_USER_PER_MINUTE * 2, MINUTE);
    latest = this;
  }

  // ── read a PDF ────────────────────────────────────────────────────────

  /** The text of a PDF to write a test from, for somebody who may use the AI tools. */
  async readPdf(s: Actor, bytes: Uint8Array, name: string, range: { from?: number; to?: number }) {
    await this.tenant(s, (tx) => this.settings.assertUsable(tx, s));
    const r = this.perReader.check(s.userId);
    if (!r.allowed) throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
    return readSource(bytes, name, range);
  }

  // ── create ────────────────────────────────────────────────────────────

  async create(
    s: Actor,
    input: { kind: Kind; inputs: unknown; title?: string; idempotencyKey: string },
  ) {
    const parsed = INPUTS[input.kind].parse(input.inputs) as Inputs;
    const campusId = 'campusId' in s.campus ? s.campus.campusId : undefined;
    if (!campusId) throw new AppError('CAMPUS_NOT_SELECTED');
    const key = `${s.institutionId}:${input.idempotencyKey}`;
    const running = this.inflight.get(key);
    if (running) return running as ReturnType<GenerationService['createOnce']>;
    const p = this.createOnce(s, campusId, input.kind, parsed, input.title, input.idempotencyKey);
    this.inflight.set(key, p);
    return p.finally(() => this.inflight.delete(key));
  }

  private async createOnce(
    s: Actor,
    campusId: string,
    kind: Kind,
    parsed: Inputs,
    title: string | undefined,
    idempotencyKey: string,
  ) {
    // 1. Short transaction: may this person use AI, is this a repeat, is there room, privacy filter.
    const prep = await this.tenant(s, async (tx) => {
      const st = await this.settings.assertUsable(tx, s);
      const again = await tx.execute<Row>(
        sql`select ${COLS} from ai_generations where idempotency_key = ${idempotencyKey} and owner_user_id = ${s.userId}`,
      );
      if (again.rows[0]) return { again: again.rows[0] };
      await this.assertRoom(tx, st.quota);
      const names = await this.namesIn(tx, s.institutionId);
      const count = { n: 0 };
      return { names, quota: st.quota, inputs: cleanDeep(parsed, names, count), removed: count.n };
    });
    if ('again' in prep && prep.again)
      return { ...view(prep.again), redactions: 0, repeated: true };
    const { inputs, removed, quota } = prep as { inputs: Inputs; removed: number; quota: number };
    this.limit(s);
    const name = (title ?? `${KIND_LABEL[kind]}: ${inputs.topic}`).slice(0, 200);

    if (LONG_KINDS.has(kind)) {
      const id = await this.tenant(s, async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into ai_generations (institution_id, campus_id, owner_user_id, kind, title, status, inputs, idempotency_key)
          values (${s.institutionId}, ${campusId}, ${s.userId}, ${kind}, ${name}, 'queued', ${JSON.stringify(inputs)}::jsonb, ${idempotencyKey})
          on conflict (institution_id, idempotency_key) do nothing returning id`);
        const made = rows[0]?.id;
        // The job exists if and only if the row does (same transaction).
        if (made) await this.enqueue(tx, s, campusId, made, 1);
        return made;
      });
      if (!id) return this.repeat(s, idempotencyKey);
      return { id, kind, title: name, status: 'queued', label: AI_LABEL, redactions: removed };
    }

    // Short kinds: the answer is written before anything is saved, so a failure leaves no row.
    const made = await this.produce(s, kind, inputs, quota);
    const id = await this.tenant(s, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into ai_generations (institution_id, campus_id, owner_user_id, kind, title, status, inputs, output, model, input_tokens, output_tokens, cost_micro_usd, attempts, idempotency_key)
        values (${s.institutionId}, ${campusId}, ${s.userId}, ${kind}, ${name}, 'done', ${JSON.stringify(inputs)}::jsonb, ${JSON.stringify(made.output)}::jsonb,
                ${made.usage.model}, ${made.usage.inputTokens}, ${made.usage.outputTokens}, ${made.usage.costMicroUsd}, 1, ${idempotencyKey})
        on conflict (institution_id, idempotency_key) do nothing returning id`);
      const got = rows[0]?.id;
      if (got) await this.audit(tx, s, 'ai.generated', 'ai_generation', got, { kind });
      return got;
    });
    if (!id) return this.repeat(s, idempotencyKey);
    return { ...(await this.get(s, id)), redactions: removed };
  }

  private async repeat(s: Actor, key: string) {
    const r = await this.tenant(s, (tx) =>
      tx.execute<Row>(
        sql`select ${COLS} from ai_generations where idempotency_key = ${key} and owner_user_id = ${s.userId}`,
      ),
    );
    if (!r.rows[0]) throw new AppError('RESOURCE_CONFLICT');
    return { ...view(r.rows[0]), redactions: 0, repeated: true };
  }

  /** Quota room and provider, checked before a long run is queued, so a known "no" saves nothing. */
  private async assertRoom(tx: Tx, quota: number) {
    if (!this.ai.enabled) throw new AppError('AI_UNAVAILABLE', { reason: 'off' });
    if ((await this.settings.monthUsed(tx)) >= quota) throw new AppError('AI_QUOTA_EXCEEDED');
  }

  private limit(s: Actor) {
    const r = this.perUser.check(s.userId);
    if (!r.allowed) throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
  }

  // ── the run ───────────────────────────────────────────────────────────

  /** Queues the run of one generation. `n` is the try number, so "Try again" makes a new job. */
  private enqueue(tx: Tx, s: Actor, campusId: string | undefined, id: string, n: number) {
    return enqueueJob(
      tx,
      { institutionId: s.institutionId, userId: s.userId, campusId },
      {
        kind: 'ai.generate',
        payload: { generationId: id },
        idempotencyKey: `ai-generate:${id}:${n}`,
      },
    );
  }

  /**
   * queued -> running -> done | failed. Only one runner can take a queued row, so a job that runs twice
   * (at-least-once delivery) does the work once. Called by the `ai.generate` job handler.
   */
  async execute(s: Actor, id: string) {
    const taken = await this.tenant(s, async (tx) => {
      const { rows } = await tx.execute<{
        kind: string;
        inputs: Inputs;
        owner_user_id: string;
        title: string;
        campus_id: string;
      }>(sql`
        update ai_generations set status = 'running', attempts = attempts + 1, updated_at = now()
        where id = ${id} and status = 'queued' returning kind, inputs, owner_user_id, title, campus_id`);
      const r = rows[0];
      if (!r) return undefined;
      const st = await this.settings.read(tx);
      return { ...r, quota: st.quota, enabled: st.enabled };
    });
    if (!taken || !isKind(taken.kind)) return;
    const kind = taken.kind;
    let out: { output: unknown; usage: Usage } | undefined;
    let fail: AppError | undefined;
    try {
      if (!taken.enabled) throw new AppError('AI_DISABLED');
      out = await this.produce(s, kind, taken.inputs, taken.quota);
    } catch (e) {
      fail = e instanceof AppError ? e : new AppError('AI_UNAVAILABLE', { reason: 'internal' });
      if (!(e instanceof AppError)) this.log.error(`generation ${id}: ${(e as Error).message}`);
    }
    await this.tenant(s, async (tx) => {
      if (out) {
        await tx.execute(sql`
          update ai_generations set status = 'done', output = ${JSON.stringify(out.output)}::jsonb, model = ${out.usage.model},
            input_tokens = ${out.usage.inputTokens}, output_tokens = ${out.usage.outputTokens}, cost_micro_usd = ${out.usage.costMicroUsd},
            error_code = null, error_message = null, updated_at = now()
          where id = ${id} and status = 'running'`);
        await this.audit(tx, s, 'ai.generated', 'ai_generation', id, { kind });
        await notifyUsers(tx, s.institutionId, [taken.owner_user_id], {
          kind: 'ai_generation',
          title: `Your ${KIND_LABEL[kind].toLowerCase()} is ready`,
          body: taken.title,
          link: `/ai/generations/${id}`,
          // the job runs at organization level, so the campus is the generation's own
          campusId: taken.campus_id,
        });
      } else if (fail) {
        const code = fail.code as ErrorCode;
        await tx.execute(sql`
          update ai_generations set status = 'failed', error_code = ${code}, error_message = ${ERROR_CATALOG[code].title}, updated_at = now()
          where id = ${id} and status = 'running'`);
        await this.audit(tx, s, 'ai.generation_failed', 'ai_generation', id, { kind, code });
      }
    });
  }

  /**
   * One kind, start to finish: ask, check the JSON against the kind's schema, and if it is not valid
   * ask once more (saying what was wrong). A second bad answer is reported, never half-saved.
   */
  private async produce(s: Actor, kind: Kind, inputs: Inputs, quota: number) {
    const p = buildPrompt(kind, inputs);
    return this.askJson(s, featureOf(kind), p, quota, 0.3, (raw) => parseOutput(kind, raw, inputs));
  }

  private async askJson<T>(
    s: Actor,
    feature: string,
    p: Prompt,
    quota: number,
    temperature: number,
    parse: (raw: unknown) => T,
  ): Promise<{ output: T; usage: Usage }> {
    const usage = none();
    let attempt = p;
    for (let n = 0; n < 2; n++) {
      const r = await this.ask(s, feature, attempt, quota, temperature);
      usage.model = r.model;
      usage.inputTokens += r.inputTokens;
      usage.outputTokens += r.outputTokens;
      usage.costMicroUsd += r.costMicroUsd;
      try {
        return { output: parse(extractJson(r.text)), usage };
      } catch (e) {
        attempt = repair(p, problemOf(e));
      }
    }
    throw new AppError('AI_BAD_OUTPUT');
  }

  /** The single door to the model for this module: names and personal details come out first. */
  private async ask(
    s: Actor,
    feature: string,
    p: Prompt,
    quota: number,
    temperature: number,
  ): Promise<AiReply> {
    const names = await this.namesOf(s);
    try {
      return await this.ai.generate({
        feature,
        tenant: s.institutionId,
        system: p.system,
        user: clean(p.user, names).text,
        maxTokens: p.maxTokens,
        temperature,
        fresh: true,
        monthlyQuota: quota,
      });
    } catch (e) {
      throw e instanceof AiRefused ? refusal(e) : e;
    }
  }

  /** Names of everybody in the institute (students, guardians, staff), for the privacy filter. */
  private async namesIn(tx: Tx, institutionId: string): Promise<string[]> {
    const { rows } = await tx.execute<{ n: string }>(sql`
      select distinct u.display_name as n from users u join memberships m on m.user_id = u.id limit 50000`);
    const names = rows.map((r) => r.n);
    this.nameCache.set(institutionId, { at: Date.now(), names });
    return names;
  }

  private async namesOf(s: Actor): Promise<string[]> {
    const c = this.nameCache.get(s.institutionId);
    if (c && Date.now() - c.at < NAMES_MS) return c.names;
    return this.tenant(s, (tx) => this.namesIn(tx, s.institutionId));
  }

  // ── read, edit, delete ────────────────────────────────────────────────

  private async mine(tx: Tx, s: Actor, id: string): Promise<Row> {
    // A run lost to a restart is shown as failed (and can be retried) instead of "running" for ever.
    await tx.execute(sql`
      update ai_generations set status = 'failed', error_code = 'AI_UNAVAILABLE',
        error_message = 'The run was interrupted. Try again.', updated_at = now()
      where owner_user_id = ${s.userId} and status in ('queued', 'running')
        and updated_at < now() - (${STALE_MIN} * interval '1 minute')`);
    const { rows } = await tx.execute<Row>(
      sql`select ${COLS} from ai_generations where id = ${id} and owner_user_id = ${s.userId} and not archived`,
    );
    // Private to the owner: anybody else's id is simply not found.
    if (!rows[0]) throw new AppError('RESOURCE_NOT_FOUND');
    return rows[0];
  }

  get(s: Actor, id: string) {
    return this.tenant(s, async (tx) => view(await this.mine(tx, s, id)));
  }

  list(s: Actor, f: { kind?: Kind; status?: string; q?: string; page: number; pageSize: number }) {
    return this.tenant(s, async (tx) => {
      await tx.execute(sql`
        update ai_generations set status = 'failed', error_code = 'AI_UNAVAILABLE',
          error_message = 'The run was interrupted. Try again.', updated_at = now()
        where owner_user_id = ${s.userId} and status in ('queued', 'running')
          and updated_at < now() - (${STALE_MIN} * interval '1 minute')`);
      const where = sql`owner_user_id = ${s.userId} and not archived
        ${f.kind ? sql`and kind = ${f.kind}` : sql``}
        ${f.status ? sql`and status = ${f.status}` : sql``}
        ${f.q ? sql`and title ilike ${`%${f.q.replace(/[%_\\]/g, '\\$&')}%`}` : sql``}`;
      const total = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from ai_generations where ${where}`,
        )
      ).rows[0]?.n;
      const { rows } = await tx.execute<Row>(sql`
        select ${COLS} from ai_generations where ${where}
        order by created_at desc, id desc limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`);
      return {
        rows: rows.map((r) => view(r, false)),
        total: total ?? 0,
        page: f.page,
        pageSize: f.pageSize,
      };
    });
  }

  /** The teacher's own edits: the new output must still be valid for its kind. Only a finished run. */
  edit(s: Actor, id: string, patch: { title?: string; output?: unknown }) {
    return this.tenant(s, async (tx) => {
      const r = await this.mine(tx, s, id);
      if (r.status !== 'done' || !isKind(r.kind)) throw new AppError('AI_NOT_READY');
      let output = r.output;
      if (patch.output !== undefined) {
        try {
          output = validateEdited(r.kind, patch.output);
        } catch (e) {
          throw new AppError('VALIDATION_FAILED', [{ path: 'output', message: problemOf(e) }]);
        }
      }
      await tx.execute(sql`
        update ai_generations set title = ${patch.title ?? r.title}, output = ${JSON.stringify(output)}::jsonb, updated_at = now()
        where id = ${id}`);
      await this.audit(tx, s, 'ai.edited', 'ai_generation', id, { kind: r.kind });
      return view(await this.mine(tx, s, id));
    });
  }

  archive(s: Actor, id: string) {
    return this.tenant(s, async (tx) => {
      await this.mine(tx, s, id);
      await tx.execute(
        sql`update ai_generations set archived = true, updated_at = now() where id = ${id}`,
      );
      await this.audit(tx, s, 'ai.archived', 'ai_generation', id);
    });
  }

  /** A failed run goes back to the queue. Not allowed while it is queued, running or done. */
  async retry(s: Actor, id: string) {
    this.limit(s);
    await this.tenant(s, async (tx) => {
      const r = await this.mine(tx, s, id);
      if (r.status !== 'failed') throw new AppError('AI_NOT_READY');
      await this.assertRoom(tx, (await this.settings.assertUsable(tx, s)).quota);
      const { rows } = await tx.execute<{ attempts: number; campus_id: string | null }>(sql`
        update ai_generations set status = 'queued', error_code = null, error_message = null, updated_at = now()
        where id = ${id} returning attempts, campus_id`);
      await this.enqueue(tx, s, rows[0]?.campus_id ?? undefined, id, (rows[0]?.attempts ?? 0) + 1);
    });
    return this.get(s, id);
  }

  // ── regenerate one part ───────────────────────────────────────────────

  /** Rewrites one section of a lesson plan, or one question of a worksheet, leaving the rest as it is. */
  async regenerate(s: Actor, id: string, partId: string) {
    this.limit(s);
    const ctx = await this.tenant(s, async (tx) => {
      const r = await this.mine(tx, s, id);
      if (r.status !== 'done' || !isKind(r.kind)) throw new AppError('AI_NOT_READY');
      const st = await this.settings.assertUsable(tx, s);
      await this.assertRoom(tx, st.quota);
      return { r, quota: st.quota };
    });
    const { r, quota } = ctx;
    const kind = r.kind as Kind;
    if (kind !== 'lesson_plan' && !isQuestionKind(kind))
      throw new AppError('VALIDATION_FAILED', [
        { path: 'part', message: 'this kind has no parts to rewrite' },
      ]);
    const inputs = r.inputs as unknown as Inputs;
    const out = r.output as LessonPlan | QuestionSet;
    const names = await this.namesOf(s);
    const count = { n: 0 };

    let next: unknown;
    let usage: Usage;
    if (kind === 'lesson_plan') {
      const plan = out as LessonPlan & { sections: { id: string }[] };
      const old = plan.sections.find((x) => x.id === partId);
      if (!old) throw new AppError('RESOURCE_NOT_FOUND');
      const p = buildRegenerate(
        kind,
        inputs,
        cleanDeep(old, names, count),
        (old as { heading: string }).heading,
      );
      const got = await this.askJson(
        s,
        featureOf('section'),
        p,
        quota,
        0.8,
        (raw) => z.object({ section: lessonSectionOut }).parse(raw).section,
      );
      usage = got.usage;
      next = {
        ...plan,
        sections: plan.sections.map((x) => (x.id === partId ? { ...got.output, id: partId } : x)),
      };
    } else {
      const set = out as QuestionSet;
      const old = set.questions.find((x) => x.id === partId);
      if (!old) throw new AppError('RESOURCE_NOT_FOUND');
      const p = buildRegenerate(
        kind,
        inputs,
        cleanDeep({ type: old.type, prompt: old.prompt }, names, count),
        `${old.type} question`,
      );
      const got = await this.askJson(s, featureOf('section'), p, quota, 0.8, (raw) => {
        const q = z.object({ question: aiQuestion }).parse(raw).question;
        const made = toBody({ ...q, type: old.type }, old.type);
        parseBody(old.type as QuestionType, made.body);
        return made;
      });
      usage = got.usage;
      next = {
        ...set,
        questions: set.questions.map((x) =>
          x.id === partId ? { ...x, prompt: got.output.prompt, body: got.output.body } : x,
        ),
      };
    }
    return this.tenant(s, async (tx) => {
      const fresh = await this.mine(tx, s, id);
      if (fresh.status !== 'done') throw new AppError('AI_NOT_READY');
      await tx.execute(sql`
        update ai_generations set output = ${JSON.stringify(next)}::jsonb, updated_at = now(),
          input_tokens = input_tokens + ${usage.inputTokens}, output_tokens = output_tokens + ${usage.outputTokens},
          cost_micro_usd = cost_micro_usd + ${usage.costMicroUsd} where id = ${id}`);
      await this.audit(tx, s, 'ai.regenerated', 'ai_generation', id, { kind, part: partId });
      return view(await this.mine(tx, s, id));
    });
  }

  // ── save questions into the bank ──────────────────────────────────────

  /**
   * Puts (some of) a worksheet's or an exam-question set's questions into the question bank, the
   * explicit teacher action that makes them reusable. Questions that read like one already in the
   * bank are skipped and reported.
   */
  saveToBank(s: Actor, id: string, o: { questionIds?: string[]; subjectId?: string | null }) {
    const campusId = 'campusId' in s.campus ? s.campus.campusId : undefined;
    if (!campusId) throw new AppError('CAMPUS_NOT_SELECTED');
    return this.tenant(s, async (tx) => {
      const r = await this.mine(tx, s, id);
      if (r.status !== 'done' || !isQuestionKind(r.kind)) throw new AppError('AI_NOT_READY');
      const set = r.output as QuestionSet;
      const chosen = set.questions.filter((q) => !o.questionIds || o.questionIds.includes(q.id));
      if (!chosen.length)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'questionIds', message: 'choose at least one question' },
        ]);
      const topic = String((r.inputs as { topic?: string }).topic ?? '').slice(0, 30);
      const texts = chosen.map((q) => promptOf(q));
      const similar = await similarInBank(tx, texts);
      let saved = 0;
      const skipped: { id: string; similarTo: string }[] = [];
      for (const [i, q] of chosen.entries()) {
        const hit = similar[i]?.[0];
        if (hit) {
          skipped.push({ id: q.id, similarTo: hit.prompt });
          continue;
        }
        await tx.execute(sql`
          insert into question_bank (institution_id, campus_id, owner_user_id, subject_id, type, prompt, body, points, difficulty, skill, tags)
          values (${s.institutionId}, ${campusId}, ${s.userId}, ${o.subjectId ?? null}, ${q.type}, ${texts[i]}, ${JSON.stringify(q.body)}::jsonb,
                  ${Math.min(100, Math.max(1, Math.round(q.marks)))}, ${q.difficulty ?? null}, ${topic || null},
                  array['ai-generated'])`);
        saved++;
      }
      await this.audit(tx, s, 'ai.saved_to_bank', 'ai_generation', id, {
        saved,
        skipped: skipped.length,
      });
      return { saved, skipped, totalMarks: totalMarks(set) };
    });
  }

  // ── print ─────────────────────────────────────────────────────────────

  /**
   * A worksheet or a set of exam questions in the shape of the exam-paper print view (PaperView),
   * grouped by question type. With `withKey` each question carries its answer, for the key page.
   */
  print(s: Actor, id: string, withKey: boolean) {
    return this.tenant(s, async (tx) => {
      const r = await this.mine(tx, s, id);
      if (r.status !== 'done' || !isQuestionKind(r.kind)) throw new AppError('AI_NOT_READY');
      const set = r.output as QuestionSet;
      const i = r.inputs as { gradeLevel?: string; subject?: string };
      const [org] = (
        await tx.execute<{ name: string }>(sql`
          select coalesce(st.display_name, i.legal_name) as name from institutions i
          left join institution_settings st on st.institution_id = i.id where i.id = ${s.institutionId}`)
      ).rows;
      const order = [...new Set(set.questions.map((q) => q.type))];
      return {
        label: AI_LABEL,
        school: org?.name ?? '',
        exam: set.title,
        className: i.gradeLevel ?? '',
        subject: i.subject ?? '',
        examDate: null,
        maxMarks: totalMarks(set),
        totalMarks: totalMarks(set),
        status: null,
        timeMinutes: null,
        instructions: set.instructions || null,
        sections: order.map((t) => {
          const qs = set.questions.filter((q) => q.type === t);
          return {
            id: t,
            heading: TYPE_HEADING[t] ?? t,
            instructions: null,
            attemptAny: null,
            marks: totalMarks({ questions: qs }),
            questions: qs.map((q) => ({
              id: q.id,
              type: q.type,
              prompt: q.prompt,
              marks: q.marks,
              view: viewFor(q.type as QuestionType, q.body, { shuffle: false, seed: seedOf(q.id) }),
              ...(withKey ? { key: keyText({ ...q, keyed: true } as never) } : {}),
            })),
          };
        }),
      };
    });
  }
}

const TYPE_HEADING: Record<string, string> = {
  mcq: 'Choose the correct option',
  true_false: 'True or false',
  short_answer: 'Short answers',
  long_answer: 'Long answers',
  fill_blank: 'Fill in the blanks',
  matching: 'Match the columns',
};
