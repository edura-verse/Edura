import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(),
}));

import { failedRowsCsv } from '../app/(app)/students/import/failed-rows';
import { Importer, ImportReview } from '../app/(app)/students/import/importer';
import {
  StudentImporter,
  StudentImportReview,
} from '../app/(app)/students/import/student-importer';
import { send } from '../lib/client';

const pdf = () => new File(['%PDF-1.4'], 'class-6.pdf', { type: 'application/pdf' });
const upload = async () =>
  userEvent.upload(
    screen.getByLabelText('Excel (.xlsx), CSV or PDF file') as HTMLInputElement,
    pdf(),
  );
/** What the server answers after reading the uploaded file. */
const reads = (body: object, ok = true) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok, json: async () => body }));
const STUDENTS = {
  rows: [
    {
      name: 'Amna Khan',
      username: 'amna.khan',
      place: { className: 'grade 5', section: 'a' },
      matchKey: 'grade 5|a|',
    },
    {
      name: 'Bilal Ahmed',
      username: 'bilal.ahmed',
      place: { className: 'panchvi', section: 'b' },
      matchKey: 'panchvi|b|',
    },
  ],
  columns: [],
  missing: [],
  ignored: [],
  generatedUsernames: 2,
  places: {
    campuses: [{ id: 'main', name: 'Main Campus' }],
    classes: [
      { id: 'g5a', campusId: 'main', name: 'Grade 5 A', section: 'Primary' },
      { id: 'g5b', campusId: 'main', name: 'Grade 5 B', section: 'Primary' },
    ],
  },
  matches: [
    {
      key: 'grade 5|a|',
      className: 'grade 5',
      section: 'a',
      campus: '',
      classId: 'g5a',
      how: 'letter',
    },
    {
      key: 'panchvi|b|',
      className: 'panchvi',
      section: 'b',
      campus: '',
      classId: null,
      how: 'none',
    },
  ],
};
const studentUpload = async () =>
  userEvent.upload(
    screen.getByLabelText('CSV, Excel (.xlsx) or PDF file') as HTMLInputElement,
    pdf(),
  );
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
  it('offers a sample, and says when nothing was found or the file is too long', async () => {
    render(<StudentImporter />);
    expect(
      screen
        .getByRole('link', { name: 'Download a sample with 10 students' })
        .getAttribute('download'),
    ).toBe('students-sample.csv');

    reads({ ...STUDENTS, rows: [] });
    await studentUpload();
    expect((await screen.findByRole('alert')).textContent).toMatch(/No students were found/);

    reads({ ...STUDENTS, rows: Array.from({ length: 2001 }, () => STUDENTS.rows[0]) });
    await studentUpload();
    expect((await screen.findByRole('alert')).textContent).toMatch(/up to 2000 students/);

    reads({ code: 'UNSUPPORTED_MEDIA_TYPE' }, false);
    await studentUpload();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Upload a CSV/);
    expect(push).not.toHaveBeenCalled(); // a file with problems never leaves the upload page
  });

  it('opens the review page, where classes are matched and changed, flags are ticked, and all are added', async () => {
    render(<StudentImporter />);
    reads(STUDENTS);
    await studentUpload();
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/students/import/review'));
    const [url, init] = vi.mocked(fetch).mock.lastCall as [string, RequestInit];
    expect(url).toBe('/api/student-tools/import/read?kind=students');
    expect(init.body).toBeInstanceOf(File);
    expect(handedOver('students')).toEqual(STUDENTS);
    cleanup();

    render(<StudentImportReview />);
    expect(await screen.findByText(/2 students read: 1 ready, 1 need a class/)).toBeTruthy();
    expect(screen.getByText('Section read as a letter')).toBeTruthy();
    expect(screen.getByText('Not matched')).toBeTruthy();
    // Choosing a class for "panchvi b" applies to every row with that value.
    await userEvent.selectOptions(screen.getByLabelText('Class for panchvi'), 'g5b');
    expect(await screen.findByText(/2 students read: 2 ready/)).toBeTruthy();
    expect(screen.getByText('Chosen by you')).toBeTruthy();

    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        valid: 1,
        created: [],
        errors: [],
        flags: [{ row: 2, message: 'a student called Bilal Ahmed is already in Grade 5 B' }],
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/student-tools/import/students', {
      dryRun: true,
      rows: [
        { name: 'Amna Khan', username: 'amna.khan', classId: 'g5a' },
        { name: 'Bilal Ahmed', username: 'bilal.ahmed', classId: 'g5b' },
      ],
    });
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /Row 2: .*Already added\?/ }),
    );

    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        valid: 2,
        errors: [],
        flags: [],
        created: [
          {
            row: 1,
            name: 'Amna Khan',
            className: 'Grade 5 A',
            username: 'amna.khan',
            tempPassword: 'abcd-efgh-jkmn',
            parentUsername: 'amna.khan.parent',
            parentEmail: null,
            parentTempPassword: 'pqrs-tuvw-xyz2',
          },
        ],
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 student' }));
    expect(vi.mocked(send).mock.lastCall?.[2]).toMatchObject({
      dryRun: false,
      rows: [{ classId: 'g5a' }, { classId: 'g5b', confirmDuplicate: true }],
    });
    expect(await screen.findByText(/Added 1 student\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download the passwords sheet/ })).toBeTruthy();
    expect(handedOver('students')).toBeNull(); // added: the rows no longer wait in the tab
  });

  it('sends the class the file named when none is chosen, and groups and downloads what was refused', async () => {
    sessionStorage.setItem('edura-import-students', JSON.stringify(STUDENTS));
    render(<StudentImportReview />);
    const refusal = {
      ok: true,
      data: {
        valid: 1,
        created: [],
        flags: [],
        errors: [
          { row: 2, field: 'classId', message: "class 'panchvi' section 'b' does not exist" },
        ],
        enrolment: { free: false, trial: 'running', placesLeft: 0, limit: 50 },
      },
    };
    vi.mocked(send).mockResolvedValueOnce(refusal);
    await userEvent.click(await screen.findByRole('button', { name: 'Check the file' }));
    expect(vi.mocked(send).mock.lastCall?.[2]).toMatchObject({
      rows: [
        { name: 'Amna Khan', classId: 'g5a' },
        { name: 'Bilal Ahmed', place: { className: 'panchvi', section: 'b' } },
      ],
    });
    expect(await screen.findByText(/1 of 2 rows cannot be imported/)).toBeTruthy();
    expect(screen.getByText(/class 'panchvi' section 'b' does not exist — 1 row/)).toBeTruthy();
    expect(screen.getByText('Row 2 Bilal Ahmed (panchvi · b)')).toBeTruthy();
    expect(screen.getByText(/your free trial has 0 of 50 places left/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download the rows that failed/ })).toBeTruthy();

    // Asked to, it adds them with no class instead: the file's class is no longer sent.
    await userEvent.click(screen.getByRole('checkbox', { name: /with no class/ }));
    vi.mocked(send).mockResolvedValueOnce({
      ok: true,
      data: {
        valid: 2,
        errors: [],
        flags: [],
        noClass: 1,
        enrolment: { free: false, trial: 'none', placesLeft: null, limit: 50 },
        quotes: [{ id: 'q', label: 'Q-12', status: 'submitted', students: 2, campus: 'Main' }],
        created: [],
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
    const sent = vi.mocked(send).mock.lastCall?.[2] as { rows: object[] };
    expect(sent.rows[1]).toEqual({ name: 'Bilal Ahmed', username: 'bilal.ahmed' });
  });

  it('writes the refused rows back as a file the import reads', () => {
    const csv = failedRowsCsv(
      [
        { name: 'Ok Row', username: 'ok.row' },
        {
          name: '=cmd()',
          username: 'taken.name',
          place: { className: 'Grade 1', section: 'B' },
          guardian: { phone: '+92 300 1234567' },
        },
      ],
      [
        { row: 2, field: 'username', message: 'that username is taken' },
        { row: 0, message: 'ignored' },
      ],
    );
    const [head, line, end] = csv.replace('\uFEFF', '').split('\r\n');
    expect(head).toBe(
      'Student name,Class,Section,Campus,Username,Guardian name,Guardian email,Guardian phone,Admission no,Gender,Date of birth,Address,Reason',
    );
    expect(line).toBe("'=cmd(),Grade 1,B,,,,,+92 300 1234567,,,,,that username is taken");
    expect(end).toBe('');
  });

  it('says there is nothing to review when the tab holds no file', async () => {
    render(<StudentImportReview />);
    expect(
      (await screen.findByText(/Nothing to review/)).querySelector('a')?.getAttribute('href'),
    ).toBe('/students/import');
  });

  it('handles a server refusal without losing the file', async () => {
    sessionStorage.setItem('edura-import-students', JSON.stringify(STUDENTS));
    render(<StudentImportReview />);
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
