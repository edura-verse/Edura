import type { Lang } from './text.js';

// Every sentence the assistant says, in the three supported languages. {0}, {1}... are filled in.
// Names, course titles and numbers come from the database and are never translated.
const T = {
  hello: {
    en: 'Hello! I am Rahbar, your Edura guide. You can ask me things like:',
    ru: 'Salam! Main Rahbar hun, aap ka Edura guide. Aap mujh se is tarah ke sawal pooch sakte hain:',
    ur: 'سلام! میں رہبر ہوں، آپ کا Edura رہنما۔ آپ مجھ سے اس طرح کے سوال پوچھ سکتے ہیں:',
  },
  aboutTitle: {
    en: 'I am Rahbar, the guide built into Edura.',
    ru: 'Main Rahbar hun, Edura ke andar bana guide.',
    ur: 'میں رہبر ہوں، Edura کے اندر بنا رہنما۔',
  },
  aboutWhat: {
    en: 'I explain how to do things in Edura and answer questions about your organization from its own records.',
    ru: 'Main batata hun ke Edura mein kaam kaise karna hai, aur aap ki organization ke sawalon ke jawab usi ke record se deta hun.',
    ur: 'میں بتاتا ہوں کہ Edura میں کام کیسے کرنا ہے، اور آپ کی تنظیم کے سوالوں کے جواب اسی کے ریکارڈ سے دیتا ہوں۔',
  },
  aboutScope: {
    en: 'I only show what your role is allowed to see. English, Roman Urdu and Urdu all work.',
    ru: 'Main sirf wohi dikhata hun jo aap ka role dekh sakta hai. English, Roman Urdu aur Urdu sab chalti hain.',
    ur: 'میں صرف وہی دکھاتا ہوں جو آپ کا رول دیکھ سکتا ہے۔ انگریزی، رومن اردو اور اردو سب چلتی ہیں۔',
  },
  capsTitle: {
    en: 'What I can help with',
    ru: 'Main kin cheezon mein madad kar sakta hun',
    ur: 'میں کن چیزوں میں مدد کر سکتا ہوں',
  },
  capsGuide: {
    en: 'How to do things in Edura, for example "how do I add a student?"',
    ru: 'Edura mein kaam kaise karna hai, maslan "naya student kaise add karte hain?"',
    ur: 'Edura میں کام کیسے کرنا ہے، مثلاً "نیا طالب علم کیسے شامل کریں؟"',
  },
  capsData: {
    en: 'Questions about your data, for example:',
    ru: 'Aap ke data ke bare mein sawal, maslan:',
    ur: 'آپ کے ڈیٹا کے بارے میں سوال، مثلاً:',
  },
  denied: {
    en: 'That is not available for your role.',
    ru: 'Ye aap ke role ke liye dastiyab nahi.',
    ur: 'یہ آپ کے رول کے لیے دستیاب نہیں۔',
  },
  deniedHelp: {
    en: 'If you need it, ask your administrator, or try another question.',
    ru: 'Agar zaroorat ho to apne administrator se poochein, ya koi aur sawal poochein.',
    ur: 'ضرورت ہو تو اپنے ایڈمنسٹریٹر سے پوچھیں، یا کوئی اور سوال پوچھیں۔',
  },
  unsure: {
    en: 'I am not sure I understood that.',
    ru: 'Mujhe yaqeen nahi ke main samjha.',
    ur: 'مجھے یقین نہیں کہ میں سمجھ سکا۔',
  },
  unsureHelp: {
    en: 'Try asking, for example:',
    ru: 'Is tarah poochh kar dekhein:',
    ur: 'اس طرح پوچھ کر دیکھیں:',
  },
  guide: { en: 'How to: {0}', ru: 'Tareeqa: {0}', ur: 'طریقہ: {0}' },
  open: { en: 'Open this screen', ru: 'Ye screen kholein', ur: 'یہ اسکرین کھولیں' },
  nothing: {
    en: 'There is nothing to show yet.',
    ru: 'Abhi dikhane ke liye kuch nahi.',
    ur: 'ابھی دکھانے کے لیے کچھ نہیں۔',
  },
  more: { en: '...and {0} more', ru: '...aur {0} mazeed', ur: '...اور {0} مزید' },
  attTitle: { en: 'Attendance', ru: 'Hazri', ur: 'حاضری' },
  attLine: {
    en: '{0}: {1}% attended ({2} present, {3} absent, {4} late, {5} leave, {6} days)',
    ru: '{0}: {1}% hazri ({2} present, {3} absent, {4} late, {5} leave, {6} din)',
    ur: '{0}: {1}% حاضری ({2} حاضر، {3} غیر حاضر، {4} تاخیر، {5} چھٹی، {6} دن)',
  },
  attNone: {
    en: '{0}: no attendance marked yet',
    ru: '{0}: abhi hazri nahi lagi',
    ur: '{0}: ابھی حاضری نہیں لگی',
  },
  resTitle: { en: 'Published marks', ru: 'Published marks', ur: 'شائع شدہ نمبر' },
  resLine: {
    en: '{0}: {1}/{2} ({3}%) in {4}',
    ru: '{0}: {1}/{2} ({3}%), {4}',
    ur: '{0}: {1}/{2} ({3}%)، {4}',
  },
  feesTitle: { en: 'Fees', ru: 'Fees', ur: 'فیس' },
  feeLine: {
    en: '{0}: PKR {1} still due of PKR {2}, due {3} ({4})',
    ru: '{0}: PKR {1} baqi (kul PKR {2}), akhri tareekh {3} ({4})',
    ur: '{0}: PKR {1} باقی (کل PKR {2})، آخری تاریخ {3} ({4})',
  },
  feeTotal: {
    en: 'Total still due: PKR {0}',
    ru: 'Kul baqaya: PKR {0}',
    ur: 'کل باقی رقم: PKR {0}',
  },
  coursesTitle: { en: 'Courses', ru: 'Courses', ur: 'کورسز' },
  courseTeacher: { en: '{0} (teacher: {1})', ru: '{0} (teacher: {1})', ur: '{0} (استاد: {1})' },
  courseCount: { en: '{0}: {1} students', ru: '{0}: {1} students', ur: '{0}: {1} طلبہ' },
  ttTitle: { en: 'Timetable', ru: 'Timetable', ur: 'ٹائم ٹیبل' },
  annTitle: {
    en: 'Latest announcements',
    ru: 'Taza announcements',
    ur: 'تازہ ترین اعلانات',
  },
  classAttTitle: {
    en: 'Attendance by course',
    ru: 'Course ke hisab se hazri',
    ur: 'کورس کے لحاظ سے حاضری',
  },
  classAttLine: {
    en: '{0}: {1}, {2}% ({3} present, {4} absent of {5} days)',
    ru: '{0}: {1}, {2}% ({3} present, {4} absent, {5} din mein se)',
    ur: '{0}: {1}، {2}% ({5} دنوں میں {3} حاضر، {4} غیر حاضر)',
  },
  marksTitle: { en: 'Assessments', ru: 'Assessments', ur: 'اسیسمنٹس' },
  markLine: {
    en: '{0}, {1}: {2} of {3} marked{4}',
    ru: '{0}, {1}: {3} mein se {2} ke marks lage{4}',
    ur: '{0}، {1}: {3} میں سے {2} کے نمبر لگے{4}',
  },
  published: { en: ', published', ru: ', published', ur: '، شائع شدہ' },
  studentMark: {
    en: '{0} in {1}: {2}/{3}',
    ru: '{0}, {1}: {2}/{3}',
    ur: '{0}، {1}: {2}/{3}',
  },
  dueTitle: { en: 'Fees still due', ru: 'Baqaya fees', ur: 'باقی فیس' },
  dueLine: {
    en: '{0}: PKR {1} ({2}, {3})',
    ru: '{0}: PKR {1} ({2}, {3})',
    ur: '{0}: PKR {1} ({2}، {3})',
  },
  studentsTitle: { en: '{0} students', ru: '{0} students', ur: '{0} طلبہ' },
  staffTitle: { en: '{0} staff members', ru: '{0} staff members', ur: '{0} اسٹاف ممبر' },
  pending: { en: 'not active yet', ru: 'abhi active nahi', ur: 'ابھی فعال نہیں' },
  orgTitle: {
    en: 'Your organization at a glance',
    ru: 'Aap ke idare ka khulasa',
    ur: 'آپ کے ادارے کا خلاصہ',
  },
  orgStudents: {
    en: '{0} students ({1} active, {2} waiting for approval)',
    ru: '{0} students ({1} active, {2} manzoori ke muntazir)',
    ur: '{0} طلبہ ({1} فعال، {2} منظوری کے منتظر)',
  },
  orgCourses: { en: '{0} courses', ru: '{0} courses', ur: '{0} کورسز' },
} satisfies Record<string, Record<Lang, string>>;

