import Link from 'next/link';
import type { ReactNode } from 'react';
import { Pill } from '../ui';

// os-s9: shared pieces of the AI teacher suite.

/** Shown on every output: in the app, in print and on the phone. */
export const AI_LABEL = 'AI-generated draft, check before use';

export const AiBanner = () => (
  <p className="ai-banner" role="note">
    {AI_LABEL}. Nothing here reaches students unless you choose to use it.
  </p>
);

export const KIND_LABEL: Record<string, string> = {
  lesson_plan: 'Lesson plan',
  worksheet: 'Worksheet',
  exam_questions: 'Exam questions',
  quiz: 'Quiz or test',
  explanation: 'Topic explanation',
  revision_plan: 'Revision plan',
  activities: 'Activity ideas',
  outcome_map: 'Outcome mapping',
};

/** The kinds whose output is a set of questions. */
export const isQuestionKind = (kind: string) =>
  kind === 'worksheet' || kind === 'exam_questions' || kind === 'quiz';

/** The assistant kinds share one page (`/ai/assistant?kind=`). */
export const ASSISTANT_KINDS = [
  'explanation',
  'revision_plan',
  'activities',
  'outcome_map',
] as const;

export const STATUS: Record<string, [string, 'ok' | 'warn' | 'danger' | undefined]> = {
  queued: ['In the queue', 'warn'],
  running: ['Being written', 'warn'],
  done: ['Ready', 'ok'],
  failed: ['Failed', 'danger'],
};

export const StatusPill = ({ status }: { status: string }) => (
  <Pill tone={STATUS[status]?.[1]}>{STATUS[status]?.[0] ?? status}</Pill>
);

/** What a signed-in person without the plan feature sees instead of an AI page. */
export const NotInPlan = ({ head }: { head: ReactNode }) => (
  <div className="stack narrow">
    {head}
    <section className="card card-body">
      <p>The AI teacher tools are part of Enterprise.</p>
      <Link className="btn" href="/admin/subscription">
        See plans
      </Link>
    </section>
  </div>
);

export interface Generation {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  status: string;
  label: string;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  inputs?: Record<string, unknown> & { paper?: { examId: string; subjectId: string } };
  output?: unknown;
}

export interface Status {
  providerConfigured: boolean;
  enabled: boolean;
  monthlyQuota: number;
  used: number;
  remaining: number;
  saved: number;
  resetsOn: string;
}

/** A short line telling the person what AI can do right now. */
export function statusLine(s: Status | null): string {
  if (!s) return 'The AI tools could not be reached right now.';
  if (!s.enabled) return 'The AI tools are switched off for your organization.';
  if (!s.providerConfigured) return 'The AI service is not connected on this server yet.';
  return `${s.remaining} of ${s.monthlyQuota} generations left this month for your organization.`;
}
