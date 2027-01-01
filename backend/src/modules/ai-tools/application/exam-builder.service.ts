import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  type PaperInput,
  type PaperScope,
  PapersService,
  paperInput,
} from '../../results/application/papers.service.js';
import { analyse, type BPaper, scaleMarks } from '../domain/balance.js';
import { isQuestionKind } from '../domain/kinds.js';
import type { QuestionSet } from '../domain/outputs.js';
import { promptOf, SIMILAR_AT, similarAmong, similarInBank } from './bank.js';
import { GenerationService } from './generation.service.js';
import { textArray } from './sql.js';

const level = z.enum(['easy', 'medium', 'hard']);

export const bankFilter = z.object({
  topic: z.string().trim().max(100).optional(),
  difficulty: level.optional(),
  marksMin: z.coerce.number().min(0).max(1000).optional(),
  marksMax: z.coerce.number().min(0).max(1000).optional(),
  type: z.string().trim().max(30).optional(),
  q: z.string().trim().max(100).optional(),
  /** By default only the paper's own subject; `1` searches the whole bank. */
  anySubject: z.enum(['0', '1']).optional(),
});
export type BankFilter = z.infer<typeof bankFilter>;

const addedQuestion = z.object({
  type: z.string().trim().min(1).max(30),
  prompt: z.string().trim().max(2000).default(''),
  marks: z.number().min(0.5).max(1000).multipleOf(0.5),
  difficulty: level.optional(),
  body: z.unknown(),
});
export const addInput = z
  .object({
    /** An existing section of the paper, or a new one by heading. */
    sectionId: z.string().trim().min(1).max(40).optional(),
    newSection: z
      .object({
        heading: z.string().trim().min(1).max(300),
        attemptAny: z.number().int().min(1).max(60).optional(),
      })
      .optional(),
    bankIds: z.array(z.uuid()).max(60).default([]),
    questions: z.array(addedQuestion).max(60).default([]),
    /** Marks to give every bank question instead of its own points. */
    marks: z.number().min(0.5).max(1000).multipleOf(0.5).optional(),
  })
  .refine((v) => v.sectionId || v.newSection, 'choose a section or name a new one')
  .refine((v) => v.bankIds.length + v.questions.length > 0, 'choose at least one question');
export type AddInput = z.infer<typeof addInput>;

const rid = (p: string) => `${p}-${randomUUID().slice(0, 8)}`;

/**
 * The exam builder's helpers on top of exam papers (results/papers.service.ts): pull questions from
 * the bank, add them (or an AI suggestion) to the setter's draft, find duplicates with pg_trgm, and
 * balance the marks. A paper stays confidential: every method goes through PapersService.get, which
 * answers "not found" to anybody who is neither its setter nor a reviewer.
 */
