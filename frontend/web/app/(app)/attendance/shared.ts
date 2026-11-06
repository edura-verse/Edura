export interface Row {
  studentUserId: string;
  name: string;
  courseId: string;
  course: string;
  present: number;
  absent: number;
  late: number;
  leave: number;
  total: number;
  percent: number | null;
}
