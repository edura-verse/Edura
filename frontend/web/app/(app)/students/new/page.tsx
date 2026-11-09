import { redirect } from 'next/navigation';

// Students are enrolled through the Student Store now: each is part of a quote, so they can be paid
// for and activated (spec 2026-11-09).
export default function NewStudentPage() {
  redirect('/store');
}
