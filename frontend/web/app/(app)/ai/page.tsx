import Link from 'next/link';
import { fmtDate } from '../../../lib/format';
import { apiGet, can, hasFeature, requirePermission } from '../../../lib/session';
import { Icon, type IconName } from '../../icons';
import { PageHead, Stat } from '../ui';
import {
  AiBanner,
  type Generation,
  NotInPlan,
  type Status,
  StatusPill,
  statusLine,
} from './ai-bits';

export const metadata = { title: 'AI Dashboard' };

// os-s9: the front door of the AI teacher suite: what is left this month, the tools, recent drafts.
const TOOLS: { href: string; title: string; text: string; icon: IconName }[] = [
  {
    href: '/ai/lesson-planner',
    title: 'Lesson Planner',
    text: 'A lesson plan with timings, steps and homework.',
    icon: 'book',
  },
  {
    href: '/ai/worksheet',
    title: 'Worksheet Generator',
    text: 'Questions of every type, with a separate answer key.',
    icon: 'clipboard',
  },
  {
    href: '/ai/quiz',
    title: 'Quiz & Test Creator',
    text: 'A test from your PDF, from what you ask for, or both.',
    icon: 'assessments',
  },
  {
    href: '/ai/assistant',
    title: 'Academic Assistant',
    text: 'Explain a topic, plan revision, find activities, map outcomes.',
    icon: 'teacher',
  },
  {
    href: '/results/papers',
    title: 'Exam Builder',
    text: 'Build an exam paper from the question bank or with AI suggestions.',
    icon: 'assessments',
  },
  {
    href: '/ai/generations',
    title: 'Saved Generations',
    text: 'Everything you have generated, ready to edit and print.',
    icon: 'grid',
  },
  {
    href: '/ai/templates',
    title: 'Template Library',
    text: 'Saved inputs you and your colleagues can reuse.',
    icon: 'repeat',
  },
];

export default async function AiDashboard() {
  const s = await requirePermission('ai:use');
  const head = (
    <PageHead
      title="AI Dashboard"
      sub="Draft lesson plans, worksheets and exam questions in minutes. You always check, edit and decide."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const [status, recent] = await Promise.all([
    apiGet<Status>('/ai-tools/status'),
    apiGet<{ rows: Generation[] }>('/ai-tools/generations?pageSize=5'),
  ]);
  const admin = can(s, 'settings:manage');
  return (
    <div className="stack">
      {head}
      <AiBanner />
      <dl className="stats">
        <Stat label="Left this month" value={status ? status.remaining : '–'} icon="chart" />
        <Stat
          label="Used this month"
          value={status ? `${status.used} of ${status.monthlyQuota}` : '–'}
          icon="clipboard"
        />
        <Stat label="Your saved drafts" value={status ? status.saved : '–'} icon="grid" />
      </dl>
      <p className={status?.enabled && status.providerConfigured ? 'muted' : 'alert'}>
        {statusLine(status)}
        {status?.resetsOn ? ` The count starts again on ${fmtDate(status.resetsOn)}.` : ''}
      </p>
      <ul className="tiles">
        {[
          ...TOOLS,
          ...(admin
            ? [
                {
                  href: '/ai/settings',
                  title: 'AI Settings',
                  text: 'Switch AI on or off, set the monthly limit and who may use it.',
                  icon: 'settings' as IconName,
                },
                {
                  href: '/ai/usage',
                  title: 'Usage Analytics',
                  text: 'How much AI your organization used, without any content.',
                  icon: 'chart' as IconName,
                },
              ]
            : []),
        ].map((t) => (
          <li key={t.href} className="tile open">
            <Link className="tile-link" href={t.href}>
              <Icon name={t.icon} />
              <div>
                <strong>{t.title}</strong>
                <p>{t.text}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {recent?.rows.length ? (
        <section className="card">
          <header className="card-head">
            <h2>Recent</h2>
            <Link className="card-more" href="/ai/generations">
              View all →
            </Link>
          </header>
          <ul className="card-body list">
            {recent.rows.map((g) => (
              <li key={g.id} className="row">
                <Link href={`/ai/generations/${g.id}`}>{g.title}</Link>
                <span className="muted">{g.kindLabel}</span>
                <StatusPill status={g.status} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