@Injectable()
export class ExamBuilderService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(PapersService) private readonly papers: PapersService,
    @Inject(GenerationService) private readonly generations: GenerationService,
  ) {
    super(db);
  }

  /** The paper (404 unless setter or reviewer) as a loose structure. */
  private async paperOf(s: PaperScope, examId: string, subjectId: string) {
    const p = await this.papers.get(s, examId, subjectId);
    const paper = (p.paper ?? { sections: [] }) as PaperInput & BPaper;
    return { p, paper };
  }

  async bank(s: PaperScope, examId: string, subjectId: string, f: BankFilter) {
    const { paper } = await this.paperOf(s, examId, subjectId);
    const used = paper.sections.flatMap((x) =>
      x.questions
        .map((q) => (q as { sourceBankId?: string }).sourceBankId)
        .filter((x): x is string => !!x),
    );
    const like = (t: string) => `%${t.replace(/[%_\\]/g, '\\$&')}%`;
    return this.tenant(s, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        type: string;
        prompt: string;
        points: number;
        difficulty: string | null;
        skill: string | null;
        tags: string[];
        subject: string | null;
      }>(sql`
        select b.id, b.type, b.prompt, b.points, b.difficulty, b.skill, b.tags, sj.name as subject
        from question_bank b left join subjects sj on sj.id = b.subject_id
        where not b.archived and b.type <> 'passage'
          ${f.anySubject === '1' ? sql`` : sql`and b.subject_id = ${subjectId}`}
          ${f.difficulty ? sql`and b.difficulty = ${f.difficulty}` : sql``}
          ${f.type ? sql`and b.type = ${f.type}` : sql``}
          ${f.marksMin !== undefined ? sql`and b.points >= ${f.marksMin}` : sql``}
          ${f.marksMax !== undefined ? sql`and b.points <= ${f.marksMax}` : sql``}
          ${f.q ? sql`and b.prompt ilike ${like(f.q)}` : sql``}
          ${
            f.topic
              ? sql`and (b.skill ilike ${like(f.topic)} or b.prompt ilike ${like(f.topic)}
                         or exists (select 1 from unnest(b.tags) tg where tg ilike ${like(f.topic)}))`
              : sql``
          }
        order by b.created_at desc limit 60`);
      return rows.map((r) => ({
        id: r.id,
        type: r.type,
        prompt: r.prompt,
        marks: r.points,
        difficulty: r.difficulty,
        topic: r.skill,
        tags: r.tags,
        subject: r.subject,
        inPaper: used.includes(r.id),
      }));
    });
  }

  /**
   * Appends questions (from the bank by id, or whole questions, e.g. chosen from an AI suggestion) to the
   * setter's draft. Each one is validated by the quiz rules when the paper is saved. Warns about
   * questions that read like another in the bank or in the paper; it never blocks on that.
   */
  async add(s: PaperScope, examId: string, subjectId: string, input: AddInput) {
    const { p, paper } = await this.paperOf(s, examId, subjectId);
    if (!p.canEdit) throw new AppError('PAPER_LOCKED');
    const fromBank = input.bankIds.length
      ? await this.tenant(s, async (tx) => {
          const { rows } = await tx.execute<{
            id: string;
            type: string;
            prompt: string;
            body: unknown;
            points: number;
            difficulty: string | null;
          }>(sql`
            select id, type, prompt, body, points, difficulty from question_bank
            where not archived and type <> 'passage' and id = any(${textArray(input.bankIds)}::uuid[])`);
          return rows;
        })
      : [];
    if (fromBank.length !== new Set(input.bankIds).size)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'bankIds', message: 'a question was not found in the bank' },
      ]);
    const made = [
      ...fromBank.map((b) => ({
        id: rid('q'),
        type: b.type,
        prompt: b.prompt,
        marks: input.marks ?? b.points,
        body: b.body,
        sourceBankId: b.id,
        ...(b.difficulty ? { difficulty: b.difficulty } : {}),
      })),
      ...input.questions.map((q) => ({ id: rid('q'), ...q })),
    ];
    const sections = paper.sections.map((x) => ({ ...x }));
    let target = input.sectionId ? sections.find((x) => x.id === input.sectionId) : undefined;
    if (input.sectionId && !target)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'sectionId', message: 'that section is not in the paper' },
      ]);
    if (!target) {
      target = {
        id: rid('s'),
        ...(input.newSection as { heading: string; attemptAny?: number }),
        questions: [],
      };
      sections.push(target);
    }
    target.questions = [...target.questions, ...(made as never[])];
    const next = paperInput.parse({ ...paper, sections });
    const before = paper.sections.flatMap((x) => x.questions.map((q) => promptOf(q as never)));
    const saved = await this.papers.save(s, examId, subjectId, next);
    const dup = await this.dup(
      s,
      made.map((m) => promptOf(m as never)),
      before,
      made.map((m) => (m as { sourceBankId?: string }).sourceBankId),
    );
    return {
      added: made.length,
      ...saved,
      duplicates: dup.filter((d) => d.bank.length || d.paper.length),
    };
  }

  /** Adds chosen questions of the caller's own AI generation (exam_questions or worksheet) to the paper. */
  async addFromGeneration(
    s: PaperScope,
    examId: string,
    subjectId: string,
    generationId: string,
    pick: {
      questionIds?: string[];
      sectionId?: string;
      newSection?: AddInput['newSection'];
      marks?: number;
    },
  ) {
    const g = await this.generations.get(s, generationId);
    if (g.status !== 'done' || !isQuestionKind(g.kind)) throw new AppError('AI_NOT_READY');
    const set = g.output as QuestionSet;
    const chosen = set.questions.filter(
      (q) => !pick.questionIds || pick.questionIds.includes(q.id),
    );
    return this.add(
      s,
      examId,
      subjectId,
      addInput.parse({
        sectionId: pick.sectionId,
        newSection: pick.newSection,
        marks: pick.marks,
        questions: chosen.map((q) => ({
          type: q.type,
          prompt: q.prompt,
          marks: q.marks,
          difficulty: q.difficulty,
          body: q.body,
        })),
      }),
    );
  }

  /** For each prompt: bank questions that read like it (pg_trgm similarity >= 0.55) and questions already in this paper that do. */
  async duplicates(s: PaperScope, examId: string, subjectId: string, prompts: string[]) {
    const { paper } = await this.paperOf(s, examId, subjectId);
    return this.dup(
      s,
      prompts,
      paper.sections.flatMap((x) => x.questions.map((q) => promptOf(q as never))),
    );
  }

  /** `own[i]`: the bank question prompt i came from, which is not its own duplicate. */
  private dup(
    s: PaperScope,
    prompts: string[],
    existing: string[],
    own: (string | undefined)[] = [],
  ) {
    return this.tenant(s, async (tx) => {
      const bank = await similarInBank(tx, prompts);
      const all = [...prompts, ...existing];
      const among = await similarAmong(tx, all);
      return prompts.map((prompt, i) => ({
        prompt,
        bank: (bank[i] ?? [])
          .filter((b) => b.id !== own[i])
          .map((b) => ({ id: b.id, prompt: b.prompt, score: Math.round(b.score * 100) / 100 })),
        paper: among
          .filter(
            (a) => (a.a === i && a.b >= prompts.length) || (a.b === i && a.a >= prompts.length),
          )
          .map((a) => ({
            prompt: all[a.a === i ? a.b : a.a] as string,
            score: Math.round(a.score * 100) / 100,
          })),
        threshold: SIMILAR_AT,
      }));
    });
  }

  /** How the marks are spread, against what the exam is worth. */
  async analyse(s: PaperScope, examId: string, subjectId: string) {
    const { p, paper } = await this.paperOf(s, examId, subjectId);
    return analyse(paper, p.maxMarks);
  }

  /**
   * Rescales every question's marks to `target` (default: what the exam is worth). A preview unless
   * `apply` is set, which saves it to the setter's draft.
   */
  async balance(
    s: PaperScope,
    examId: string,
    subjectId: string,
    o: { targetMarks?: number; apply?: boolean },
  ) {
    const { p, paper } = await this.paperOf(s, examId, subjectId);
    const target = o.targetMarks ?? p.maxMarks;
    const r = scaleMarks(paper, target);
    if (o.apply) {
      if (!p.canEdit) throw new AppError('PAPER_LOCKED');
      await this.papers.save(s, examId, subjectId, paperInput.parse(r.paper));
    }
    return {
      exact: r.exact,
      applied: !!o.apply,
      target,
      analysis: analyse(r.paper, p.maxMarks),
      paper: r.paper,
    };
  }

  /** The caller may start an AI suggestion for this paper only when they can edit it. */
  async assertCanSuggest(s: PaperScope, examId: string, subjectId: string) {
    const p = await this.papers.get(s, examId, subjectId);
    if (!p.canEdit) throw new AppError('PAPER_LOCKED');
    return { subject: p.subject, className: p.className };
  }
}
