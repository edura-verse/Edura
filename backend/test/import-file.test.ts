import { describe, expect, it } from 'vitest';
import {
  matchColumns,
  parseCsv,
  readImportFile,
} from '../src/modules/people/application/import-file.js';
import { type PdfText, pdfOf } from './games/make-pdf.js';

const csv = (text: string) => new TextEncoder().encode(text);
/** One table line: each [x, text] is a cell. */
const line = (y: number, cells: [number, string][], bold = false): PdfText[] =>
  cells.map(([x, text]) => ({ x, y, text, size: 9, bold }));

describe('recognising columns by what their name means', () => {
  const student = (...h: string[]) => Object.fromEntries(matchColumns(h, 'students'));
  it('reads the names schools really use', () => {
    expect(
      student('Sr #', 'Name of Student', "Father's Name", 'Contact No.', 'E-mail ID', 'D.O.B'),
    ).toEqual({
      name: 1,
      'guardian.name': 2,
      'guardian.phone': 3,
      'guardian.email': 4,
      'profile.dateOfBirth': 5,
    });
    expect(student('STUDENT', 'S/O', 'MOBILE', 'GR No', 'Sex', 'Home Address')).toEqual({
      name: 0,
      'guardian.name': 1,
      'guardian.phone': 2,
      'profile.admissionNo': 3,
      'profile.gender': 4,
      'profile.address': 5,
    });
  });
  it('prefers the guardian’s own column, and is not fooled by look-alikes', () => {
    // The father's phone and email win over the plain ones; "Email Address" is not an address.
    expect(student('Name', 'Phone', 'Father Phone', 'Email Address', 'Parent E-mail')).toEqual({
      name: 0,
      'guardian.phone': 2,
      'guardian.email': 4,
    });
    // Admission date and father's CNIC are none of the fields; the class name says where they go.
    expect(student('Class Name', 'Admission Date', 'Father CNIC', 'Mother Name', 'Pupil')).toEqual({
      'place.className': 0,
      'guardian.name': 3,
      name: 4,
    });
    // A row of values is not a header, whatever words it holds.
    expect(student('Wali Khan', 'wali@gmail.com', '03001234567')).toEqual({});
  });
  it('knows staff lists too', () => {
    expect(
      Object.fromEntries(
        matchColumns(
          [
            'Emp. Code',
            'Teacher Name',
            'Father Name',
            'Post',
            'Dept',
            'Date of Joining',
            'Basic Pay',
            'Cell',
            'Email',
          ],
          'staff',
        ),
      ),
    ).toEqual({
      'details.employeeId': 0,
      name: 1,
      'details.designation': 3,
      'details.department': 4,
      'details.joinedOn': 5,
      'details.salaryMinor': 6,
      'details.phone': 7,
      email: 8,
    });
  });
});

