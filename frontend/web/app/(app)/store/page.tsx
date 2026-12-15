import { StoreView } from './view';

export const metadata = { title: 'Student Store' };

export default async function StorePage({
  searchParams,
}: {
  searchParams: Promise<{ quote?: string }>;
}) {
  return <StoreView quote={(await searchParams).quote} />;
}
