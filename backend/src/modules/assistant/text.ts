export type Lang = 'en' | 'ru' | 'ur';

const URDU_FORMS: Record<string, string> = {
  ك: 'ک', // Arabic kaf -> Urdu kaf
  ي: 'ی', // Arabic yeh -> Urdu yeh
  ى: 'ی', // alef maksura -> Urdu yeh
  ۃ: 'ہ', // teh marbuta goal -> heh goal
  ۂ: 'ہ',
  ە: 'ہ',
  آ: 'ا', // alef madda / hamza forms -> alef
  أ: 'ا',
  إ: 'ا',
};

/** Same text, one spelling: lowercase, Urdu letter forms and digits unified, diacritics and punctuation removed. */
export function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ً-ٰٟـۖ-ۭ]/g, '')
    .replace(/[كيىۃۂەآأإ]/g, (c) => URDU_FORMS[c] ?? c)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Words that mark Roman Urdu (Urdu written in Latin letters) rather than English.
const ROMAN_URDU = new Set(
  `mera meri mere meray hain hai ka ki ke kya kaise kese kaisay kitna kitni kitne dikhao dikhain batao
  bataiye batain kaun kon kis baqi baqaya nayi naya hazri kar karte karna sakte sakta aap hum koi kab
  kahan mein se ko tamam hazir salam assalam jama nahi shukriya madad chahiye parhata parh tadad`.split(
    /\s+/,
  ),
);

export function detectLang(s: string): Lang {
  if (/[؀-ۿ]/.test(s)) return 'ur';
  return normalize(s)
    .split(' ')
    .some((w) => ROMAN_URDU.has(w))
    ? 'ru'
    : 'en';
}

// Filler words carry no intent; left in, they make unrelated sentences look similar.
const STOP = new Set(
  `a an the is are was were am be do does did we you i me of in on at for to and or it its this that
  have has had what hai hain ka ki ke ko se mein aur ho hun hoon tha thi the kya
  ہے ہیں کا کی کے کو سے میں اور ہو تھا تھی تھے کیا`.split(/\s+/),
);

/**
 * Concepts: words (any language, any spelling we know) that mean the same thing in Edura. Each
 * becomes one shared token, so "pupil", "bache" and "طلبہ" all say "student", and the feature
 * word outweighs the shape of the sentence ("how many TEACHERS are there" vs "...STUDENTS...").
 * Add synonyms here when people use a word the assistant does not know.
 */
const CONCEPTS: Record<string, string> = {
  student: `student students pupil pupils learner learners kid kids child children bacha bache bachay
    bachon bachey talib taliba tulaba طالب طالبہ طلبہ بچہ بچے بچوں شاگرد طالب_علم`,
  staff: `teacher teachers staff faculty employee employees instructor instructors ustad ustaad ustani
    asatza asatiza استاد استانی اساتذہ ٹیچر ٹیچرز عملہ عملے ملازم ملازمین اسٹاف سٹاف`,
  people: `people person persons member members user users everyone log afrad لوگ افراد ممبر ممبرز`,
  org: `organization organisation organizations institution institute stats statistics summary overview
    idara ادارہ ادارے خلاصہ`,
  fee: `fee fees voucher vouchers dues payment payments paid unpaid defaulter defaulters pay fis
    فیس واؤچر ادائیگی بقایا`,
  attendance: `attendance absent present absence absentees attended hazri haziri hazir ghair
    حاضری حاضر غیر_حاضر`,
  result: `result results marks mark grade grades score scores exam exams test tests quiz pass passed
    fail report_card natija nateeja natayej numbers نتیجہ نتائج نمبر گریڈ امتحان`,
  course: `course courses subject subjects class classes mazmoon mazameen مضمون مضامین کورس کورسز کلاس`,
  timetable: `timetable schedule period periods timing timings monday tuesday wednesday thursday friday
    saturday ٹائم_ٹیبل شیڈول پیریڈ`,
  announcement: `announcement announcements notice notices news message messages event events
    اعلان اعلانات نوٹس خبر خبریں پیغام`,
  create: `add create new register enrol enroll admit make banana banao banayen naya nayi شامل بنائیں
    بنانا نیا نئی رجسٹر داخلہ`,
  password: `password passwords passcode pin login log_in signin sign_in پاس_ورڈ پاسورڈ`,
  security: `mfa 2fa two_factor two_step authenticator otp verification security تصدیق سیکیورٹی`,
  count: `how_many how_much count total number strength kitne kitni kitna تعداد کتنے کتنی`,
};
const CONCEPT_OF = new Map<string, string>();
for (const [c, words] of Object.entries(CONCEPTS))
  for (const w of words.split(/\s+/).filter(Boolean))
    CONCEPT_OF.set(normalize(w.replace(/_/g, ' ')).replace(/ /g, '_'), c);
/**
 * How much a concept token counts compared with one character n-gram (a word yields ~15 n-grams).
 * Tuned on the realistic-phrasing tests in engine.test.ts.
 */
export const boost = (term: string) => (term.startsWith('c:') ? 6 : 1);

/** Concept tokens for a normalized text (two-word phrases first, e.g. "how many", "طالب علم"). */
function concepts(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const pair = CONCEPT_OF.get(`${words[i]}_${words[i + 1]}`);
    const c = pair ?? CONCEPT_OF.get(words[i] as string);
    if (pair) i++;
    if (c) out.push(`c:${c}`);
  }
  return out;
}

/** Character 2-4-grams of each word (so spelling variants still overlap), whole words, and concepts. */
export function grams(normalized: string, sizes: number[] = [2, 3, 4]): string[] {
  const all = normalized.split(' ').filter(Boolean);
  const out: string[] = concepts(all);
  const kept = all.filter((w) => !STOP.has(w));
  for (const w of kept.length ? kept : all) {
    out.push(`w:${w}`);
    const p = `#${w}#`;
    for (const n of sizes) for (let i = 0; i + n <= p.length; i++) out.push(p.slice(i, i + n));
  }
  return out;
}
