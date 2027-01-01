/** The rows an import refused, as a file that can be corrected and uploaded again. */

export interface SentRow extends Record<string, unknown> {
  name: string;
  username: string;
  place?: { className?: string; section?: string; campus?: string };
  guardian?: { name?: string; email?: string; phone?: string };
  profile?: { admissionNo?: string; gender?: string; dateOfBirth?: string; address?: string };
}
export interface RowProblem {
  /** 1 is the first student in the file. */
  row: number;
  field?: string;
  message: string;
}

/** Text a person typed must not run as a formula when the file is opened in a spreadsheet. */
const cell = (v: string) => {
  const safe =
    /^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && !/^[+-][\d\s().-]*$/.test(v)) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The column names are the ones the import reads; "Reason" is ignored on the way back in. */
export function failedRowsCsv(rows: SentRow[], problems: RowProblem[]): string {
  const head = [
    'Student name',
    'Class',
    'Section',
    'Campus',
    'Username',
    'Guardian name',
    'Guardian email',
    'Guardian phone',
    'Admission no',
    'Gender',
    'Date of birth',
    'Address',
    'Reason',
  ];
  const numbers = [...new Set(problems.map((p) => p.row))]
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const lines = numbers.flatMap((n) => {
    const r = rows[n - 1];
    if (!r) return [];
    const mine = problems.filter((p) => p.row === n);
    return [
      [
        r.name,
        r.place?.className,
        r.place?.section,
        r.place?.campus,
        // A username that is the problem is left out, so a free one is made next time.
        mine.some((p) => p.field === 'username') ? '' : r.username,
        r.guardian?.name,
        r.guardian?.email,
        r.guardian?.phone,
        r.profile?.admissionNo,
        r.profile?.gender,
        r.profile?.dateOfBirth,
        r.profile?.address,
        mine.map((p) => p.message).join('; '),
      ]
        .map((v) => cell(String(v ?? '')))
        .join(','),
    ];
  });
  return `\uFEFF${[head.join(','), ...lines].join('\r\n')}\r\n`;
}
