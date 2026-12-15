import { LetterPage } from '../../../letter-page';

export const metadata = { title: 'Issue a letter' };

export default async function IssueLetterPage({ params }: { params: Promise<{ userId: string }> }) {
  return <LetterPage userId={(await params).userId} audience="student" />;
}
