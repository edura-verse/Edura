import { Inject, Injectable } from '@nestjs/common';
import { AiService } from '../../platform/ai/ai.service.js';
import type { AuthContext } from '../../platform/authz/access.js';
import { type Actor, actorOf } from '../../platform/authz/actor.js';
import { PERMISSIONS } from '../../platform/authz/permissions.js';
import { Db } from '../../platform/db/db.js';
import { TenantService } from '../../platform/db/tenant-service.js';
import { TimetableService } from '../academics/application/timetable.service.js';
import { AssessmentsService } from '../assessments/application/assessments.service.js';
import { DailyAttendanceService } from '../attendance/application/daily-attendance.service.js';
import { CommunicationsService } from '../communications/application/communications.service.js';
import { CoursesService, type Scope } from '../courses/application/courses.service.js';
import { FeesService } from '../fees/application/fees.service.js';
import { PeopleService } from '../people/application/people.service.js';
import { type Card, RahbarAgent } from './agent.js';
import { DAYS, pkr, statusWord, translator } from './answers.js';
import { GUIDES } from './content/guides.js';
import { INTENTS } from './content/intents.js';
import { MANUAL } from './content/manual.js';
import { type Ctx, suggest, understand } from './engine.js';
import { pick, routing } from './router.js';
import { type Lang, normalize } from './text.js';

export interface Reply {
  kind: 'answer' | 'guide' | 'denied' | 'unsure' | 'action';
  intent?: string;
  lang: Lang;
  title: string;
  lines: string[];
  link?: { href: string; label: string };
  suggestions?: string[];
  /** kind 'action': the form the person checks and confirms (POST /assistant/act). */
  card?: Card;
}

type T = ReturnType<typeof translator>;
interface C {
  auth: AuthContext;
  a: Actor;
  /** Staff scope: everything for those who manage courses, otherwise only courses they teach. */
  scope: Scope;
  lang: Lang;
  ctx: Ctx;
  /** Normalized words of the question, used only to pick people/courses out of what the caller may already see. */
  words: Set<string>;
  t: T;
}
type Body = Pick<Reply, 'title' | 'lines'>;

const SHOW = 20;
// School news: calendar events, exam dates and stock notices, plus notices people were sent
// before the Communication section was removed.
const ANNOUNCEMENT_KINDS = new Set([
  'calendar_event',
  'exam_dates',
  'announcement',
  'notice',
  'class_message',
  'event',
  'exam',
]);

const cap = (lines: string[], t: T): string[] =>
  lines.length > SHOW ? [...lines.slice(0, SHOW), t('more', lines.length - SHOW)] : lines;

/**
 * People (or courses) the question names, chosen ONLY from rows the caller can already see. A name
 * that matches nothing filters nothing: this can narrow an answer, never widen it.
 */
function named<R>(words: Set<string>, rows: R[], nameOf: (r: R) => string): R[] {
  return rows.filter((r) => {
    const parts = normalize(nameOf(r)).split(' ').filter(Boolean);
    return (
      parts.length > 0 &&
      (parts.every((p) => words.has(p)) ||
        ((parts[0] as string).length >= 3 && words.has(parts[0] as string)))
    );
  });
}

