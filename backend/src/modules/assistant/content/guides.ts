import type { Permission } from '../../../platform/authz/permissions.js';
import type { Lang } from '../text.js';

/**
 * "How do I...?" guides, written from the real menus (frontend nav-config.ts). `href` must be an
 * existing page (checked by a test). Menu names stay in English because that is what the app shows.
 * `asks` are sample questions: they are what the search matches against, together with the steps.
 */
export interface Guide {
  id: string;
  /** Staff permission needed to do this; `family` = students/guardians; neither = anyone. */
  perm?: Permission;
  family?: boolean;
  href: string;
  title: Record<Lang, string>;
  asks: Record<Lang, string[]>;
  steps: Record<Lang, string[]>;
}

export const GUIDES: Guide[] = [
  {
    id: 'add_student',
    perm: 'people:manage',
    href: '/students/new',
    title: { en: 'Add a student', ru: 'Naya student add karna', ur: 'نیا طالب علم شامل کرنا' },
    asks: {
      en: [
        'add a student',
        'register a new student',
        'enrol a student',
        'create a student account',
        'admit a student',
      ],
      ru: [
        'naya student add karna',
        'student register karna',
        'student ka account banana',
        'student ka admission',
      ],
      ur: [
        'نیا طالب علم شامل کریں',
        'طالب علم رجسٹر کرنا',
        'طالب علم کا اکاؤنٹ بنانا',
        'طالب علم کا داخلہ',
      ],
    },
    steps: {
      en: [
        'Open People, then Students.',
        'Click Add student.',
        "Enter the student's name, choose a username, and enter the guardian's name. Email and phone, for the student and the guardian, are optional.",
        'Save. A temporary password is shown once: give it to the student, who must change it at first sign-in. The student can use Edura once their enrollment is approved.',
      ],
      ru: [
        'People kholein, phir Students.',
        'Add student par click karein.',
        'Student ka naam likhein, username chunein, aur guardian ka naam likhein. Student aur guardian ka email aur phone ikhtiyari (optional) hain.',
        'Save karein. Temporary password sirf ek baar nazar aata hai: student ko dein, wo pehli dafa sign-in par isay badalega. Enrollment manzoor hone ke baad student Edura istemal kar sakta hai.',
      ],
      ur: [
        'People کھولیں، پھر Students۔',
        'Add student پر کلک کریں۔',
        'طالب علم کا نام لکھیں، یوزر نیم چنیں، اور سرپرست کا نام لکھیں۔ طالب علم اور سرپرست کا ای میل اور فون اختیاری ہیں۔',
        'Save کریں۔ عارضی پاس ورڈ صرف ایک بار دکھایا جاتا ہے: اسے طالب علم کو دیں، وہ پہلی بار سائن اِن پر اسے بدلے گا۔ داخلے کی منظوری کے بعد طالب علم Edura استعمال کر سکتا ہے۔',
      ],
    },
  },
  {
    id: 'add_teacher',
    perm: 'people:manage',
    href: '/staff/new',
    title: { en: 'Add a teacher', ru: 'Naya teacher add karna', ur: 'نیا استاد شامل کرنا' },
    asks: {
      en: [
        'add a teacher',
        'create a teacher account',
        'add a new staff member',
        'register a teacher',
      ],
      ru: ['naya teacher add karna', 'teacher ka account banana', 'naya staff member add karna'],
      ur: ['نیا استاد شامل کریں', 'استاد کا اکاؤنٹ بنانا', 'نیا اسٹاف ممبر شامل کریں'],
    },
    steps: {
      en: [
        'Open People, then Staff.',
        'Click Add teacher.',
        "Enter the teacher's name. The email is optional: without one, Edura makes them a username.",
        'Save. A temporary password is shown once: give it to the teacher, who must change it at first sign-in. Teachers are active straight away.',
      ],
      ru: [
        'People kholein, phir Staff.',
        'Add teacher par click karein.',
        'Teacher ka naam likhein. Email ikhtiyari hai: na ho to Edura un ke liye username banata hai.',
        'Save karein. Temporary password sirf ek baar nazar aata hai: teacher ko dein, wo pehli dafa sign-in par isay badalega. Teacher foran active ho jate hain.',
      ],
      ur: [
        'People کھولیں، پھر Staff۔',
        'Add teacher پر کلک کریں۔',
        'استاد کا نام لکھیں۔ ای میل اختیاری ہے: نہ ہو تو Edura ان کے لیے یوزر نیم بناتا ہے۔',
        'Save کریں۔ عارضی پاس ورڈ صرف ایک بار دکھایا جاتا ہے: اسے استاد کو دیں، وہ پہلی بار سائن اِن پر اسے بدلے گا۔ استاد فوراً فعال ہو جاتے ہیں۔',
      ],
    },
  },
  {
    id: 'reset_password',
    perm: 'people:manage',
    href: '/students',
    title: { en: 'Reset a password', ru: 'Password reset karna', ur: 'پاس ورڈ ری سیٹ کرنا' },
    asks: {
      en: [
        'reset a password',
        'someone forgot their password',
        'give a new temporary password',
        'student cannot sign in',
      ],
      ru: [
        'password reset karna',
        'kisi ka password bhool gaya',
        'naya temporary password dena',
        'student sign in nahi kar sakta',
      ],
      ur: [
        'پاس ورڈ ری سیٹ کریں',
        'کسی کا پاس ورڈ بھول گیا',
        'نیا عارضی پاس ورڈ دینا',
        'طالب علم سائن اِن نہیں کر سکتا',
      ],
    },
    steps: {
      en: [
        'Open People, then Students (or Staff).',
        'Find the person and click Reset password, then Confirm reset.',
        'A new temporary password is shown once. Give it to them: they must set their own at the next sign-in.',
      ],
      ru: [
        'People kholein, phir Students (ya Staff).',
        'Us shakhs ko dhoondein aur Reset password par click karein, phir Confirm reset.',
        'Naya temporary password ek baar nazar aata hai. Unhein dein: agle sign-in par wo apna password rakhenge.',
      ],
      ur: [
        'People کھولیں، پھر Students (یا Staff)۔',
        'اس شخص کو تلاش کریں اور Reset password پر کلک کریں، پھر Confirm reset۔',
        'نیا عارضی پاس ورڈ ایک بار دکھایا جاتا ہے۔ انہیں دیں: اگلی بار سائن اِن پر وہ اپنا پاس ورڈ رکھیں گے۔',
      ],
    },
  },
  {
    id: 'create_course',
    perm: 'courses:manage',
    href: '/courses/new',
    title: { en: 'Create a course', ru: 'Course banana', ur: 'کورس بنانا' },
    asks: {
      en: ['create a course', 'add a new course', 'set up a subject for a teacher', 'new course'],
      ru: [
        'course banana',
        'naya course add karna',
        'teacher ke liye subject banana',
        'naya course',
      ],
      ur: ['کورس بنائیں', 'نیا کورس شامل کریں', 'استاد کے لیے مضمون بنانا', 'نیا کورس'],
    },
    steps: {
      en: [
        'Open Academics, then Courses.',
        'Click New course.',
        'Enter the course name, an optional code, and choose the teacher.',
        'Save.',
      ],
      ru: [
        'Academics kholein, phir Courses.',
        'New course par click karein.',
        'Course ka naam, chahein to code, aur teacher chunein.',
        'Save karein.',
      ],
      ur: [
        'Academics کھولیں، پھر Courses۔',
        'New course پر کلک کریں۔',
        'کورس کا نام، چاہیں تو کوڈ، اور استاد منتخب کریں۔',
        'Save کریں۔',
      ],
    },
  },
  {
    id: 'enroll_students',
    perm: 'courses:manage',
    href: '/courses',
    title: {
      en: 'Put students in a course',
      ru: 'Course mein students shamil karna',
      ur: 'کورس میں طلبہ شامل کرنا',
    },
    asks: {
      en: [
        'add students to a course',
        'enrol students in a course',
        'put students in a class course',
        'assign students to a course',
      ],
      ru: [
        'course mein students add karna',
        'students ko course mein enroll karna',
        'students ko course assign karna',
      ],
      ur: ['کورس میں طلبہ شامل کریں', 'طلبہ کو کورس میں داخل کرنا', 'طلبہ کو کورس دینا'],
    },
    steps: {
      en: [
        'Open Academics, then Courses, and open the course.',
        'In Add students, tick the students you want.',
        'Save. Only active students can be added.',
      ],
      ru: [
        'Academics, phir Courses kholein aur course kholein.',
        'Add students mein jin students ko chahiye unhein tick karein.',
        'Save karein. Sirf active students shamil ho sakte hain.',
      ],
      ur: [
        'Academics، پھر Courses کھولیں اور کورس کھولیں۔',
        'Add students میں مطلوبہ طلبہ پر ٹک لگائیں۔',
        'Save کریں۔ صرف فعال طلبہ شامل ہو سکتے ہیں۔',
      ],
    },
  },
  {
    id: 'create_voucher',
    perm: 'fees:manage',
    href: '/fees/new',
    title: { en: 'Create a fee voucher', ru: 'Fee voucher banana', ur: 'فیس واؤچر بنانا' },
    asks: {
      en: [
        'create a fee voucher',
        'bill a student',
        'issue a fee voucher',
        'generate fees for students',
      ],
      ru: ['fee voucher banana', 'student ko fees bill karna', 'fees voucher jari karna'],
      ur: ['فیس واؤچر بنائیں', 'طالب علم کو فیس کا بل دینا', 'فیس واؤچر جاری کرنا'],
    },
    steps: {
      en: [
        'Open Finance, then Fees.',
        'Click New voucher.',
        'Choose the students to bill, then enter the title, amount and due date.',
        'Save. Each student (and guardian) will see it under Fees.',
      ],
      ru: [
        'Finance, phir Fees kholein.',
        'New voucher par click karein.',
        'Jin students ko bill karna hai unhein chunein, phir title, raqam aur akhri tareekh likhein.',
        'Save karein. Har student (aur guardian) ko ye Fees mein nazar aayega.',
      ],
      ur: [
        'Finance، پھر Fees کھولیں۔',
        'New voucher پر کلک کریں۔',
        'جن طلبہ کو بل دینا ہے انہیں چنیں، پھر عنوان، رقم اور آخری تاریخ لکھیں۔',
        'Save کریں۔ ہر طالب علم (اور سرپرست) کو یہ Fees میں نظر آئے گا۔',
      ],
    },
  },
  {
    id: 'record_payment',
    perm: 'fees:manage',
    href: '/fees',
    title: {
      en: 'Record a fee payment',
      ru: 'Fees ki payment record karna',
      ur: 'فیس کی ادائیگی درج کرنا',
    },
    asks: {
      en: [
        'record a payment',
        'mark a fee as paid',
        'receive a fee payment',
        'enter a fee payment',
      ],
      ru: [
        'payment record karna',
        'fees paid mark karna',
        'fees wasool karna',
        'fees ki payment darj karna',
      ],
      ur: ['ادائیگی درج کریں', 'فیس ادا شدہ نشان کریں', 'فیس وصول کرنا', 'فیس کی ادائیگی لکھنا'],
    },
    steps: {
      en: [
        'Open Finance, then Fees, and open the voucher.',
        'In Record a payment, enter the amount and choose Cash, Bank transfer, Mobile wallet or Cheque.',
        'Save. The balance updates and a receipt is available. Payments are never edited afterwards.',
      ],
      ru: [
        'Finance, phir Fees kholein aur voucher kholein.',
        'Record a payment mein raqam likhein aur Cash, Bank transfer, Mobile wallet ya Cheque chunein.',
        'Save karein. Balance update ho jata hai aur receipt mil jati hai. Payment baad mein edit nahi hoti.',
      ],
      ur: [
        'Finance، پھر Fees کھولیں اور واؤچر کھولیں۔',
        'Record a payment میں رقم لکھیں اور Cash، Bank transfer، Mobile wallet یا Cheque چنیں۔',
        'Save کریں۔ بیلنس اپڈیٹ ہو جاتا ہے اور رسید مل جاتی ہے۔ ادائیگی بعد میں تبدیل نہیں ہوتی۔',
      ],
    },
  },
  {
    id: 'send_announcement',
    perm: 'comms:send',
    href: '/communications',
    title: { en: 'Send an announcement', ru: 'Announcement bhejna', ur: 'اعلان بھیجنا' },
    asks: {
      en: ['send an announcement', 'send a message to students', 'notify parents', 'post a notice'],
      ru: [
        'announcement bhejna',
        'students ko message bhejna',
        'parents ko notify karna',
        'notice lagana',
      ],
      ur: ['اعلان بھیجیں', 'طلبہ کو پیغام بھیجنا', 'والدین کو اطلاع دینا', 'نوٹس لگانا'],
    },
    steps: {
      en: [
        'Open Communications (use the link below).',
        'Choose the kind (announcement, notice, class message, event or exam), the audience, and optionally one class.',
        'Write the title and message, then send. Recipients see it in their Inbox.',
      ],
      ru: [
        'Communications kholein (neeche diye link se).',
        'Kism (announcement, notice, class message, event ya exam), audience, aur chahein to ek class chunein.',
        'Title aur message likhein, phir bhejein. Wasool karne walon ko Inbox mein nazar aata hai.',
      ],
      ur: [
        'Communications کھولیں (نیچے دیے لنک سے)۔',
        'قسم (announcement، notice، class message، event یا exam)، سامعین، اور چاہیں تو ایک کلاس چنیں۔',
        'عنوان اور پیغام لکھیں، پھر بھیجیں۔ وصول کرنے والوں کو Inbox میں نظر آتا ہے۔',
      ],
    },
  },
  {
    id: 'roles_permissions',
    perm: 'roles:manage',
    href: '/people/roles',
    title: {
      en: 'Manage roles and permissions',
      ru: 'Roles aur permissions sanbhalna',
      ur: 'رولز اور اجازتوں کا انتظام',
    },
    asks: {
      en: [
        'change a role',
        'give someone permission',
        'create a role',
        'set what staff can do',
        'manage permissions',
      ],
      ru: [
        'role badalna',
        'kisi ko permission dena',
        'role banana',
        'staff kya kar sakta hai set karna',
        'permissions sanbhalna',
      ],
      ur: [
        'رول تبدیل کریں',
        'کسی کو اجازت دینا',
        'رول بنائیں',
        'اسٹاف کیا کر سکتا ہے طے کرنا',
        'اجازتوں کا انتظام',
      ],
    },
    steps: {
      en: [
        'Open People, then Roles & Permissions.',
        'Add a ready-made role (Administrator, Principal, Accountant, Librarian) or create your own and tick its permissions.',
        'Then open People, then Users & Roles, to give the role to a person. You cannot give more access than you hold.',
      ],
      ru: [
        'People, phir Roles & Permissions kholein.',
        'Tayyar role (Administrator, Principal, Accountant, Librarian) add karein ya apna banayen aur permissions tick karein.',
        'Phir People, phir Users & Roles mein jakar role kisi ko dein. Apne se zyada access nahi de sakte.',
      ],
      ur: [
        'People، پھر Roles & Permissions کھولیں۔',
        'تیار رول (Administrator، Principal، Accountant، Librarian) شامل کریں یا اپنا بنائیں اور اجازتوں پر ٹک لگائیں۔',
        'پھر People، پھر Users & Roles میں جا کر رول کسی کو دیں۔ آپ اپنے سے زیادہ رسائی نہیں دے سکتے۔',
      ],
    },
  },
  {
    id: 'timetable',
    perm: 'academics:manage',
    href: '/academics/timetable',
    title: { en: 'Build a timetable', ru: 'Timetable banana', ur: 'ٹائم ٹیبل بنانا' },
    asks: {
      en: [
        'build a timetable',
        'set up the class timetable',
        'add a lesson to the timetable',
        'schedule a period',
      ],
      ru: [
        'timetable banana',
        'class ka timetable set karna',
        'timetable mein lesson add karna',
        'period schedule karna',
      ],
      ur: [
        'ٹائم ٹیبل بنائیں',
        'کلاس کا ٹائم ٹیبل ترتیب دینا',
        'ٹائم ٹیبل میں سبق شامل کرنا',
        'پیریڈ مقرر کرنا',
      ],
    },
    steps: {
      en: [
        'First set the periods under Academics, then Academic Periods and Classes & Year Groups.',
        'Open Academics, then Timetables and choose the class.',
        'Click a slot and pick the subject, teacher and room. Clashes (class, teacher or room) are refused with a message.',
      ],
      ru: [
        'Pehle Academics mein Academic Periods aur Classes & Year Groups set karein.',
        'Academics, phir Timetables kholein aur class chunein.',
        'Kisi slot par click karke subject, teacher aur room chunein. Takrao (class, teacher ya room) par message ke sath inkar hota hai.',
      ],
      ur: [
        'پہلے Academics میں Academic Periods اور Classes & Year Groups ترتیب دیں۔',
        'Academics، پھر Timetables کھولیں اور کلاس چنیں۔',
        'کسی سلاٹ پر کلک کر کے مضمون، استاد اور کمرہ چنیں۔ ٹکراؤ (کلاس، استاد یا کمرہ) پر پیغام کے ساتھ انکار ہو جاتا ہے۔',
      ],
    },
  },
  {
    id: 'mark_attendance',
    perm: 'attendance:mark',
    href: '/academics/attendance',
    title: { en: 'Mark attendance', ru: 'Attendance lagana', ur: 'حاضری لگانا' },
    asks: {
      en: [
        'mark attendance',
        'take attendance',
        'record who is present',
        'submit attendance for my course',
      ],
      ru: [
        'attendance lagana',
        'hazri lagana',
        'kaun hazir hai record karna',
        'course ki attendance submit karna',
      ],
      ur: ['حاضری لگائیں', 'حاضری لینا', 'کون حاضر ہے درج کرنا', 'کورس کی حاضری جمع کرنا'],
    },
    steps: {
      en: [
        'Open Academics, then Attendance, and choose your class.',
        'Pick the date (not a future date).',
        'Mark each student Present, Absent, Late or Leave.',
        'Save.',
      ],
      ru: [
        'Academics, phir Attendance kholein aur apni class chunein.',
        'Tareekh chunein (aane wali tareekh nahi).',
        'Har student ko Present, Absent, Late ya Leave mark karein.',
        'Save karein.',
      ],
      ur: [
        'Academics، پھر Attendance کھولیں اور اپنی کلاس چنیں۔',
        'تاریخ چنیں (آنے والی تاریخ نہیں)۔',
        'ہر طالب علم کو Present، Absent، Late یا Leave نشان کریں۔',
        'Save کریں۔',
      ],
    },
  },
  {
    id: 'create_assessment',
    perm: 'assessments:manage',
    href: '/assessments/new',
    title: {
      en: 'Create an assignment or quiz',
      ru: 'Assignment ya quiz banana',
      ur: 'اسائنمنٹ یا کوئز بنانا',
    },
    asks: {
      en: ['create an assignment', 'create a quiz', 'add a test for my course', 'new assessment'],
      ru: ['assignment banana', 'quiz banana', 'course ke liye test add karna', 'naya assessment'],
      ur: ['اسائنمنٹ بنائیں', 'کوئز بنائیں', 'کورس کے لیے ٹیسٹ شامل کرنا', 'نیا اسیسمنٹ'],
    },
    steps: {
      en: [
        'Open Results & Reports, then Assignments & Quizzes.',
        'Click to add a new one.',
        'Choose the course and the type (Assignment, Quiz, Test or Exam), then enter the title, total marks and due date.',
        'Save.',
      ],
      ru: [
        'Results & Reports, phir Assignments & Quizzes kholein.',
        'Naya banane ke liye click karein.',
        'Course aur qism (Assignment, Quiz, Test ya Exam) chunein, phir title, total marks aur akhri tareekh likhein.',
        'Save karein.',
      ],
      ur: [
        'Results & Reports، پھر Assignments & Quizzes کھولیں۔',
        'نیا بنانے کے لیے کلک کریں۔',
        'کورس اور قسم (Assignment، Quiz، Test یا Exam) چنیں، پھر عنوان، کل نمبر اور آخری تاریخ لکھیں۔',
        'Save کریں۔',
      ],
    },
  },
  {
    id: 'publish_marks',
    perm: 'assessments:manage',
    href: '/assessments',
    title: {
      en: 'Enter and publish marks',
      ru: 'Marks likhna aur publish karna',
      ur: 'نمبر درج اور شائع کرنا',
    },
    asks: {
      en: [
        'enter marks',
        'publish results',
        'publish marks to students',
        'grade an assignment',
        'enter quiz marks',
      ],
      ru: [
        'marks likhna',
        'results publish karna',
        'students ko marks publish karna',
        'assignment grade karna',
      ],
      ur: [
        'نمبر درج کریں',
        'نتائج شائع کریں',
        'طلبہ کے لیے نمبر شائع کرنا',
        'اسائنمنٹ کے نمبر لگانا',
      ],
    },
    steps: {
      en: [
        'Open Results & Reports, then Assignments & Quizzes, and open the assessment.',
        "Type each student's marks (and optional remarks) and save.",
        'When you are happy, publish. Students and guardians see only published marks, and published marks can no longer be changed.',
      ],
      ru: [
        'Results & Reports, phir Assignments & Quizzes kholein aur assessment kholein.',
        'Har student ke marks (aur chahein to remarks) likhein aur save karein.',
        'Jab theek lage to publish karein. Students aur guardians sirf published marks dekhte hain, aur published marks badle nahi ja sakte.',
      ],
      ur: [
        'Results & Reports، پھر Assignments & Quizzes کھولیں اور اسیسمنٹ کھولیں۔',
        'ہر طالب علم کے نمبر (اور چاہیں تو ریمارکس) لکھیں اور Save کریں۔',
        'جب تسلی ہو تو Publish کریں۔ طلبہ اور سرپرست صرف شائع شدہ نمبر دیکھتے ہیں، اور شائع شدہ نمبر بدلے نہیں جا سکتے۔',
      ],
    },
  },
  {
    id: 'homework',
    perm: 'homework:manage',
    href: '/academics/homework',
    title: { en: 'Give homework', ru: 'Homework dena', ur: 'ہوم ورک دینا' },
    asks: {
      en: ['give homework', 'assign homework', 'post homework for a class'],
      ru: ['homework dena', 'class ko homework assign karna', 'homework lagana'],
      ur: ['ہوم ورک دیں', 'کلاس کو ہوم ورک دینا', 'ہوم ورک لگانا'],
    },
    steps: {
      en: [
        'Open Academics, then Homework.',
        'Add the homework for your class and subject with a due date.',
        'Students see it on the same page and can submit their work.',
      ],
      ru: [
        'Academics, phir Homework kholein.',
        'Apni class aur subject ke liye homework akhri tareekh ke sath add karein.',
        'Students ko wahi page par nazar aata hai aur wo apna kaam jama kara sakte hain.',
      ],
      ur: [
        'Academics، پھر Homework کھولیں۔',
        'اپنی کلاس اور مضمون کے لیے آخری تاریخ کے ساتھ ہوم ورک شامل کریں۔',
        'طلبہ کو اسی صفحے پر نظر آتا ہے اور وہ اپنا کام جمع کرا سکتے ہیں۔',
      ],
    },
  },
  {
    id: 'inbox',
    href: '/communications/inbox',
    title: { en: 'Read your messages', ru: 'Messages parhna', ur: 'پیغامات پڑھنا' },
    asks: {
      en: ['read my messages', 'see notifications', 'open my inbox', 'where are announcements'],
      ru: ['messages parhna', 'notifications dekhna', 'inbox kholna', 'announcements kahan hain'],
      ur: ['میرے پیغامات پڑھیں', 'اطلاعات دیکھنا', 'ان باکس کھولنا', 'اعلانات کہاں ہیں'],
    },
    steps: {
      en: [
        'Open Communications, then Inbox (use the link below).',
        'Click a message to open it; Mark all as read clears the unread count.',
      ],
      ru: [
        'Communications, phir Inbox kholein (neeche diye link se).',
        'Message par click karke kholein; Mark all as read se unread ginti saaf ho jati hai.',
      ],
      ur: [
        'Communications، پھر Inbox کھولیں (نیچے دیے لنک سے)۔',
        'پیغام پر کلک کر کے کھولیں؛ Mark all as read سے نہ پڑھے ہوئے کی گنتی صاف ہو جاتی ہے۔',
      ],
    },
  },
  {
    id: 'change_password',
    href: '/security',
    title: {
      en: 'Change or recover your password',
      ru: 'Password badalna ya wapas lena',
      ur: 'پاس ورڈ بدلنا یا بحال کرنا',
    },
    asks: {
      en: ['change my password', 'I forgot my password', 'reset my password', 'cannot sign in'],
      ru: [
        'mera password badalna',
        'main password bhool gaya',
        'mera password reset karna',
        'sign in nahi ho raha',
      ],
      ur: [
        'میرا پاس ورڈ بدلیں',
        'میں پاس ورڈ بھول گیا',
        'میرا پاس ورڈ ری سیٹ کریں',
        'سائن اِن نہیں ہو رہا',
      ],
    },
    steps: {
      en: [
        'Ask your administrator to reset your password (People, then Students or Staff, then Reset password).',
        'They give you a temporary password.',
        'Sign in with it: Edura asks you to choose your own new password straight away.',
      ],
      ru: [
        'Apne administrator se password reset karwayen (People, phir Students ya Staff, phir Reset password).',
        'Wo aap ko temporary password denge.',
        'Isse sign in karein: Edura foran aap se apna naya password rakhne ko kahega.',
      ],
      ur: [
        'اپنے ایڈمنسٹریٹر سے پاس ورڈ ری سیٹ کروائیں (People، پھر Students یا Staff، پھر Reset password)۔',
        'وہ آپ کو عارضی پاس ورڈ دیں گے۔',
        'اس سے سائن اِن کریں: Edura فوراً آپ سے اپنا نیا پاس ورڈ رکھنے کو کہے گا۔',
      ],
    },
  },
  {
    id: 'mfa_setup',
    href: '/security',
    title: {
      en: 'Set up two-step verification',
      ru: 'Two-step verification set karna',
      ur: 'دو مرحلہ تصدیق ترتیب دینا',
    },
    asks: {
      en: [
        'set up two-step verification',
        'turn on two factor authentication',
        'enable MFA',
        'authenticator app setup',
        'secure my account',
      ],
      ru: [
        'two-step verification set karna',
        'MFA on karna',
        'authenticator app set karna',
        'apna account mehfooz karna',
      ],
      ur: [
        'دو مرحلہ تصدیق ترتیب دیں',
        'ایم ایف اے آن کریں',
        'تصدیقی ایپ ترتیب دینا',
        'اپنا اکاؤنٹ محفوظ کریں',
      ],
    },
    steps: {
      en: [
        'Open My Account (top right).',
        'Scan the QR code with an authenticator app and enter the 6-digit code.',
        'Save the recovery codes somewhere safe.',
      ],
      ru: [
        'My Account kholein (upar daayen).',
        'QR code ko authenticator app se scan karein aur 6 ankon ka code likhein.',
        'Recovery codes kisi mehfooz jagah rakhein.',
      ],
      ur: [
        'My Account کھولیں (اوپر دائیں)۔',
        'QR کوڈ کو تصدیقی ایپ سے اسکین کریں اور 6 ہندسوں کا کوڈ لکھیں۔',
        'ریکوری کوڈز کسی محفوظ جگہ رکھیں۔',
      ],
    },
  },
  {
    id: 'view_attendance',
    family: true,
    href: '/academics/attendance',
    title: { en: 'See attendance', ru: 'Attendance dekhna', ur: 'حاضری دیکھنا' },
    asks: {
      en: [
        'see my attendance',
        'view attendance',
        'check how many days absent',
        'attendance of my child',
      ],
      ru: [
        'meri attendance dekhna',
        'hazri dekhna',
        'kitne din ghair hazir',
        'bachay ki attendance',
      ],
      ur: ['میری حاضری دیکھیں', 'حاضری دیکھنا', 'کتنے دن غیر حاضر', 'بچے کی حاضری'],
    },
    steps: {
      en: [
        'Open Academics, then Attendance.',
        'You see present, absent, late and leave counts and the percentage for each course (guardians see each child).',
      ],
      ru: [
        'Academics, phir Attendance kholein.',
        'Har course ke present, absent, late aur leave ki ginti aur percentage nazar aati hai (guardians ko har bachay ki).',
      ],
      ur: [
        'Academics، پھر Attendance کھولیں۔',
        'ہر کورس کے حاضر، غیر حاضر، تاخیر اور چھٹی کی گنتی اور فیصد نظر آتی ہے (سرپرست کو ہر بچے کی)۔',
      ],
    },
  },
  {
    id: 'view_results',
    family: true,
    href: '/results/my',
    title: { en: 'See results', ru: 'Results dekhna', ur: 'نتائج دیکھنا' },
    asks: {
      en: ['see my results', 'view my marks', 'check my grades', 'my report card'],
      ru: ['mere results dekhna', 'marks dekhna', 'grades check karna', 'report card dekhna'],
      ur: ['میرے نتائج دیکھیں', 'نمبر دیکھنا', 'گریڈ دیکھنا', 'رپورٹ کارڈ دیکھنا'],
    },
    steps: {
      en: [
        'Open Results & Reports, then My Results.',
        'Published results and report cards appear there. Marks that the teacher has not published yet are not shown.',
      ],
      ru: [
        'Results & Reports, phir My Results kholein.',
        'Published results aur report cards wahan nazar aate hain. Jo marks teacher ne abhi publish nahi kiye wo nahi dikhte.',
      ],
      ur: [
        'Results & Reports، پھر My Results کھولیں۔',
        'شائع شدہ نتائج اور رپورٹ کارڈ وہاں نظر آتے ہیں۔ جو نمبر استاد نے ابھی شائع نہیں کیے وہ نظر نہیں آتے۔',
      ],
    },
  },
  {
    id: 'view_fees',
    family: true,
    href: '/fees',
    title: { en: 'See fees', ru: 'Fees dekhna', ur: 'فیس دیکھنا' },
    asks: {
      en: ['see my fees', 'check fee balance', 'view fee vouchers', 'download fee receipt'],
      ru: ['meri fees dekhna', 'fees balance check karna', 'fee vouchers dekhna', 'fee receipt'],
      ur: ['میری فیس دیکھیں', 'فیس کا بیلنس دیکھنا', 'فیس واؤچر دیکھنا', 'فیس کی رسید'],
    },
    steps: {
      en: [
        'Open Finance, then Fees.',
        'Each voucher shows the amount, what is still due, the due date and its status. Open one to see payments and the receipt.',
      ],
      ru: [
        'Finance, phir Fees kholein.',
        'Har voucher par raqam, baqaya, akhri tareekh aur status nazar aata hai. Payments aur receipt ke liye kholein.',
      ],
      ur: [
        'Finance، پھر Fees کھولیں۔',
        'ہر واؤچر پر رقم، باقی رقم، آخری تاریخ اور حالت نظر آتی ہے۔ ادائیگیاں اور رسید دیکھنے کے لیے کھولیں۔',
      ],
    },
  },
  {
    id: 'view_timetable',
    family: true,
    href: '/academics/timetable',
    title: { en: 'See the timetable', ru: 'Timetable dekhna', ur: 'ٹائم ٹیبل دیکھنا' },
    asks: {
      en: ['see my timetable', 'view class schedule', 'check lesson timings'],
      ru: ['mera timetable dekhna', 'class schedule dekhna', 'lesson ka time dekhna'],
      ur: ['میرا ٹائم ٹیبل دیکھیں', 'کلاس کا شیڈول دیکھنا', 'سبق کا وقت دیکھنا'],
    },
    steps: {
      en: [
        'Open Academics, then Timetables.',
        "Your weekly timetable (or your child's) is shown by day and period.",
      ],
      ru: [
        'Academics, phir Timetables kholein.',
        'Aap ka (ya aap ke bachay ka) hafta war timetable din aur period ke hisab se nazar aata hai.',
      ],
      ur: [
        'Academics، پھر Timetables کھولیں۔',
        'آپ کا (یا آپ کے بچے کا) ہفتہ وار ٹائم ٹیبل دن اور پیریڈ کے لحاظ سے نظر آتا ہے۔',
      ],
    },
  },
];
