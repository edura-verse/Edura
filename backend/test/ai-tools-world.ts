import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import type { Db } from '../src/platform/db/db.js';
import { JobRunner } from '../src/platform/jobs/runner.js';

/**
 * The recorded-response adapter for the AI teacher suite (tests only). Amazon Bedrock is replaced at
 * `fetch`: every request is recorded (so a test can read exactly what would have left the server)
 * and answered from canned, schema-valid JSON that echoes the topic it was asked about. No key, no
 * network, no cost. A live Bedrock call is NOT covered by anything in here.
 */
export interface Call {
  system: string;
  user: string;
  maxTokens: number;
  temperature: number;
}
export const KEY = 'bedrock-api-key-FAKE-0123456789abcdef';
export const AI_ON = {
  AI_PROVIDER: 'bedrock',
  AWS_BEARER_TOKEN_BEDROCK: KEY,
  AI_USER_PER_MINUTE: '1000',
  AI_MAX_REQUESTS_PER_MINUTE: '10000',
  AI_DAILY_BUDGET_USD: '1000',
  AI_MONTHLY_BUDGET_USD: '10000',
  AI_TENANT_MONTHLY_QUOTA: '500',
};

export const calls: Call[] = [];
/** Every request of the whole file (calls is emptied before each test). */
export const allCalls: Call[] = [];
export type Reply = { status: number; text?: string };
/** What the "model" answers next; defaults to the canned, valid answer for the prompt. */
export const mode: { fn: (prompt: string, n: number) => Reply } = { fn: () => ({ status: 200 }) };

const line = (p: string, k: string) => new RegExp(`^${k}: (.*)$`, 'm').exec(p)?.[1] ?? '';
const arr = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i + 1));

