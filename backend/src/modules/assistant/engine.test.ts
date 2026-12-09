import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS, TEACHER_PERMISSIONS } from '../../platform/authz/permissions.js';
import { GUIDES } from './content/guides.js';
import { MANUAL } from './content/manual.js';
import { type Ctx, suggest, understand } from './engine.js';
import { detectLang, normalize } from './text.js';

const admin: Ctx = { family: false, admin: true, perms: new Set(PERMISSIONS) };
const teacher: Ctx = { family: false, perms: new Set(TEACHER_PERMISSIONS) };
const student: Ctx = { family: true, student: true, perms: new Set() };
const guardian: Ctx = { family: true, guardian: true, perms: new Set() };

describe('normalize / detectLang', () => {
  it('lowercases, trims punctuation and collapses spaces', () => {
    expect(normalize('  Mera   FEES?! ')).toBe('mera fees');
  });
  it('unifies Arabic and Urdu letter forms and digits, drops diacritics', () => {
    expect(normalize('ك ي ۃ')).toBe(normalize('ک ی ہ'));
    expect(normalize('كلاس ٣ ۳')).toBe('کلاس 3 3');
    expect(normalize('حَاضِری')).toBe('حاضری');
  });
  it('detects the answer language', () => {
    expect(detectLang('show my attendance')).toBe('en');
    expect(detectLang('meri attendance dikhao')).toBe('ru');
    expect(detectLang('میری حاضری دکھاؤ')).toBe('ur');
  });
});

// Held-out phrases: none of these appear in the training phrases.
const CASES: [string, Ctx, string][] = [
  // English
  ['how many students do we have', admin, 'students_overview'],
  ['show me the list of teachers', admin, 'staff_overview'],
  ['which fees are overdue', admin, 'fees_due'],
  ['who has not paid their fee', admin, 'fees_due'],
  ['list all courses', admin, 'list_courses'],
  ['what is the attendance of the maths class', teacher, 'class_attendance'],
  ['marks of my students in the last quiz', teacher, 'class_marks'],
  ['show my attendance', student, 'my_attendance'],
  ['what are my marks', student, 'my_results'],
  ['how much fee do I owe', student, 'my_fees'],
  ['which subjects am I enrolled in', student, 'my_courses'],
  ['show my timetable', student, 'my_timetable'],
  ['any new announcements', student, 'announcements'],
  ['hello', student, 'greeting'],
  ['what can you do', teacher, 'capabilities'],
  // Roman Urdu
  ['meri attendance dikhao', student, 'my_attendance'],
  ['mere marks kitne hain', student, 'my_results'],
  ['meri fees kitni baqi hai', student, 'my_fees'],
  ['mere courses kaun se hain', student, 'my_courses'],
  ['meri timetable batao', student, 'my_timetable'],
  ['koi nayi announcement hai', student, 'announcements'],
  ['kitne students hain', admin, 'students_overview'],
  ['kis ki fees baqi hai', admin, 'fees_due'],
  ['class ki hazri batao', teacher, 'class_attendance'],
  ['assalam o alaikum', student, 'greeting'],
  ['aap kya kar sakte ho', student, 'capabilities'],
  // Urdu script
  ['میری حاضری دکھاؤ', student, 'my_attendance'],
  ['میرے نمبر کتنے ہیں', student, 'my_results'],
  ['میری فیس کتنی باقی ہے', student, 'my_fees'],
  ['میرا ٹائم ٹیبل بتائیں', student, 'my_timetable'],
  ['کوئی نیا اعلان ہے', student, 'announcements'],
  ['کتنے طلبہ ہیں', admin, 'students_overview'],
  ['کن کی فیس باقی ہے', admin, 'fees_due'],
  ['السلام علیکم', student, 'greeting'],
  ['آپ کیا کر سکتے ہیں', student, 'capabilities'],
];

describe('intent understanding (held-out phrases)', () => {
  it.each(CASES)('%s -> %s', (text, ctx, intent) => {
    const r = understand(text, ctx);
    expect(r.kind === 'intent' ? r.intent : r.kind).toBe(intent);
  });
});

