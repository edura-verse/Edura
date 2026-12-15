import { notFound, redirect } from 'next/navigation';
import { apiGet } from '../../../../../../lib/session';
import { inventoryPage } from '../../../guard';

/** The address on every printed label: opens the asset (sign-in comes first, through the usual mask). */
export default async function ByTag({ params }: { params: Promise<{ tag: string }> }) {
  await inventoryPage();
  const { tag } = await params;
  const a = await apiGet<{ id: string }>(
    `/inventory/assets/scan?code=${encodeURIComponent(decodeURIComponent(tag))}`,
  );
  if (!a) notFound();
  redirect(`/inventory/assets/${a.id}`);
}