describe('reading a PDF list', () => {
  const X = { sr: 30, name: 55, father: 160, phone: 265, email: 345, cls: 465, dob: 505, sex: 565 };
  const head = (y: number) =>
    line(
      y,
      [
        [X.sr, 'Sr#'],
        [X.name, 'Name of Student'],
        [X.father, "Father's Name"],
        [X.phone, 'Contact No.'],
        [X.email, 'E-mail ID'],
        [X.cls, 'Class'],
        [X.dob, 'D.O.B'],
        [X.sex, 'Gender'],
      ],
      true,
    );

  it('finds the table under a title, on every page, whatever the columns are called', async () => {
    const pdf = pdfOf([
      [
        { x: 200, y: 800, text: 'Al-Noor Public School', size: 16, bold: true },
        { x: 220, y: 780, text: 'Student List 2026', size: 11 },
        ...head(750),
        ...line(735, [
          [X.sr, '1'],
          [X.name, 'Amna Khan'],
          [X.father, 'Imran Khan'],
          [X.phone, '0300-1234567'],
          [X.email, 'imran@example.com'],
          [X.cls, '5-A'],
          [X.dob, '12/03/2015'],
          [X.sex, 'F'],
        ]),
        // No class and no date of birth: the gender must still land under Gender.
        ...line(720, [
          [X.sr, '2'],
          [X.name, 'Bilal Ahmed'],
          [X.father, 'Ahmed Raza'],
          [X.phone, '3211234567'],
          [X.email, 'ahmed.raza@example.com'],
          [X.sex, 'Male'],
        ]),
        // A long name and email wrapped onto a second line inside their cells.
        ...line(705, [
          [X.sr, '3'],
          [X.name, 'Muhammad Abdullah'],
          [X.father, 'Tariq Mehmood'],
          [X.phone, '+92 333 1234567'],
          [X.email, 'tariq.mehmood@exam'],
          [X.cls, '6-B'],
          [X.dob, '5-Jan-14'],
          [X.sex, 'M'],
        ]),
        ...line(695, [
          [X.name, 'Khan Niazi'],
          [X.email, 'ple.com'],
        ]),
        { x: 280, y: 40, text: 'Page 1 of 2', size: 8 },
      ],
      [
        ...head(800),
        ...line(785, [
          [X.sr, '4'],
          [X.name, 'Sara Ali'],
          [X.father, 'Ali Hassan'],
          [X.phone, '0345 1234567'],
          [X.email, 'ali.hassan@example.com'],
          [X.cls, '6-B'],
          [X.dob, '2014-09-30'],
          [X.sex, 'Female'],
        ]),
        { x: 280, y: 40, text: 'Page 2 of 2', size: 8 },
      ],
    ]);
    const r = await readImportFile(pdf, 'students');
    expect(r.rows).toEqual([
      {
        name: 'Amna Khan',
        guardian: { name: 'Imran Khan', email: 'imran@example.com', phone: '03001234567' },
        place: { className: '5-A' },
        profile: { dateOfBirth: '2015-03-12', gender: 'female' },
      },
      {
        name: 'Bilal Ahmed',
        guardian: { name: 'Ahmed Raza', email: 'ahmed.raza@example.com', phone: '03211234567' },
        profile: { gender: 'male' },
      },
      {
        name: 'Muhammad Abdullah Khan Niazi',
        guardian: {
          name: 'Tariq Mehmood',
          email: 'tariq.mehmood@example.com',
          phone: '+923331234567',
        },
        place: { className: '6-B' },
        profile: { dateOfBirth: '2014-01-05', gender: 'male' },
      },
      {
        name: 'Sara Ali',
        guardian: { name: 'Ali Hassan', email: 'ali.hassan@example.com', phone: '03451234567' },
        place: { className: '6-B' },
        profile: { dateOfBirth: '2014-09-30', gender: 'female' },
      },
    ]);
    expect(r.columns.find((c) => c.key === 'guardian.phone')).toEqual({
      key: 'guardian.phone',
      field: 'Guardian phone',
      header: 'Contact No.',
    });
    expect(r.missing).toEqual([]);
    expect(r.ignored).toEqual(['Sr#']);
  });

  it('reads a header printed on two lines, with no guardian email column', async () => {
    const pdf = pdfOf([
      [
        ...line(
          800,
          [
            [40, 'Student'],
            [150, "Father's"],
            [260, 'Mobile'],
          ],
          true,
        ),
        ...line(
          789,
          [
            [40, 'Name'],
            [150, 'Name'],
            [260, 'Number'],
          ],
          true,
        ),
        ...line(770, [
          [40, 'Amna Khan'],
          [150, 'Imran Khan'],
          [260, '0300 1234567'],
        ]),
      ],
    ]);
    const r = await readImportFile(pdf, 'students');
    expect(r.rows).toEqual([
      { name: 'Amna Khan', guardian: { name: 'Imran Khan', phone: '03001234567' } },
    ]);
    expect(r.missing).toEqual([]);
  });

  it('reads forms with one person per block ("Name: ...")', async () => {
    const form = (y: number, name: string, mail: string): PdfText[] => [
      { x: 50, y, text: 'ADMISSION FORM', size: 12, bold: true },
      { x: 50, y: y - 20, text: `Student Name: ${name}` },
      { x: 300, y: y - 20, text: 'Class: 5' },
      { x: 50, y: y - 35, text: 'Father Name:' },
      { x: 140, y: y - 35, text: 'Imran Khan' },
      { x: 50, y: y - 50, text: `Father Email: ${mail}` },
      { x: 300, y: y - 50, text: 'Father Mobile: 0300 1234567' },
    ];
    const r = await readImportFile(
      pdfOf([
        form(800, 'Amna Khan', 'imran@example.com'),
        form(800, 'Sara Ali', 'ali@example.com'),
      ]),
      'students',
    );
    expect(r.rows).toEqual([
      {
        name: 'Amna Khan',
        guardian: { name: 'Imran Khan', email: 'imran@example.com', phone: '03001234567' },
        place: { className: '5' },
      },
      {
        name: 'Sara Ali',
        guardian: { name: 'Imran Khan', email: 'ali@example.com', phone: '03001234567' },
        place: { className: '5' },
      },
    ]);
  });

  it('reads a staff list, with salary and joining date', async () => {
    const pdf = pdfOf([
      [
        ...line(
          800,
          [
            [30, 'Emp. Code'],
            [90, 'Teacher Name'],
            [200, 'Designation'],
            [290, 'Email'],
            [430, 'Basic Pay'],
            [500, 'Date of Joining'],
          ],
          true,
        ),
        ...line(785, [
          [30, 'T-014'],
          [90, 'Ayesha Siddiqui'],
          [200, 'Principal'],
          [290, 'Ayesha.S@Example.com'],
          [430, 'Rs. 85,000/-'],
          [500, '01.08.2019'],
        ]),
        ...line(770, [
          [90, 'Usman Tariq'],
          [290, 'usman@example.com'],
          [445, '45000'], // right-aligned under its heading, and no code or designation
        ]),
      ],
    ]);
    const r = await readImportFile(pdf, 'staff');
    expect(r.rows).toEqual([
      {
        name: 'Ayesha Siddiqui',
        email: 'ayesha.s@example.com',
        details: {
          employeeId: 'T-014',
          designation: 'Principal',
          salaryMinor: 8_500_000,
          joinedOn: '2019-08-01',
        },
      },
      { name: 'Usman Tariq', email: 'usman@example.com', details: { salaryMinor: 4_500_000 } },
    ]);
  });

  it('gives no rows for a file with no list in it', async () => {
    const r = await readImportFile(
      pdfOf([[{ x: 50, y: 800, text: 'Fee schedule for 2026' }]]),
      'students',
    );
    expect(r).toEqual({ rows: [], columns: [], missing: [], ignored: [] });
    await expect(readImportFile(csv('%PDF-1.4 not really'), 'students')).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
  });
});

