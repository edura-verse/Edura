import { redirect } from 'next/navigation';

// Subjects are no longer managed on their own: each course carries its subject (owner decision
// 2026-12-18). Old links and bookmarks land on Courses.
export default function SubjectsPage() {
  redirect('/courses');
}
