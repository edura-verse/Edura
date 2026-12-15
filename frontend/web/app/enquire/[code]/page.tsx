import { notFound } from 'next/navigation';
import { API_ORIGIN } from '../../../lib/api-origin';
import { EnquireForm } from './enquire-form';

interface FormInfo {
  code: string;
  name: string;
  brandColor: string | null;
  campuses: { id: string; name: string }[];
  turnstileSiteKey: string | null;
}

async function load(code: string): Promise<FormInfo | null> {
  const r = await fetch(`${API_ORIGIN}/v1/enquire/${encodeURIComponent(code)}`, {
    cache: 'no-store',
  }).catch(() => null);
  return r?.ok ? ((await r.json()) as FormInfo) : null;
}

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const f = await load((await params).code);
  return {
    title: f ? `Enquire at ${f.name}` : 'Enquiry',
    description: f ? `Ask about a place at ${f.name}.` : undefined,
  };
}

/** The public enquiry form of one organization. Anyone can open it; it never signs anyone in. */
export default async function EnquirePage({ params }: { params: Promise<{ code: string }> }) {
  const f = await load((await params).code);
  if (!f) notFound();
  return (
    <main className="container section narrow">
      <div className="brand-band" style={{ background: f.brandColor ?? undefined }} />
      <div className="section-head center">
        <h1>Enquire at {f.name}</h1>
        <p>
          Tell us about your child and the best way to reach you. The admissions team will contact
          you.
        </p>
      </div>
      <EnquireForm code={f.code} campuses={f.campuses} turnstileSiteKey={f.turnstileSiteKey} />
      <p className="muted center">
        Admissions by Edura. We only use these details to answer your enquiry.
      </p>
    </main>
  );
}
