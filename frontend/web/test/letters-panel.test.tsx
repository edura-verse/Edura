import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));
const send = vi.fn();
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: (...a: unknown[]) => send(...a),
}));

import {
  LetterForm,
  type LetterRow,
  LettersPanel,
  type LetterTemplate,
} from '../app/(app)/letters-panel';
import { TemplateEditor } from '../app/(app)/people/letter-templates/template-editor';
import { messageFor } from '../lib/client';
import { pickDate } from './pick-date';

const T = (p: Partial<LetterTemplate>): LetterTemplate => ({
  key: 'leaving',
  title: 'School Leaving Certificate',
  audience: 'student',
  body: 'Left on {{leaving_date}}: {{reason}}. {{conduct}} {{note}}',
  asks: ['leaving_date', 'reason', 'conduct', 'note'],
  builtIn: true,
  edited: false,
  ...p,
});
const templates = [
  T({}),
  T({ key: 'experience', title: 'Experience Letter', audience: 'staff', asks: [] }),
];
const L = (p: Partial<LetterRow>): LetterRow => ({
  id: 'l1',
  title: 'Character Certificate',
  serial: 'LTR-2026-0001',
  issuedAt: '2026-12-08T10:00:00Z',
  issuedBy: 'Alpha owner',
  revokedAt: null,
  templateKey: 'character',
  ...p,
});

beforeEach(() => {
  send.mockReset();
  refresh.mockReset();
  push.mockReset();
});

describe('issuing a letter', () => {
  it('asks only what the template needs, previews, lets the text be edited, then issues and downloads', async () => {
    send
      .mockResolvedValueOnce({
        ok: true,
        data: { title: 'School Leaving Certificate', body: 'Left on 1 December 2026: Moving.' },
      })
      .mockResolvedValueOnce({ ok: true, data: { id: 'new-id', serial: 'LTR-2026-0002' } });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.getAttribute('href')).toBe('/api/letters/new-id/pdf');
    });
    render(<LetterForm userId="u1" audience="student" templates={templates} back="/students/u1" />);
    // only the student's templates are offered
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toContain(
      'School Leaving Certificate',
    );
    expect(screen.queryByRole('option', { name: 'Experience Letter' })).toBeNull();
    await userEvent.type(screen.getByLabelText('Reason'), 'Moving');
    await pickDate(/^Date of leaving/, '2026-12-01');
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(send).toHaveBeenNthCalledWith(1, 'POST', '/letters/preview', {
      templateKey: 'leaving',
      userId: 'u1',
      inputs: { reason: 'Moving', leaving_date: '2026-12-01' }, // blank answers are not sent
    });
    const text = await screen.findByLabelText('Letter text');
    await userEvent.type(text, ' Edited.');
    await userEvent.click(screen.getByRole('button', { name: 'Issue letter' }));
    expect(send).toHaveBeenNthCalledWith(2, 'POST', '/letters', {
      templateKey: 'leaving',
      userId: 'u1',
      title: 'School Leaving Certificate',
      body: 'Left on 1 December 2026: Moving. Edited.',
    });
    expect(click).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/students/u1'); // issued: back to the profile
    expect(refresh).toHaveBeenCalled();
  });

  it('says what went wrong and stays on the preview', async () => {
    send
      .mockResolvedValueOnce({ ok: true, data: { title: 'T', body: 'B' } })
      .mockResolvedValueOnce({ ok: false, data: { code: 'RESOURCE_NOT_FOUND' } });
    render(<LetterForm userId="u1" audience="student" templates={templates} back="/students/u1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Issue letter' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/not found/);
    expect(screen.getByLabelText('Letter text')).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('issued letters', () => {
  it('opens issuing on its own page', () => {
    render(<LettersPanel letters={[]} issueHref="/students/u1/letter" />);
    expect(screen.getByRole('link', { name: 'Issue a letter' }).getAttribute('href')).toBe(
      '/students/u1/letter',
    );
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });

  it('lists them with Download, and Revoke only for the ones still valid', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    send.mockResolvedValue({ ok: true, data: {} });
    render(
      <LettersPanel
        issueHref="/students/u1/letter"
        letters={[
          L({}),
          L({ id: 'l2', serial: 'LTR-2026-0002', revokedAt: '2026-12-09T00:00:00Z' }),
        ]}
      />,
    );
    expect(
      screen.getAllByRole('link', { name: 'Download' }).map((a) => a.getAttribute('href')),
    ).toEqual(['/api/letters/l1/pdf', '/api/letters/l2/pdf']);
    expect(screen.getByText('Revoked')).toBeTruthy();
    const revoke = screen.getAllByRole('button', { name: 'Revoke' });
    expect(revoke).toHaveLength(1);
    await userEvent.click(revoke[0] as HTMLElement);
    expect(confirm).toHaveBeenCalledWith(
      'Revoke this letter? It stays in the records, marked revoked.',
    );
    expect(send).toHaveBeenCalledWith('POST', '/letters/l1/revoke', {});
  });
});

describe('editing a template', () => {
  it('shows which placeholder was not known', async () => {
    send.mockResolvedValue({
      ok: false,
      data: {
        code: 'LETTER_TEMPLATE_INVALID',
        detail: [{ path: 'body', message: 'Unknown: nmae' }],
      },
    });
    render(<TemplateEditor />);
    await userEvent.type(screen.getByLabelText('Title'), 'Sports letter');
    await userEvent.type(screen.getByLabelText('Letter text'), 'Dear {{{{nmae}}');
    await userEvent.click(screen.getByRole('button', { name: 'Add template' }));
    expect(send).toHaveBeenCalledWith('POST', '/letters/templates', {
      title: 'Sports letter',
      audience: 'student',
      body: 'Dear {{nmae}}',
    });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The template uses a placeholder Edura does not know. Check the spelling inside {{ }}. Unknown: nmae.',
    );
  });

  it('offers Restore default only for an edited built-in, Archive only for the school’s own', () => {
    const { unmount } = render(<TemplateEditor template={T({ edited: true })} />);
    expect(screen.getByRole('button', { name: 'Restore default' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
    unmount();
    render(<TemplateEditor template={T({ key: 'custom_sports', builtIn: false })} />);
    expect(screen.getByRole('button', { name: 'Archive' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Restore default' })).toBeNull();
  });
});

it('has plain messages for the new error codes', () => {
  for (const c of ['LETTER_TEMPLATE_INVALID', 'WEBHOOK_URL_NOT_ALLOWED', 'INTEGRATION_LIMIT'])
    expect(messageFor(c)).not.toMatch(/Something went wrong/);
});
