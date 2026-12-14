import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import {
  parseBody,
  QUESTION_TYPES,
  type QuestionType,
  shuffled,
  viewFor,
} from '../../quizzes/application/question-types.js';

/**
 * Exam papers written in Edura. An administrator assigns a teacher to one subject paper of an exam;
 * the teacher builds it (main questions Q1, Q2... each holding sub-questions of any quiz type) and
 * submits it. A submitted paper is locked until a reviewer (papers:review: the Owner and
 * administrators) returns it with a note; a reviewer may also approve it. Students never see it.
 */
export interface PaperScope extends Actor {
  reviewer: boolean;
}

const key = z.string().trim().min(1).max(40);
const label = z.string().trim().min(1).max(500);
const options = z
  .array(z.object({ id: key, text: label }))
  .min(2)
  .max(8);

/**
 * The answer key is optional: a body that fails the quiz rules (no correct option chosen, empty
 * accepted answers...) is kept without its key, as long as the printable part is complete.
 */
const PRINTABLE: Partial<Record<QuestionType, z.ZodType>> = {
  mcq: z.object({ options }),
  multi: z.object({ options }),
  true_false: z.object({}),
  short_answer: z.object({}),
  fill_blank: z.object({
    text: z
      .string()
      .trim()
      .min(3)
      .max(2000)
      .refine((t) => /\{\{[A-Za-z0-9_]{1,20}\}\}/.test(t), 'add at least one {{blank}}'),
  }),
  numeric: z.object({ unit: z.string().trim().max(20).optional() }),
  categorize: z.object({
    buckets: z
      .array(z.object({ id: key, name: label }))
      .min(2)
      .max(6),
    items: z
      .array(z.object({ id: key, text: label }))
      .min(2)
      .max(24),
  }),
};
/** Types whose body always carries its answer (the authored order or pairing is the key). */
const ALWAYS_KEYED = new Set<QuestionType>(['matching', 'ordering']);

const question = z.object({
  id: key,
  type: z.enum(QUESTION_TYPES),
  prompt: z.string().trim().max(2000).default(''),
  marks: z.number().min(0).max(1000).multipleOf(0.5),
  body: z.unknown(),
  // os-s9: kept by the exam builder (pull from the question bank, AI suggestions, balancing).
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  sourceBankId: z.uuid().optional(),
});
const section = z.object({
  id: key,
  heading: z.string().trim().min(1).max(300),
  instructions: z.string().trim().max(1000).optional(),
  /** "Attempt any N": only the N highest-marked questions count toward the total. */
  attemptAny: z.number().int().min(1).max(60).optional(),
  questions: z.array(question).max(60),
});
export const paperInput = z
  .object({
    timeMinutes: z.number().int().min(1).max(600).optional(),
    instructions: z.string().trim().max(2000).optional(),
    sections: z.array(section).max(40),
  })
  .refine((p) => JSON.stringify(p).length <= 400_000, 'the paper is too large');
export type PaperInput = z.infer<typeof paperInput>;
type Question = z.infer<typeof question> & { keyed: boolean };
type Paper = Omit<PaperInput, 'sections'> & {
  sections: (Omit<z.infer<typeof section>, 'questions'> & { questions: Question[] })[];
};

/** Validates every sub-question for its type and records whether it carries an answer key. */
export function normalisePaper(p: PaperInput): Paper {
  return {
    ...p,
    sections: p.sections.map((s, si) => ({
      ...s,
      questions: s.questions.map((q, qi) => {
        const marks = q.type === 'passage' ? 0 : q.marks;
        try {
          return { ...q, marks, body: parseBody(q.type, q.body), keyed: true };
        } catch (full) {
          const loose = PRINTABLE[q.type]?.safeParse(q.body);
          if (loose?.success) return { ...q, marks, body: loose.data, keyed: false };
          const issues = (full as z.ZodError).issues ?? [];
          throw new z.ZodError(
            issues.map((i) => ({
              ...i,
              path: ['sections', si, 'questions', qi, 'body', ...i.path],
            })),
          );
        }
      }),
    })),
  };
}

/** A section counts all its marks, or only its N highest-marked questions for "attempt any N". */
export function sectionMarks(s: { attemptAny?: number; questions: { marks: number }[] }) {
  const m = s.questions.map((q) => q.marks).sort((a, b) => b - a);
  return (s.attemptAny ? m.slice(0, s.attemptAny) : m).reduce((n, x) => n + x, 0);
}
const paperMarks = (p: Paper | null) =>
  (p?.sections ?? []).reduce((n, s) => n + sectionMarks(s), 0);
