/**
 * Plain data shapes of the timetable generator (spec 2026-12-13 Stage 7). No code lives here, so
 * the independent validator may import them without sharing anything with the solver.
 *
 * Time is minutes since midnight and a day is the ISO weekday (1 = Monday). Two lessons clash when
 * their clock intervals overlap on the same day, not when they have the same period id: campuses
 * own their period plans, so "Period 1" of one campus is a different row (and may be a different
 * time) than "Period 1" of another.
 */

export type RoomType = 'classroom' | 'lab' | 'computer' | 'hall';
export const ROOM_TYPES: readonly RoomType[] = ['classroom', 'lab', 'computer', 'hall'];

export interface GenPeriod {
  id: string;
  periodNo: number;
  startMin: number;
  endMin: number;
  /** Break, assembly, dispersal: never holds a lesson. */
  isBreak: boolean;
}

export interface GenClass {
  id: string;
  name: string;
  /** Students in the class; null when unknown (no room-size check then). */
  size: number | null;
}

export interface GenTeacher {
  id: string;
  name: string;
  /** Hard limits; null = no limit. */
  maxPerDay: number | null;
  maxPerWeek: number | null;
  maxConsecutive: number | null;
}

export interface GenRoom {
  id: string;
  name: string;
  type: RoomType;
  /** Seats; null when unknown (never refuses a class). */
  capacity: number | null;
}

/** "Class X studies subject Y N times a week with teacher T, in a room of type R (or none)." */
export interface GenRequirement {
  id: string;
  classId: string;
  subjectId: string;
  subjectName: string;
  teacherId: string | null;
  periodsPerWeek: number;
  /** null = the lesson needs no special room (the class stays in its own). */
  roomType: RoomType | null;
  /** The subject may be taught twice in one day without a quality penalty. */
  allowDouble: boolean;
}

/** A teacher's clock interval on a day: unavailable, busy in another campus, or preferred. */
export interface GenInterval {
  teacherId: string;
  day: number;
  startMin: number;
  endMin: number;
}

export interface GenRoomInterval {
  roomId: string;
  day: number;
  startMin: number;
  endMin: number;
}

/** A lesson pinned to a slot. Counts toward its requirement's periods per week. */
export interface GenFixed {
  classId: string;
  subjectId: string;
  day: number;
  periodId: string;
  teacherId: string | null;
  roomId: string | null;
}

export interface GenInput {
  /** Working days of the institute (ISO weekdays), e.g. [1,2,3,4,5,6]. */
  days: number[];
  periods: GenPeriod[];
  classes: GenClass[];
  teachers: GenTeacher[];
  rooms: GenRoom[];
  requirements: GenRequirement[];
  /** Hard: the teacher cannot teach then. */
  unavailable: GenInterval[];
  /** Hard: the teacher's lessons in OTHER campuses' live timetables, by clock time. */
  externalBusy: GenInterval[];
  /** Soft: the teacher would like to teach then. */
  preferred: GenInterval[];
  /** Hard: rooms used at those times by lessons outside this generation (classes not being generated). */
  externalRoomBusy?: GenRoomInterval[];
  fixed: GenFixed[];
  /** Display names for messages; ids are used when missing. */
  classNames?: Record<string, string>;
}

export interface Weights {
  /** Per idle period between two lessons of one teacher on one day. */
  teacherGap: number;
  /** Per extra lesson of one subject in one class on one day (unless doubles are allowed). */
  subjectRepeat: number;
  /** Per lesson outside the hours a teacher marked preferred. */
  notPreferred: number;
  /** Per period of a teacher's unbroken run beyond `comfortRun`. */
  consecutive: number;
  /** Per lesson of difference from an even spread over the days (teachers and classes). */
  dailyBalance: number;
}

export const DEFAULT_WEIGHTS: Weights = {
  teacherGap: 3,
  subjectRepeat: 5,
  notPreferred: 1,
  consecutive: 2,
  dailyBalance: 1,
};

export interface GenOptions {
  /** Wall-clock budget for construction + improvement. Default 15 000 ms. */
  timeBudgetMs?: number;
  /** Seed for the tie-breaking random numbers (same seed + same limits = same result). */
  seed?: number;
  /** Hard cap on local-search moves; lets tests be deterministic whatever the machine speed. */
  maxMoves?: number;
  /** Construction restarts. Default 40. */
  maxAttempts?: number;
  weights?: Partial<Weights>;
  /** A teacher run longer than this is penalised (soft). Default 3. */
  comfortRun?: number;
  /** Called now and then with 0..100 and a short label (the job stores it as progress). */
  onProgress?: (pct: number, stage: string) => void;
}

export interface PlacedLesson {
  classId: string;
  subjectId: string;
  day: number;
  periodId: string;
  teacherId: string | null;
  roomId: string | null;
  fixed: boolean;
}

export type IssueCode =
  | 'class_overbooked'
  | 'teacher_overbooked'
  | 'teacher_day_capacity'
  | 'teacher_missing'
  | 'teacher_unassigned'
  | 'no_room_of_type'
  | 'no_room_big_enough'
  | 'room_type_overbooked'
  | 'no_working_days'
  | 'no_teaching_periods'
  | 'fixed_invalid'
  | 'fixed_clash'
  | 'fixed_exceeds_requirement';

export interface Issue {
  severity: 'error' | 'warning';
  code: IssueCode;
  message: string;
  classId?: string;
  teacherId?: string;
  subjectId?: string;
}

export interface Unplaced {
  classId: string;
  subjectId: string;
  /** How many of the requirement's lessons are missing. */
  count: number;
  /** "Physics 9-A: no lab free when Mr Khan is available" */
  reason: string;
  code:
    | 'impossible_demand'
    | 'class_full'
    | 'teacher_unavailable'
    | 'teacher_limit'
    | 'no_room'
    | 'conflict'
    | 'budget';
}

export interface ScoreBreakdown {
  teacherGaps: number;
  subjectRepeats: number;
  notPreferred: number;
  consecutive: number;
  dailyBalance: number;
}

export interface Score {
  /** Weighted soft penalty (lower is better), one decimal. */
  penalty: number;
  /** 0..100, 100 = no penalty. NOT a claim of optimality. */
  quality: number;
  breakdown: ScoreBreakdown;
}

export interface GenStats {
  lessons: number;
  placed: number;
  attempts: number;
  backtracks: number;
  moves: number;
  improvedMoves: number;
  ms: number;
}

export interface GenResult {
  /** complete = every required lesson placed; partial = some could not be. */
  status: 'complete' | 'partial';
  issues: Issue[];
  placed: PlacedLesson[];
  unplaced: Unplaced[];
  score: Score;
  stats: GenStats;
}

export interface Violation {
  code:
    | 'unknown_reference'
    | 'break_period'
    | 'non_working_day'
    | 'class_clash'
    | 'teacher_clash'
    | 'teacher_external_clash'
    | 'teacher_unavailable'
    | 'room_clash'
    | 'room_type'
    | 'room_capacity'
    | 'room_missing'
    | 'teacher_max_day'
    | 'teacher_max_week'
    | 'teacher_max_consecutive'
    | 'count_mismatch'
    | 'fixed_missing';
  message: string;
}