// Real phrasing from the owner's first test session (2026-11-06) plus similar free-form questions.
// Each is "what a person types", not a training phrase; none of these appear in content/.
const REALISTIC: [string, Ctx, string][] = [
  ['how to create new student?', admin, 'guide:add_student'],
  ['how can I register a pupil', admin, 'guide:add_student'],
  ['how to give fee to student', admin, 'guide:create_voucher'],
  ['where do I add teachers', admin, 'guide:add_teacher'],
  ['how do i send message to parents', admin, 'guide:send_announcement'],
  ['how do I make a new course', admin, 'guide:create_course'],
  ['naya teacher kaise banayen', admin, 'guide:add_teacher'],
  ['how do I upload marks', teacher, 'guide:publish_marks'],
  ['how do I see my report card', student, 'guide:view_results'],
  ['how much people in organization?', admin, 'org_overview'],
  ['organization summary', admin, 'org_overview'],
  // The suggestion chips for org_overview (intents.ts EXAMPLES) must route to it.
  ['Give me a summary of the organization', admin, 'org_overview'],
  ['Organization ka khulasa dikhao', admin, 'org_overview'],
  ['ادارے کا خلاصہ دکھائیں', admin, 'org_overview'],
  ['give me school stats', admin, 'org_overview'],
  ['how many members', admin, 'org_overview'],
  ['kitne log hain', admin, 'org_overview'],
  ['اسکول میں کتنے لوگ ہیں', admin, 'org_overview'],
  ['how many students we have', admin, 'students_overview'],
  ['school mein kitne bache hain', admin, 'students_overview'],
  ['student strength of school', admin, 'students_overview'],
  ['how many pupils are enrolled', admin, 'students_overview'],
  ['how many teachers are there', admin, 'staff_overview'],
  ['faculty list', admin, 'staff_overview'],
  ['کتنے اساتذہ ہیں', admin, 'staff_overview'],
  ['who has not paid fees', admin, 'fees_due'],
  ['show me fee defaulters', admin, 'fees_due'],
  ['which students were absent', admin, 'class_attendance'],
  ['results of students', admin, 'class_marks'],
  ['list of all classes', admin, 'list_courses'],
  ['which of my students were absent today', teacher, 'class_attendance'],
  ['how many students are in my class', teacher, 'list_courses'],
  ['what is my attendance percentage', student, 'my_attendance'],
  ['did i pass my exam', student, 'my_results'],
  ['do i have any fee due', student, 'my_fees'],
  ['who is my maths teacher', student, 'my_courses'],
  ['what classes do i have on monday', student, 'my_timetable'],
  // Second batch: written after tuning on the first; scored 28/30 before "password"/"two factor" were added.
  ['how do i enroll a new kid', admin, 'guide:add_student'],
  ['steps to add a staff member', admin, 'guide:add_teacher'],
  ['how can i collect fee from parent', admin, 'manual'],
  ['how to make an announcement', admin, 'guide:send_announcement'],
  ['how do i set permissions for accountant', admin, 'guide:roles_permissions'],
  ['how can i put a student in maths course', admin, 'guide:enroll_students'],
  ['teacher ka password kaise reset karein', admin, 'guide:reset_password'],
  ['fees voucher kaise banate hain', admin, 'guide:create_voucher'],
  ['حاضری کیسے لگائیں', teacher, 'guide:mark_attendance'],
  ['how do i give homework to class 5', teacher, 'guide:homework'],
  ['how do i create a quiz', teacher, 'guide:create_assessment'],
  ['how can i turn on two factor', student, 'guide:mfa_setup'],
  ['number of kids in school', admin, 'students_overview'],
  ['give me teacher list', admin, 'staff_overview'],
  ['pending dues', admin, 'fees_due'],
  ['which kids havent paid', admin, 'fees_due'],
  ['school ka summary dikhao', admin, 'org_overview'],
  ['absent kids today', teacher, 'class_attendance'],
  ['quiz marks of my class', teacher, 'class_marks'],
  ['courses i am teaching', teacher, 'list_courses'],
  ['meri fees ada hui ya nahi', student, 'my_fees'],
  ['how am i doing in exams', student, 'my_results'],
  ['kal kaun sa period hai', student, 'my_timetable'],
  ['what subjects do i study', student, 'my_courses'],
  ['how many days did i miss', student, 'my_attendance'],
  ['any notice from school', student, 'announcements'],
  ['میرے مضامین کون سے ہیں', student, 'my_courses'],
  ['میری فیس باقی ہے کیا', student, 'my_fees'],
  ['good evening', student, 'greeting'],
  ['who won the match yesterday', student, 'unsure'],
];

describe('realistic phrasing', () => {
  it.each(REALISTIC)('%s -> %s', (text, ctx, want) => {
    const r = understand(text, ctx);
    const got = r.kind === 'intent' ? r.intent : r.kind === 'guide' ? `guide:${r.guideId}` : r.kind;
    expect(got).toBe(want);
  });
});

