import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GenerateForm } from '../app/(app)/ai/generate-form';
import { OutputView } from '../app/(app)/ai/output-view';
import { messageFor } from '../lib/client';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  push.mockClear();
});

const server = (status = 202, body: Record<string, unknown> = { id: 'g1', redactions: 2 }) => {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', f);
  return f;
};

describe('AI generate form', () => {
  it('sends curriculum inputs and one idempotency key, then opens the generation', async () => {
    const f = server();
    render(<GenerateForm kind="worksheet" />);
    await userEvent.type(screen.getByLabelText('Grade or class'), 'Grade 7');
    await userEvent.type(screen.getByLabelText('Subject'), 'Science');
    await userEvent.type(screen.getByLabelText('Topic'), 'Water cycle');
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/ai-tools/generations');
    const sent = JSON.parse(String(init.body));
    expect(sent.kind).toBe('worksheet');
    expect(sent.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.inputs).toMatchObject({
      gradeLevel: 'Grade 7',
      topic: 'Water cycle',
      parts: [
        { type: 'mcq', count: 5, marks: 1 },
        { type: 'short_answer', count: 3, marks: 2 },
      ],
    });
    // The page opens, telling how many items the privacy filter removed.
    expect(push).toHaveBeenCalledWith('/ai/generations/g1?removed=2');
  });

  it('says why a refusal happened and does not navigate', async () => {
    server(503, { code: 'AI_UNAVAILABLE' });
    render(<GenerateForm kind="lesson_plan" />);
    for (const [l, v] of [
      ['Grade or class', 'Grade 5'],
      ['Subject', 'Maths'],
      ['Topic', 'Fractions'],
    ] as const)
      await userEvent.type(screen.getByLabelText(l), v);
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nothing was saved/);
    expect(push).not.toHaveBeenCalled();
  });
});

describe('AI output', () => {
  it('shows a lesson plan with a rewrite button on each section', () => {
    const run = vi.fn();
    render(
      <OutputView
        kind="lesson_plan"
        rewrite={{ busy: null, run }}
        output={{
          title: 'Water cycle',
          objectives: ['Name the stages'],
          materials: [],
          sections: [
            { id: 's1', heading: 'Starter', minutes: 5, steps: ['Ask a question'] },
            { id: 's2', heading: 'Main', minutes: 25, steps: ['Draw it'] },
            { id: 's3', heading: 'Plenary', minutes: 10, steps: ['Quiz'] },
          ],
          assessment: [],
        }}
      />,
    );
    expect(screen.getAllByRole('button', { name: 'Rewrite this section' })).toHaveLength(3);
  });

  it('has words for the AI error codes', () => {
    for (const c of ['AI_UNAVAILABLE', 'AI_QUOTA_EXCEEDED', 'AI_BAD_OUTPUT', 'AI_DISABLED'])
      expect(messageFor(c)).not.toMatch(/Something went wrong/);
  });
});
