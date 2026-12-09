import type { SchoolBrand } from '../../lib/school-brand';
import { SchoolLogo } from '../(app)/school-logo';

/** A school's own sign-in page: its colour as a thin band, its logo and its name. */
export function SchoolHead({ brand }: { brand: SchoolBrand }) {
  return (
    <>
      <div className="brand-band" style={{ background: brand.brandColor ?? undefined }} />
      {brand.hasLogo && <SchoolLogo code={brand.code} height={56} />}
    </>
  );
}