describe('suggestions', () => {
  it('are real questions that this role can ask and that the assistant answers', () => {
    for (const ctx of [admin, teacher, student])
      for (const lang of ['en', 'ru', 'ur'] as const) {
        const s = suggest(ctx, lang);
        expect(s.length).toBeGreaterThan(1);
        for (const q of s) expect(understand(q, ctx).kind, `${lang}: ${q}`).toBe('intent');
      }
  });
  it('lead with the questions that matter to the role', () => {
    expect(suggest(admin, 'en')[0]).toMatch(/summary/i);
    expect(suggest(student, 'en')[0]).toMatch(/my attendance/i);
  });
});

describe('guides', () => {
  const guide = (text: string, ctx: Ctx) => {
    const r = understand(text, ctx);
    return r.kind === 'guide' ? r.guideId : r.kind;
  };
  it('finds the right guide in each language', () => {
    expect(guide('how do I add a student', admin)).toBe('add_student');
    expect(guide('naya student kaise add karte hain', admin)).toBe('add_student');
    expect(guide('نیا طالب علم کیسے شامل کریں', admin)).toBe('add_student');
    expect(guide('how do I mark attendance', teacher)).toBe('mark_attendance');
    expect(guide('how can I see my fees', student)).toBe('view_fees');
    expect(guide('how can I change my password', student)).toBe('change_password');
  });
  it('does not teach a role an action it cannot do', () => {
    expect(guide('how do I add a student', teacher)).toBe('denied');
    expect(guide('how do I add a student', student)).toBe('denied');
  });
  it('every guide link points at a real page', () => {
    for (const g of GUIDES) {
      const page = join(process.cwd(), '..', 'frontend', 'web', 'app', '(app)', g.href, 'page.tsx');
      expect(existsSync(page), `${g.id} -> ${g.href}`).toBe(true);
    }
  });
});

describe('role gate', () => {
  it('refuses admin-only questions from a student without answering them', () => {
    expect(understand('how many students do we have', student).kind).toBe('denied');
    expect(understand('which fees are overdue', teacher).kind).toBe('denied');
    expect(understand('list all teachers', student).kind).toBe('denied');
  });
});

describe('unknown input', () => {
  it('is unsure, with suggestions, rather than guessing', () => {
    const r = understand('purple monkey dishwasher', student);
    expect(r.kind).toBe('unsure');
    if (r.kind === 'unsure') expect(r.suggestions.length).toBeGreaterThan(0);
    expect(understand('', admin).kind).toBe('unsure');
  });
});

describe('user guide knowledge (manual)', () => {
  const manual = (text: string, ctx: Ctx) => {
    const r = understand(text, ctx);
    return r.kind === 'manual' ? (MANUAL.find((m) => m.id === r.manualId)?.title ?? '?') : r.kind;
  };
  it('answers from the guide for each portal', () => {
    expect(manual('how do I add a campus', admin)).toBe('Add a campus');
    expect(manual('how do i see audit log', admin)).toBe('Audit log');
    expect(manual('how do I import students from excel', admin)).toMatch(/Import many students/);
    expect(manual('how do I build course content with chapters', teacher)).toMatch(
      /lesson|content/i,
    );
    expect(manual('what question types are there', teacher)).toBe('Quiz question types');
    expect(manual('how do I submit homework', student)).toBe('Submit homework');
    expect(manual('what is a streak', student)).toBe('Streak');
    expect(manual("how do I message my child's teacher", guardian)).toMatch(/Message your child/);
    expect(manual('what is a voucher', guardian)).toBe('Voucher');
  });
  it('the owner (every permission) is answered from every portal', () => {
    expect(manual('how do I take a quiz', admin)).toBe('Take a quiz');
    expect(manual("how do I message my child's teacher", admin)).toMatch(/Message your child/);
  });
  it("never answers a role from another role's part of the guide", () => {
    expect(manual('how do I record fee payment', teacher)).toBe('denied');
    expect(manual('how do I add a teacher', student)).toBe('denied');
    expect(manual('how do I generate vouchers', guardian)).toBe('denied');
    expect(manual('how do I add a campus', teacher)).toBe('denied');
  });
  it('every gated entry names a real permission', () => {
    for (const m of MANUAL) if (m.perm) expect(PERMISSIONS, m.id).toContain(m.perm);
  });
  it('explains a topic a data intent would refuse, but never guesses after a refusal', () => {
    expect(manual('Timetables', admin)).toBe('Timetables');
    expect(manual('list all teachers', student)).toBe('denied');
  });
  it('is unsure about things the guide does not cover', () => {
    expect(manual('what is the capital of france', admin)).toBe('unsure');
  });
});
