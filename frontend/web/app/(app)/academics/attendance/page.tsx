import { AttendanceView, type Sp } from './view';

export const metadata = { title: 'Attendance' };

export default function AttendancePage({ searchParams }: { searchParams: Promise<Sp> }) {
  return <AttendanceView searchParams={searchParams} register={false} />;
}