describe('reading a CSV list', () => {
  it('accepts any column order and naming, a title line and semicolons', async () => {
    const r = await readImportFile(
      csv(
        'Al-Noor Public School;;;;\nMOBILE;Father Name;Student Name;Login;Guardian E-mail\n3001234567;Imran Khan;Amna Khan;Amna.Khan;IMRAN@example.com\n;;;;\n',
      ),
      'students',
    );
    expect(r.rows).toEqual([
      {
        name: 'Amna Khan',
        username: 'amna.khan',
        guardian: { name: 'Imran Khan', email: 'imran@example.com', phone: '03001234567' },
      },
    ]);
  });
  it('still reads the template', async () => {
    const r = await readImportFile(
      csv(
        'name,username,guardian_name,guardian_email,guardian_phone\nAmna Khan,amna.khan,Imran Khan,imran@example.com,0300 1234567\n',
      ),
      'students',
    );
    expect(r.rows).toEqual([
      {
        name: 'Amna Khan',
        username: 'amna.khan',
        guardian: { name: 'Imran Khan', email: 'imran@example.com', phone: '03001234567' },
      },
    ]);
    expect(r.missing).toEqual([]);
  });
});

describe('parseCsv', () => {
  it('reads plain rows and ignores blank lines', () => {
    expect(parseCsv('a,b,c\n1,2,3\n\n4,5,6\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
      ['4', '5', '6'],
    ]);
  });
  it('handles quotes: commas, line breaks and doubled quotes inside a field', () => {
    expect(parseCsv('name,note\n"Khan, Amna","She said ""hi""\nthen left"\n')).toEqual([
      ['name', 'note'],
      ['Khan, Amna', 'She said "hi"\nthen left'],
    ]);
  });
  it('accepts Windows line endings, a byte-order mark and a missing final newline', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });
  it('keeps empty fields, including at the end of a row', () => {
    expect(parseCsv('a,,c\n,,\nx,y,')).toEqual([
      ['a', '', 'c'],
      ['x', 'y', ''],
    ]);
  });
  it('keeps Urdu and other Unicode text intact', () => {
    expect(parseCsv('name\nعائشہ خان')).toEqual([['name'], ['عائشہ خان']]);
  });
  it('returns nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n')).toEqual([]);
  });
});

describe('the 4-column student file (name, class, section, campus)', () => {
  it('reads it with a header row, in any case', async () => {
    const r = await readImportFile(
      csv('STUDENT NAME,class,Section,CAMPUS\nAmna Khan,Grade 5,A,Main Campus\n'),
      'students',
    );
    expect(r.rows).toEqual([
      { name: 'Amna Khan', place: { className: 'Grade 5', section: 'A', campus: 'Main Campus' } },
    ]);
    expect(r.missing).toEqual([]);
  });

  it('reads it with no header row, as Excel saves it (BOM, CRLF, blank section)', async () => {
    const r = await readImportFile(
      csv('﻿Amna Khan,Grade 5,Primary,Main Campus\r\nBilal Ahmed,grade 6,,city campus\r\n'),
      'students',
    );
    expect(r.rows).toEqual([
      {
        name: 'Amna Khan',
        place: { className: 'Grade 5', section: 'Primary', campus: 'Main Campus' },
      },
      { name: 'Bilal Ahmed', place: { className: 'grade 6', campus: 'city campus' } },
    ]);
    expect(r.columns.map((c) => c.field)).toEqual(['Campus', 'Section', 'Class', 'Student name']);
  });

  it('no longer needs guardian columns', async () => {
    const r = await readImportFile(csv('Name,Class\nAmna Khan,5-A\n'), 'students');
    expect(r.missing).toEqual([]);
    expect(r.rows).toEqual([{ name: 'Amna Khan', place: { className: '5-A' } }]);
  });
});