const questionCount = (p: Paper | null) =>
  (p?.sections ?? []).reduce((n, s) => n + s.questions.length, 0);

/** Stable shuffle seed per question, so every print of a paper looks the same. */
export const seedOf = (id: string) =>
  [...id].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const letter = (i: number) => String.fromCharCode(97 + i);

/** Every field any question body may carry (see question-types.ts); each type uses its own. */
interface AnyBody {
  options?: { id: string; text: string }[];
  correctId?: string;
  correctIds?: string[];
  correct?: boolean;
  accepted?: string[];
  text?: string;
  blanks?: Record<string, { accepted: string[] }>;
  answer?: number;
  tolerance?: number;
  unit?: string;
  rubric?: string;
  pairs?: { id: string }[];
  items?: { id: string; text: string; bucketId?: string }[];
  buckets?: { id: string; name: string }[];
}

/** The answer key of one question as text, in the letters the printed paper uses. */
export function keyText(q: Question): string | null {
  if (!q.keyed && !ALWAYS_KEYED.has(q.type)) return null;
  const seed = seedOf(q.id);
  const b = q.body as AnyBody;
  const opts = b.options ?? [];
  const at = (id?: string) => opts.findIndex((o) => o.id === id);
  switch (q.type) {
    case 'mcq':
      return `(${letter(at(b.correctId))}) ${opts[at(b.correctId)]?.text ?? ''}`;
    case 'multi':
      return (b.correctIds ?? []).map((id) => `(${letter(at(id))})`).join(', ');
    case 'true_false':
      return b.correct ? 'True' : 'False';
    case 'short_answer':
      return (b.accepted ?? []).join(' / ');
    case 'fill_blank':
      return [...(b.text ?? '').matchAll(/\{\{([A-Za-z0-9_]{1,20})\}\}/g)]
        .map((m, i) => `${i + 1}. ${b.blanks?.[m[1] ?? '']?.accepted.join(' / ') ?? ''}`)
        .join('  ');
    case 'numeric':
      return `${b.answer}${b.tolerance ? ` ± ${b.tolerance}` : ''}${b.unit ? ` ${b.unit}` : ''}`;
    case 'long_answer':
      return b.rubric ?? null;
    case 'matching': {
      const pairs = b.pairs ?? [];
      const rights = shuffled(pairs, seed);
      return pairs
        .map((p, i) => `${i + 1}–${letter(rights.findIndex((r) => r.id === p.id))}`)
        .join(', ');
    }
    case 'ordering': {
      const items = b.items ?? [];
      const shown = shuffled(items, seed);
      return items.map((it) => `(${letter(shown.findIndex((x) => x.id === it.id))})`).join(', ');
    }
    case 'categorize':
      return (b.buckets ?? [])
        .map(
          (k) =>
            `${k.name}: ${(b.items ?? [])
              .filter((i) => i.bucketId === k.id)
              .map((i) => i.text)
              .join(', ')}`,
        )
        .join('; ');
    default:
      return null;
  }
}

type Row = {
  exam_id: string;
  subject_id: string;
  exam: string;
  class_name: string;
  subject: string;
  max_marks: number;
  pass_marks: number;
  exam_date: string | null;
  setter_user_id: string | null;
  setter: string | null;
  paper_status: 'draft' | 'submitted' | 'returned' | 'approved' | null;
  paper: Paper | null;
  review_note: string | null;
  reviewed_by: string | null;
  updated: string | null;
};
const ROWS = sql`
  select p.exam_id, p.subject_id, e.name as exam, c.name as class_name, sub.name as subject, p.max_marks, p.pass_marks,
    p.exam_date::text as exam_date, p.setter_user_id, su.display_name as setter, p.paper_status, p.paper, p.review_note,
    ru.display_name as reviewed_by, p.paper_updated_at::text as updated
  from exam_papers p join exams e on e.id = p.exam_id join classes c on c.id = e.class_id
  join subjects sub on sub.id = p.subject_id
  left join users su on su.id = p.setter_user_id left join users ru on ru.id = p.reviewed_by`;

const EDITABLE = ['draft', 'returned'];
const link = (examId: string, subjectId: string) => `/results/papers/${examId}/${subjectId}`;

