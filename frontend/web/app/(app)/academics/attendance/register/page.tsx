import { AttendanceView, type Sp } from '../view';

export const metadata = { title: 'Attendance register' };

export default function RegisterPage({ searchParams }: { searchParams: Promise<Sp> }) {
  return <AttendanceView searchParams={searchParams} register />;
}
