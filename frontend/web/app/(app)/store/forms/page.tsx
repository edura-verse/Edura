import { redirect } from 'next/navigation';
import { StoreView } from '../view';

export const metadata = { title: 'Enrolment forms' };

/** Student Store, step 2: the number of forms chosen on /store. */
export default async function StoreFormsPage({
  searchParams,
}: {
  searchParams: Promise<{ count?: string }>;
}) {
  const count = Number((await searchParams).count);
  // The form itself caps the number at its maximum.
  if (!Number.isInteger(count) || count < 0) redirect('/store');
  return <StoreView forms={count} />;
}