type Key = keyof typeof T;

const STATUS: Record<string, Record<Lang, string>> = {
  paid: { en: 'paid', ru: 'ada shuda', ur: 'ادا شدہ' },
  overdue: { en: 'overdue', ru: 'muddat guzar gayi', ur: 'مدت گزر گئی' },
  partial: { en: 'part paid', ru: 'aadhi ada', ur: 'جزوی ادا' },
  unpaid: { en: 'unpaid', ru: 'ada nahi hui', ur: 'ادا نہیں ہوئی' },
};
export const statusWord = (s: string, lang: Lang) => STATUS[s]?.[lang] ?? s;

export const DAYS: Record<Lang, string[]> = {
  en: ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ru: ['', 'Peer', 'Mangal', 'Budh', 'Jumeraat', 'Juma', 'Hafta', 'Itwar'],
  ur: ['', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ', 'اتوار'],
};

/** Translator bound to one language: tr('attLine', a, b, c). */
export const translator =
  (lang: Lang) =>
  (key: Key, ...args: (string | number)[]): string =>
    args.reduce<string>((s, a, i) => s.replaceAll(`{${i}}`, String(a)), T[key][lang]);

export const pkr = (minor: number) =>
  (minor / 100).toLocaleString('en-PK', { maximumFractionDigits: 2 });