@Injectable()
export class PapersService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** Reviewers see every assigned paper; a teacher sees the papers they were asked to set. */
  list(s: PaperScope) {
    return this.tenant(s, async (tx) =>
      (
        await tx.execute<Row>(sql`${ROWS} where p.setter_user_id is not null
          ${s.reviewer ? sql`` : sql`and p.setter_user_id = ${s.userId}`}
          order by (p.paper_status = 'submitted') desc, e.created_at desc, sub.name`)
      ).rows.map((r) => ({
        examId: r.exam_id,
        subjectId: r.subject_id,
        exam: r.exam,
        className: r.class_name,
        subject: r.subject,
        setter: r.setter,
        setterUserId: r.setter_user_id,
        status: r.paper_status,
        examDate: r.exam_date,
        updatedAt: r.updated,
      })),
    );
  }

  private async row(tx: Tx, s: PaperScope, examId: string, subjectId: string) {
    const [r] = (
      await tx.execute<Row>(
        sql`${ROWS} where p.exam_id = ${examId} and p.subject_id = ${subjectId}`,
      )
    ).rows;
    // The paper is confidential: only its setter and reviewers know it exists.
    if (!r || !(s.reviewer || (r.setter_user_id && r.setter_user_id === s.userId)))
      throw new AppError('RESOURCE_NOT_FOUND');
    return r;
  }

  get(s: PaperScope, examId: string, subjectId: string) {
    return this.tenant(s, async (tx) => {
      const r = await this.row(tx, s, examId, subjectId);
      const mine = r.setter_user_id === s.userId;
      return {
        examId,
        subjectId,
        exam: r.exam,
        className: r.class_name,
        subject: r.subject,
        maxMarks: r.max_marks,
        passMarks: r.pass_marks,
        examDate: r.exam_date,
        setter: r.setter,
        setterUserId: r.setter_user_id,
        status: r.paper_status,
        reviewNote: r.review_note,
        reviewedBy: r.reviewed_by,
        updatedAt: r.updated,
        paper: r.paper,
        totalMarks: paperMarks(r.paper),
        canEdit: mine && EDITABLE.includes(r.paper_status ?? ''),
        canReview: s.reviewer,
      };
    });
  }

  /** Assigns (or changes) the teacher who sets this paper. Not while it is submitted or approved. */
  assign(s: PaperScope, examId: string, subjectId: string, teacherUserId: string) {
    return this.tenant(s, async (tx) => {
      const ok = await tx.execute(sql`
        select 1 from memberships m join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.key = 'teacher'
        where m.user_id = ${teacherUserId} and m.status = 'active' limit 1`);
      if (!ok.rows.length)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'teacherUserId', message: 'choose an active teacher' },
        ]);
      const r = await this.row(tx, s, examId, subjectId);
      const u = await tx.execute(sql`
        update exam_papers set setter_user_id = ${teacherUserId}, paper_status = coalesce(paper_status, 'draft')
        where exam_id = ${examId} and subject_id = ${subjectId}
          and (paper_status is null or paper_status in ('draft', 'returned'))`);
      if (!u.rowCount) throw new AppError('PAPER_LOCKED');
      if (r.setter_user_id !== teacherUserId)
        await notifyUsers(tx, s.institutionId, [teacherUserId], {
          kind: 'exam_paper',
          title: `Please set the ${r.subject} paper`,
          body: `${r.exam} · ${r.class_name}. Write the paper in Edura and submit it for review.`,
          link: link(examId, subjectId),
        });
      await this.audit(tx, s, 'results.paper_assigned', 'exam_paper', examId, {
        subjectId,
        teacherUserId,
      });
    });
  }

  /** The setter saves their work. Only while it is a draft or has been returned to them. */
  save(s: PaperScope, examId: string, subjectId: string, input: PaperInput) {
    const paper = normalisePaper(input);
    return this.tenant(s, async (tx) => {
      const r = await this.row(tx, s, examId, subjectId);
      if (r.setter_user_id !== s.userId) throw new AppError('RESOURCE_NOT_FOUND');
      const u = await tx.execute(sql`
        update exam_papers set paper = ${JSON.stringify(paper)}::jsonb, paper_updated_at = now()
        where exam_id = ${examId} and subject_id = ${subjectId} and setter_user_id = ${s.userId}
          and paper_status in ('draft', 'returned')`);
      if (!u.rowCount) throw new AppError('PAPER_LOCKED');
      return { totalMarks: paperMarks(paper), questions: questionCount(paper) };
    });
  }

  /** Locks the paper and tells the reviewers. */
  submit(s: PaperScope, examId: string, subjectId: string) {
    return this.tenant(s, async (tx) => {
      const r = await this.row(tx, s, examId, subjectId);
      if (r.setter_user_id !== s.userId) throw new AppError('RESOURCE_NOT_FOUND');
      if (!questionCount(r.paper)) throw new AppError('PAPER_EMPTY');
      const u = await tx.execute(sql`
        update exam_papers set paper_status = 'submitted', paper_updated_at = now()
        where exam_id = ${examId} and subject_id = ${subjectId} and setter_user_id = ${s.userId}
          and paper_status in ('draft', 'returned')`);
      if (!u.rowCount) throw new AppError('PAPER_LOCKED');
      const reviewers = (
        await tx.execute<{ user_id: string }>(sql`
          select distinct m.user_id from memberships m join membership_roles mr on mr.membership_id = m.id
          join role_permissions rp on rp.role_id = mr.role_id and rp.permission_key = 'papers:review'
          where m.status = 'active' and m.user_id <> ${s.userId}`)
      ).rows.map((x) => x.user_id);
      await notifyUsers(tx, s.institutionId, reviewers, {
        kind: 'exam_paper',
        title: `${r.subject} paper submitted for review`,
        body: `${r.setter} submitted the ${r.subject} paper for ${r.exam} · ${r.class_name}.`,
        link: link(examId, subjectId),
      });
      await this.audit(tx, s, 'results.paper_submitted', 'exam_paper', examId, { subjectId });
    });
  }

  /** Sends the paper back to its setter for changes, with the reviewer's note. */
  returnToSetter(s: PaperScope, examId: string, subjectId: string, note: string) {
    return this.review(s, examId, subjectId, ['submitted', 'approved'], 'returned', note);
  }

  approve(s: PaperScope, examId: string, subjectId: string) {
    return this.review(s, examId, subjectId, ['submitted'], 'approved', null);
  }

  private review(
    s: PaperScope,
    examId: string,
    subjectId: string,
    from: string[],
    to: 'returned' | 'approved',
    note: string | null,
  ) {
    return this.tenant(s, async (tx) => {
      const r = await this.row(tx, s, examId, subjectId);
      const u = await tx.execute(sql`
        update exam_papers set paper_status = ${to}, review_note = ${note}, reviewed_by = ${s.userId}
        where exam_id = ${examId} and subject_id = ${subjectId}
          and paper_status in (${sql.join(
            from.map((f) => sql`${f}`),
            sql`, `,
          )})`);
      if (!u.rowCount) throw new AppError('RESULTS_INVALID_TRANSITION');
      if (r.setter_user_id)
        await notifyUsers(tx, s.institutionId, [r.setter_user_id], {
          kind: 'exam_paper',
          title:
            to === 'returned'
              ? `Your ${r.subject} paper was returned for changes`
              : `Your ${r.subject} paper was approved`,
          body: note ?? `${r.exam} · ${r.class_name}`,
          link: link(examId, subjectId),
        });
      await this.audit(tx, s, `results.paper_${to}`, 'exam_paper', examId, { subjectId });
    });
  }

  /** The paper as students will get it (no answers), and the answer key when asked for. */
  print(s: PaperScope, examId: string, subjectId: string, withKey: boolean) {
    return this.tenant(s, async (tx) => {
      const r = await this.row(tx, s, examId, subjectId);
      const [school] = (
        await tx.execute<{ name: string }>(sql`
          select coalesce(st.display_name, i.legal_name) as name from institutions i
          left join institution_settings st on st.institution_id = i.id
          where i.id = ${s.institutionId}`)
      ).rows;
      const p = r.paper;
      return {
        school: school?.name ?? '',
        exam: r.exam,
        className: r.class_name,
        subject: r.subject,
        examDate: r.exam_date,
        maxMarks: r.max_marks,
        totalMarks: paperMarks(p),
        status: r.paper_status,
        timeMinutes: p?.timeMinutes ?? null,
        instructions: p?.instructions ?? null,
        sections: (p?.sections ?? []).map((sec) => ({
          id: sec.id,
          heading: sec.heading,
          instructions: sec.instructions ?? null,
          attemptAny: sec.attemptAny ?? null,
          marks: sectionMarks(sec),
          questions: sec.questions.map((q) => ({
            id: q.id,
            type: q.type,
            prompt: q.prompt,
            marks: q.marks,
            view: viewFor(q.type, q.body, { shuffle: false, seed: seedOf(q.id) }),
            ...(withKey ? { key: keyText(q) } : {}),
          })),
        })),
      };
    });
  }
}