@Injectable()
export class AssistantService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(CoursesService) private readonly courses: CoursesService,
    @Inject(DailyAttendanceService) private readonly attendance: DailyAttendanceService,
    @Inject(AssessmentsService) private readonly assessments: AssessmentsService,
    @Inject(FeesService) private readonly fees: FeesService,
    @Inject(TimetableService) private readonly timetable: TimetableService,
    @Inject(CommunicationsService) private readonly comms: CommunicationsService,
    @Inject(AiService) private readonly ai: AiService,
    @Inject(RahbarAgent) private readonly agent: RahbarAgent,
  ) {
    super(db);
    // Fail at boot, not with a 500 later, if a trained intent has no answer.
    const missing = INTENTS.filter((i) => i.id !== 'offtopic' && !this.handlers[i.id]);
    if (missing.length)
      throw new Error(`assistant intents without a handler: ${missing.map((i) => i.id)}`);
  }

  async ask(
    auth: AuthContext,
    text: string,
    web?: { token: string; ip: string; earlier: string[] },
  ): Promise<Reply> {
    const a = actorOf(auth);
    const ctx: Ctx = {
      family: auth.roles.some((r) => r === 'student' || r === 'guardian'),
      perms: auth.permissions,
      admin: PERMISSIONS.every((p) => auth.permissions.has(p)),
      student: auth.roles.includes('student'),
      guardian: auth.roles.includes('guardian'),
    };
    let u = understand(text, ctx);
    // With AI on, Gemini answers first (agent.ts); without an answer from it, the engine below does.
    const g =
      this.ai.enabled && web?.token && auth.institutionId
        ? await this.agent.answer(auth, web.token, web.ip, text, web.earlier)
        : null;
    if (g) {
      const reply: Reply =
        g.kind === 'action'
          ? { kind: 'action', lang: u.lang, title: g.card.title, lines: [], card: g.card }
          : (() => {
              const [first = '', ...rest] = g.text.split('\n').filter((l) => l.trim());
              return {
                kind: 'answer' as const,
                lang: u.lang,
                title: first.replace(/^[-*]\s*/, ''),
                lines: rest.map((l) => l.replace(/^\s*[-*•]\s*/, '')),
                ...(g.link ? { link: { href: g.link, label: translator(u.lang)('open') } } : {}),
              };
            })();
      await this.tenant(a, (tx) =>
        this.audit(tx, a, 'assistant.asked', undefined, undefined, {
          kind: reply.kind,
          lang: reply.lang,
          ai: 'agent',
          ...(g.kind === 'action' ? { action: g.card.name } : {}),
        }),
      );
      return reply;
    }
    // With AI on, a question the engine is not sure of goes to the model, which only chooses among
    // the answers this caller is allowed (router.ts). No answer from it = the engine's own answer.
    const r = this.ai.enabled ? routing(text, ctx, u) : undefined;
    const chosen = r
      ? await this.ai.complete({
          feature: 'rahbar',
          tenant: a.institutionId,
          system: r.system,
          user: r.user,
          maxTokens: 8,
        })
      : null;
    if (r && chosen !== null) u = pick(chosen, r, u);
    const t = translator(u.lang);
    let reply: Reply;
    if (u.kind === 'guide') {
      const g = GUIDES.find((x) => x.id === u.guideId);
      if (!g) throw new Error('guide missing');
      reply = {
        kind: 'guide',
        lang: u.lang,
        title: t('guide', g.title[u.lang]),
        lines: g.steps[u.lang].map((s, i) => `${i + 1}. ${s}`),
        link: { href: g.href, label: t('open') },
      };
    } else if (u.kind === 'manual') {
      const m = MANUAL.find((x) => x.id === u.manualId);
      if (!m) throw new Error('manual entry missing');
      reply = { kind: 'guide', lang: u.lang, title: m.title, lines: m.lines };
    } else if (u.kind === 'denied') {
      reply = {
        kind: 'denied',
        lang: u.lang,
        title: t('denied'),
        lines: [t('deniedHelp')],
        suggestions: suggest(ctx, u.lang),
      };
    } else if (u.kind === 'unsure') {
      reply = {
        kind: 'unsure',
        lang: u.lang,
        title: t('unsure'),
        lines: [t('unsureHelp')],
        suggestions: u.suggestions,
      };
    } else {
      const c: C = {
        auth,
        a,
        ctx,
        lang: u.lang,
        t,
        scope: { ...a, all: auth.permissions.has('courses:manage') },
        words: new Set(normalize(text).split(' ')),
      };
      const run = this.handlers[u.intent];
      if (!run) throw new Error(`no handler for ${u.intent}`);
      reply = { kind: 'answer', intent: u.intent, lang: u.lang, ...(await run(c)) };
    }
    // Only unanswered questions keep their text (to improve the training phrases); never answered ones.
    await this.tenant(a, (tx) =>
      this.audit(tx, a, 'assistant.asked', undefined, undefined, {
        kind: reply.kind,
        intent: reply.intent,
        lang: reply.lang,
        ...(chosen !== null ? { ai: true } : {}),
        ...(reply.kind === 'unsure' ? { text: text.slice(0, 200) } : {}),
      }),
    );
    return reply;
  }

  private readonly handlers: Record<string, (c: C) => Promise<Body>> = {
    greeting: async (c) => ({ title: c.t('hello'), lines: suggest(c.ctx, c.lang) }),
    about: async (c) => ({
      title: c.t('aboutTitle'),
      lines: [c.t('aboutWhat'), c.t('aboutScope'), ...suggest(c.ctx, c.lang)],
    }),
    capabilities: async (c) => ({
      title: c.t('capsTitle'),
      lines: [c.t('capsGuide'), c.t('capsData'), ...suggest(c.ctx, c.lang)],
    }),
    my_attendance: async (c) => {
      const { ids } = await this.kids(c);
      const rows = await this.attendance.forStudents({ ...c.a, all: false } as Actor, ids);
      return this.list(c, c.t('attTitle'), rows, (r) =>
        c.t(
          'attLine',
          r.studentName,
          r.percent ?? 0,
          r.present,
          r.absent,
          r.late,
          r.leave,
          r.present + r.absent + r.late + r.leave,
        ),
      );
    },
    my_results: async (c) => {
      const { ids, named: n } = await this.kids(c);
      const rows = await this.assessments.forStudents({ ...c.a, all: false }, ids);
      return this.list(
        c,
        c.t('resTitle'),
        rows,
        (r) =>
          this.who(n, r.studentName) +
          c.t('resLine', r.title, r.marks, r.totalMarks, r.percent, r.course),
      );
    },
    my_fees: async (c) => {
      const { ids, named: n } = await this.kids(c);
      const rows = await this.fees.forStudents(c.a, ids);
      const body = this.list(
        c,
        c.t('feesTitle'),
        rows,
        (r) =>
          this.who(n, r.studentName) +
          c.t(
            'feeLine',
            r.title,
            pkr(r.balanceMinor),
            pkr(r.amountMinor),
            r.dueOn,
            statusWord(r.status, c.lang),
          ),
      );
      const due = rows.reduce((s, r) => s + r.balanceMinor, 0);
      return rows.length ? { ...body, lines: [c.t('feeTotal', pkr(due)), ...body.lines] } : body;
    },
    my_courses: async (c) => {
      const { ids, named: n } = await this.kids(c);
      const rows = await this.courses.forStudents(c.a, ids);
      return this.list(
        c,
        c.t('coursesTitle'),
        rows,
        (r) => this.who(n, r.studentName) + c.t('courseTeacher', r.name, r.teacherName ?? '-'),
      );
    },
    my_timetable: async (c) => {
      const { kids, named: n } = await this.kids(c);
      const periods = new Map((await this.timetable.listPeriods(c.a)).map((p) => [p.id, p]));
      const lines: string[] = [];
      for (const k of kids) {
        const entries = await this.timetable.view(c.a, { studentUserId: k.userId });
        entries.sort(
          (x, y) =>
            x.day - y.day ||
            (periods.get(x.periodId)?.periodNo ?? 0) - (periods.get(y.periodId)?.periodNo ?? 0),
        );
        for (const e of entries) {
          const p = periods.get(e.periodId);
          lines.push(
            `${this.who(n, k.name)}${DAYS[c.lang][e.day]} ${p?.name ?? ''} (${p?.startsAt}-${p?.endsAt}): ${e.subject}${e.teacher ? `, ${e.teacher}` : ''}`,
          );
        }
      }
      return this.list(c, c.t('ttTitle'), lines, (l) => l);
    },
    announcements: async (c) => {
      const rows = (await this.comms.mine(c.a)).filter((m) => ANNOUNCEMENT_KINDS.has(m.kind));
      return this.list(
        c,
        c.t('annTitle'),
        rows.slice(0, 5),
        (m) => `${m.title} (${m.at.slice(0, 10)}): ${m.body.slice(0, 140)}`,
      );
    },
    list_courses: async (c) => {
      const rows = await this.courses.list(c.scope);
      return this.list(
        c,
        c.t('coursesTitle'),
        rows,
        (r) =>
          c.t('courseCount', r.name, r.students) +
          (c.scope.all && r.teacherName ? `, ${r.teacherName}` : ''),
      );
    },
    class_attendance: async (c) => {
      // The classes of the courses this person may see; each class's daily register is the source.
      const classes = new Map<string, string>();
      for (const k of await this.courses.list(c.scope))
        if (k.classId)
          classes.set(k.classId, [k.className, k.sectionName].filter(Boolean).join(' '));
      const all = [...classes].map(([id, name]) => ({ id, name }));
      const picked = named(c.words, all, (r) => r.name);
      const lines: string[] = [];
      for (const cls of (picked.length ? picked : all).slice(0, 10)) {
        const students = await this.attendance.report(
          { ...c.a, admin: c.scope.all },
          cls.id,
          '1900-01-01',
          '9999-12-31',
        );
        const who = named(c.words, students, (r) => r.name);
        for (const r of who.length ? who : students)
          lines.push(
            c.t(
              'classAttLine',
              cls.name,
              r.name,
              r.percent ?? 0,
              r.present,
              r.absent,
              r.present + r.absent + r.late + r.leave,
            ),
          );
      }
      return this.list(c, c.t('classAttTitle'), lines, (l) => l);
    },
    class_marks: async (c) => {
      const rows = await this.assessments.list(c.scope);
      const lines = rows
        .slice(0, 10)
        .map((r) =>
          c.t(
            'markLine',
            r.course,
            r.title,
            r.graded,
            r.enrolled,
            r.published ? c.t('published') : '',
          ),
        );
      // A named student narrows the answer to their own marks in the latest assessments.
      for (const r of rows.slice(0, 5)) {
        const d = await this.assessments.get(c.scope, r.id);
        for (const s of named(c.words, d.students, (x) => x.name))
          if (s.marks !== null)
            lines.push(c.t('studentMark', s.name, d.title, s.marks, d.totalMarks));
      }
      return this.list(c, c.t('marksTitle'), lines, (l) => l);
    },
    fees_due: async (c) => {
      let rows = (await this.fees.list(c.a)).filter((r) => r.balanceMinor > 0);
      const who = named(c.words, rows, (r) => r.studentName);
      if (who.length) rows = who;
      rows.sort(
        (x, y) =>
          Number(y.status === 'overdue') - Number(x.status === 'overdue') ||
          y.balanceMinor - x.balanceMinor,
      );
      const body = this.list(c, c.t('dueTitle'), rows, (r) =>
        c.t('dueLine', r.studentName, pkr(r.balanceMinor), r.title, statusWord(r.status, c.lang)),
      );
      const due = rows.reduce((s, r) => s + r.balanceMinor, 0);
      return rows.length ? { ...body, lines: [c.t('feeTotal', pkr(due)), ...body.lines] } : body;
    },
    org_overview: async (c) => {
      // Counts only. Each extra line appears only if the caller may see that area anyway.
      const [students, staff] = await Promise.all([
        this.people.listStudents(c.a),
        this.people.listStaff(c.a),
      ]);
      const active = students.filter((s) => s.status === 'active').length;
      const lines = [
        c.t('orgStudents', students.length, active, students.length - active),
        c.t('staffTitle', staff.length),
      ];
      if (c.auth.permissions.has('courses:read'))
        lines.push(c.t('orgCourses', (await this.courses.list(c.scope)).length));
      if (c.auth.permissions.has('fees:read')) {
        const due = (await this.fees.list(c.a)).reduce(
          (s, r) => s + Math.max(0, r.balanceMinor),
          0,
        );
        lines.push(c.t('feeTotal', pkr(due)));
      }
      return { title: c.t('orgTitle'), lines };
    },
    students_overview: async (c) => {
      // Name, class and status only: guardian contact details in this list are never used here.
      const all = await this.people.listStudents(c.a);
      const who = named(c.words, all, (r) => r.name);
      return this.list(
        c,
        c.t('studentsTitle', all.length),
        who.length ? who : all,
        (r) =>
          `${r.name}${r.className ? ` (${r.className})` : ''}${r.status === 'active' ? '' : ` - ${c.t('pending')}`}`,
      );
    },
    staff_overview: async (c) => {
      const all = await this.people.listStaff(c.a);
      const who = named(c.words, all, (r) => r.name);
      return this.list(
        c,
        c.t('staffTitle', all.length),
        who.length ? who : all,
        (r) => `${r.name} (${r.designation ?? r.role})`,
      );
    },
  };

  /** The active students this person may ask about: themselves (student) or their linked children (guardian). */
  private async kids(c: C) {
    const kids = await this.people.ownedStudents(c.a);
    return {
      kids,
      ids: kids.map((k) => k.userId),
      named: kids.some((k) => k.userId !== c.a.userId),
    };
  }

  /** A guardian sees which child a line is about; a student does not need their own name repeated. */
  private who(show: boolean, name: string) {
    return show ? `${name}: ` : '';
  }

  private list<R>(c: C, title: string, rows: R[], line: (r: R) => string): Body {
    return { title, lines: rows.length ? cap(rows.map(line), c.t) : [c.t('nothing')] };
  }
}