/** Valid JSON for any prompt this module builds, built from the Topic line. */
export function recorded(prompt: string): string {
  const task = line(prompt, 'Task');
  const topic = line(prompt, 'Topic');
  if (task === 'regenerate one section')
    return JSON.stringify({
      section: {
        heading: `Rewritten ${topic}`,
        minutes: 12,
        steps: [`A fresh idea about ${topic}`],
      },
    });
  if (task === 'regenerate one question') {
    const cur = JSON.parse(
      (prompt.split('write a clearly different one, same purpose):\n')[1] as string).split(
        '\n',
      )[0] as string,
    ) as { type: string };
    return JSON.stringify({ question: question(cur.type, topic, 99) });
  }
  switch (task) {
    case 'lesson_plan':
      return JSON.stringify({
        title: `Lesson on ${topic}`,
        durationMinutes: 40,
        objectives: [`Understand ${topic}`],
        materials: ['Board', 'Markers'],
        sections: ['Warm-up', 'Introduction', 'Main activity', 'Practice', 'Closure'].map((h) => ({
          heading: `${h}: ${topic}`,
          minutes: 8,
          steps: [`Teacher leads ${h.toLowerCase()} about ${topic}`],
          teacherNotes: `Watch for confusion about ${topic}`,
        })),
        assessment: [`Exit question on ${topic}`],
        homework: `Read about ${topic}`,
        differentiation: { support: [`Pair work on ${topic}`], extension: [`Research ${topic}`] },
      });
    case 'worksheet':
    case 'exam_questions':
    case 'quiz': {
      const questions = [...prompt.matchAll(/^- (\d+) x (\w+) \(/gm)].flatMap((m, k) =>
        arr(Number(m[1]), (i) => question(m[2] as string, topic, k * 100 + i)),
      );
      return JSON.stringify({
        title: `${topic} questions`,
        instructions: 'Answer all.',
        questions,
      });
    }
    case 'explanation':
      return JSON.stringify({
        title: `Understanding ${topic}`,
        summary: `${topic} explained simply.`,
        keyPoints: [`${topic} matters`],
        steps: [{ heading: `First look at ${topic}`, text: `Begin with ${topic}.` }],
        examples: [`An example of ${topic}`],
        commonMistakes: [`Confusing ${topic}`],
        checkQuestions: [`What is ${topic}?`],
      });
    case 'revision_plan': {
      const days = Number(/^Days available: (\d+)/m.exec(prompt)?.[1] ?? 3);
      return JSON.stringify({
        title: `Revising ${topic}`,
        days: arr(days, (d) => ({
          day: d,
          focus: `${topic} part ${d}`,
          tasks: [`Revise ${topic} ${d}`],
          minutes: 45,
        })),
        tips: [`Sleep before the exam on ${topic}`],
      });
    }
    case 'activities':
      return JSON.stringify({
        title: `Activities for ${topic}`,
        activities: arr(Number(/^Number of activities: (\d+)/m.exec(prompt)?.[1] ?? 2), (i) => ({
          name: `${topic} game ${i}`,
          minutes: 15,
          grouping: 'pairs',
          materials: ['Cards'],
          steps: [`Play the ${topic} game`],
          outcome: `Practise ${topic}`,
        })),
      });
    case 'outcome_map':
      return JSON.stringify({
        title: `Outcomes of ${topic}`,
        rows: [...prompt.matchAll(/^- (.+)$/gm)].slice(0, 1).map((m) => ({
          objective: m[1],
          activities: [`${topic} activity`],
          evidence: `Quiz on ${topic}`,
          level: 'apply',
        })),
        gaps: [],
      });
  }
  throw new Error(`the recorded adapter has no answer for task "${task}"`);
}

function question(type: string, topic: string, n: number) {
  const t = `${topic} item ${n} ${topic}`;
  switch (type) {
    case 'mcq':
      return {
        type,
        prompt: `Which is true: ${t}?`,
        options: [`${topic} one`, `${topic} two`, `${topic} three`, `${topic} four`],
        answer: 1,
        difficulty: 'easy',
      };
    case 'true_false':
      return { type, prompt: `True or false: ${t}.`, answer: true, difficulty: 'medium' };
    case 'short_answer':
      return { type, prompt: `State ${t}.`, answers: [topic], difficulty: 'medium' };
    case 'long_answer':
      return {
        type,
        prompt: `Discuss ${t} at length.`,
        rubric: `Covers ${topic}`,
        difficulty: 'hard',
      };
    case 'fill_blank':
      return {
        type,
        text: `${topic} is a ____ of ${n} ____`,
        answers: ['part', 'kind'],
        difficulty: 'easy',
      };
    default:
      return {
        type: 'matching',
        prompt: `Match ${t}`,
        pairs: [
          { left: `${topic} a`, right: `${n} b` },
          { left: `${topic} c`, right: `${n} d` },
        ],
        difficulty: 'medium',
      };
  }
}

/** Replaces `fetch` for one test file: records Bedrock requests, answers from `mode`. */
export function installAdapter() {
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as {
      messages: { content: { text: string }[] }[];
      system?: { text: string }[];
      inferenceConfig: { maxTokens: number; temperature: number };
    };
    const user = body.messages[0]?.content[0]?.text ?? '';
    const rec = {
      system: body.system?.[0]?.text ?? '',
      user,
      maxTokens: body.inferenceConfig.maxTokens,
      temperature: body.inferenceConfig.temperature,
    };
    calls.push(rec);
    allCalls.push(rec);
    const r = mode.fn(user, calls.length);
    if (r.status !== 200)
      return new Response(JSON.stringify({ message: 'down' }), { status: r.status });
    const text = r.text ?? recorded(user);
    return new Response(
      JSON.stringify({
        output: { message: { role: 'assistant', content: [{ text }] } },
        usage: { inputTokens: 500, outputTokens: 800, totalTokens: 1300 },
        stopReason: 'end_turn',
      }),
      { status: 200 },
    );
  });
}
export const resetAdapter = () => {
  calls.length = 0;
  mode.fn = () => ({ status: 200 });
};
export const newKey = () => randomUUID();

const mine = new Set<string>();
/** The institutions of this test file: only their jobs are run by `settle`. */
export const track = (...ids: string[]) => {
  for (const i of ids) mine.add(i);
};
/**
 * Runs the queued `ai.generate` jobs of this file's institutions to the end (a worker pass, made
 * deterministic). Another test file's jobs are left alone: its own fetch stub has to answer them.
 */
export async function settle(db: Db) {
  const runner = new JobRunner(db) as unknown as {
    forTenant(i: string): Promise<{ claimed: number }>;
  };
  for (const i of mine) for (;;) if (!(await runner.forTenant(i)).claimed) break;
}
