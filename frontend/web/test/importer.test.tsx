import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(),
}));

import { Importer, ImportReview } from '../app/(app)/students/import/importer';
import { send } from '../lib/client';

const pdf = () => new File(['%PDF-1.4'], 'class-6.pdf', { type: 'application/pdf' });
const upload = async () =>
  userEvent.upload(screen.getByLabelText('PDF or CSV file') as HTMLInputElement, pdf());
/** What the server answers after reading the uploaded file. */
const reads = (body: object, ok = true) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok, json: async () => body }));
const STUDENTS = {
  rows: [
    {
      name: 'Amna Khan',
      username: 'amna.khan',
      guardian: { name: 'Imran', email: 'imran@example.com', phone: '03001234567' },
    },
    {
      name: 'Bad Row',
      username: 'bad.row',
      guardian: { name: 'Imran', email: 'imran@example.com', phone: '123' },
    },
  ],
  columns: [
    { key: 'guardian.phone', field: 'Guardian phone', header: 'Contact No.' },
    { key: 'guardian.name', field: 'Guardian name', header: "Father's Name" },
    { key: 'name', field: 'Student name', header: 'Name of Student' },
  ],
  missing: [],
  ignored: ['Sr#', 'Class'],
  generatedUsernames: 2,
};
beforeEach(() => {
  vi.mocked(send).mockReset();
  push.mockReset();
  sessionStorage.clear();
});
/** Step 1 hands what was read to the review page through this tab's storage. */
const handedOver = (kind: string) =>
  JSON.parse(sessionStorage.getItem(`edura-import-${kind}`) ?? 'null');
afterEach(() => vi.unstubAllGlobals());

describe('student import', () => {
  it('says what is missing, when nothing was found, and when the file is too long', async () => {
    render(<Importer />);
    expect(screen.getByRole('link', { name: 'Download a template' }).getAttribute('download')).toBe(
      'students-template.csv',
    );
    reads({ ...STUDENTS, missing: ['Guardian email'] });
    await upload();
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /no column for: Guardian email.*Guardian phone \(“Contact No.”\)/,
    );
    expect(screen.queryByRole('button', { name: 'Check the file' })).toBeNull();

    reads({ rows: [], columns: [], missing: [], ignored: [] });
    await upload();
    expect((await screen.findByRole('alert')).textContent).toMatch(/No list of students/);

    reads({ ...STUDENTS, rows: Array.from({ length: 301 }, () => STUDENTS.rows[0]) });
    await upload();
    expect((await screen.findByRole('alert')).textContent).toMatch(/up to 300 students/);

    reads({ code: 'UNSUPPORTED_MEDIA_TYPE' }, false);
    await upload();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Upload a PDF or a CSV/);
    expect(push).not.toHaveBeenCalled(); // a file with problems never leaves the upload page
  });

  it('opens what was read on the review page, checks first, then adds and shows the passwords once', async () => {
    render(<Importer />);
    reads(STUDENTS);
    await upload();
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/students/import/review'));
    const [url, init] = vi.mocked(fetch).mock.lastCall as [string, RequestInit];
    expect(url).toBe('/api/student-tools/import/read?kind=students');
    expect(init.body).toBeInstanceOf(File); // the file itself goes to the server to be read
    expect(handedOver('students')).toEqual(STUDENTS);
    expect(screen.queryByRole('table')).toBeNull(); // the upload page does not grow a preview
    cleanup();

    render(<ImportReview />);
    expect(await screen.findByText(/2 students read/)).toBeTruthy();
    // The person sees how their own column names were understood, and every row before going on.
    expect(screen.getByText(/Guardian phone from “Contact No.”/).textContent).toMatch(
      /Not imported: Sr#, Class\..*no username for 2 students/,
    );
    const preview = screen.getByRole('table');
    expect(within(preview).getByText('amna.khan')).toBeTruthy();
    expect(within(preview).getByText('03001234567')).toBeTruthy();

    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        valid: 1,
        created: [],
        errors: [{ row: 2, field: 'guardian.phone', message: 'must be a Pakistani mobile number' }],
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/student-tools/import/students', {
      dryRun: true,
      rows: STUDENTS.rows,
    });
    expect(await screen.findByText(/1 row can be added; 1 problem to fix/)).toBeTruthy();
    const problems = screen.getByRole('table');
    expect(within(problems).getByText('2')).toBeTruthy(); // the row number shown in the list
    expect(within(problems).getByText('must be a Pakistani mobile number')).toBeTruthy();

    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        valid: 1,
        errors: [{ row: 2, message: 'PEOPLE_EMAIL_IN_USE' }],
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
    // A row refused while adding says why in words, not as a code.
    expect(screen.getByText(/row 2 \(That email address already belongs/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download the passwords/ })).toBeTruthy();
    expect(handedOver('students')).toBeNull(); // added: the rows no longer wait in the tab
  });

  it('says there is nothing to review when the tab holds no file', async () => {
    render(<ImportReview />);
    expect(
      (await screen.findByText(/Nothing to review/)).querySelector('a')?.getAttribute('href'),
    ).toBe('/students/import');
  });

  it('handles a server refusal without losing the file', async () => {
    sessionStorage.setItem('edura-import-students', JSON.stringify(STUDENTS));
    render(<ImportReview />);
    vi.mocked(send).mockResolvedValueOnce({ ok: false, data: { code: 'AUTHZ_PERMISSION_DENIED' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Check the file' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/do not have permission/);
    expect(screen.getByRole('button', { name: 'Check the file' })).toBeTruthy(); // can try again
  });
});

describe('staff import', () => {
  it('sends the chosen role and salary for the rows that give none', async () => {
    render(<Importer kind="staff" />);
    const rows = [
      { name: 'Usman Tariq', email: 'usman@example.com', details: { salaryMinor: 4500000 } },
    ];
    reads({
      rows,
      columns: [
        { key: 'email', field: 'Email', header: 'Official E-Mail' },
        { key: 'details.salaryMinor', field: 'Monthly salary', header: 'Basic Pay' },
        { key: 'name', field: 'Name', header: 'Teacher Name' },
      ],
      missing: [],
      ignored: [],
    });
    await upload();
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/staff/import/review'));
    expect(vi.mocked(fetch).mock.lastCall?.[0]).toBe('/api/student-tools/import/read?kind=staff');
    cleanup();

    render(
      <ImportReview kind="staff" customRoles={[{ key: 'lab_assistant', name: 'Lab Assistant' }]} />,
    );
    expect(await screen.findByText(/1 staff member read/)).toBeTruthy();
    expect(within(screen.getByRole('table')).getByText('45000')).toBeTruthy(); // rupees, not paisa

    await userEvent.selectOptions(screen.getByLabelText(/^Role/), 'lab_assistant');
    await userEvent.type(screen.getByLabelText(/^Monthly salary/), '30000');
    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: { valid: 1, created: [], errors: [] },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/student-tools/import/staff', {
      dryRun: true,
      rows,
      defaults: { roleKey: 'lab_assistant', salaryMinor: 3000000 },
    });
    expect(await screen.findByRole('button', { name: 'Add 1 staff member' })).toBeTruthy();
  });
});
