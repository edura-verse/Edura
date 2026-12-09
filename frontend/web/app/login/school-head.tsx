import type { SchoolBrand } from '../../lib/school-brand';

/** A school's own sign-in page: its colour as a thin band, its logo and its name. */
export function SchoolHead({ brand }: { brand: SchoolBrand }) {
  return (
    <>
      <div className="brand-band" style={{ background: brand.brandColor ?? undefined }} />
      {brand.hasLogo && (
        // biome-ignore lint/performance/noImgElement: tiny school logo from our own API
        <img className="school-logo" src={`/api/branding/${brand.code}/logo`} alt="" height={56} />
      )}
    </>
  );
}
