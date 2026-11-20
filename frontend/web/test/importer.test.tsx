import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(),
}));

import { Importer } from '../app/(app)/students/import/importer';
import { send } from '../lib/client';

const csv = (text: string) => new File([text], 'students.csv', { type: 'text/csv' });
const HEAD = 'name,username,guardian_name,guardian_email,guardian_phone';
const upload = async (text: string) =>
  userEvent.upload(screen.getByLabelText('CSV file') as HTMLInputElement, csv(text));
beforeEach(() => vi.mocked(send).mockReset());

describe('student import', () => {
  it('tells the user which columns are missing and offers a template', async () => {
    render(<Importer />);
    expect(screen.getByRole('link', { name: 'Download a template' }).getAttribute('download')).toBe(
      'students-template.csv',
    );
    await upload('name,username\nAmna,amna');
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /Missing: guardian_name, guardian_email, guardian_phone/,
    );
    expect(screen.queryByRole('button', { name: 'Check the file' })).toBeNull();
  });

  it('refuses an empty file and a file that is too long', async () => {
    render(<Importer />);
    await upload(`${HEAD}\n`);
    expect((await screen.findByRole('alert')).textContent).toMatch(/no students/);
    const many = Array.from(
      { length: 301 },
      (_, i) => `S${i},s${i},P,p${i}@x.pk,0300 1234567`,
    ).join('\n');
    await upload(`${HEAD}\n${many}`);
    expect((await screen.findByRole('alert')).textContent).toMatch(/up to 300 students/);
  });

  it('checks first, shows each problem by spreadsheet row, then adds and shows the passwords once', async () => {
    render(<Importer />);
    await upload(
      `GUARDIAN_PHONE, Username,Name,guardian name,Guardian-Email\n0300 1234567,amna.khan,Amna Khan,Imran,imran@example.com\n0300 1234567,x,Bad Row,Imran,imran@example.com\n`,
    );
    // Header names are matched loosely (case, spaces, dashes), in any order.
    expect(await screen.findByText(/2 students read/)).toBeTruthy();
    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        valid: 1,
        created: [],
        errors: [{ row: 2, field: 'username', message: 'Too small' }],
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/student-tools/import/students', {
      dryRun: true,
      rows: [
        {
          name: 'Amna Khan',
          username: 'amna.khan',
          guardian: { name: 'Imran', email: 'imran@example.com', phone: '0300 1234567' },
        },
        {
          name: 'Bad Row',
          username: 'x',
          guardian: { name: 'Imran', email: 'imran@example.com', phone: '0300 1234567' },
        },
      ],
    });
    expect(await screen.findByText(/1 row can be added; 1 problem to fix/)).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByText('3')).toBeTruthy(); // row 2 of the data is row 3 of the file
    expect(within(table).getByText('Too small')).toBeTruthy();

    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        valid: 1,
        errors: [],
        created: [
          {
            row: 1,
            name: 'Amna Khan',
            username: 'amna.khan',
            tempPassword: 'Temp-Pass-123',
            guardianTempPassword: null,
          },
        ],
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 student' }));
    expect(vi.mocked(send).mock.lastCall?.[2]).toMatchObject({ dryRun: false });
    expect(await screen.findByText(/Added 1 student/)).toBeTruthy();
    expect(screen.getByText('Temp-Pass-123')).toBeTruthy();
    expect(screen.getByText('existing account')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download the passwords/ })).toBeTruthy();
  });

  it('handles a server refusal without losing the file', async () => {
    render(<Importer />);
    await upload(`${HEAD}\nAmna,amna,Imran,imran@example.com,0300 1234567`);
    vi.mocked(send).mockResolvedValueOnce({ ok: false, data: { code: 'AUTHZ_PERMISSION_DENIED' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Check the file' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/do not have permission/);
    expect(screen.getByRole('button', { name: 'Check the file' })).toBeTruthy(); // can try again
  });
});
