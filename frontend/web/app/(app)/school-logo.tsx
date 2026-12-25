'use client';

/** The school's own logo and colour, from Settings (session brandColor/hasLogo). */
export interface Brand {
  code: string;
  brandColor: string | null;
  hasLogo: boolean;
  /** Changes with the settings, so a new logo is fetched instead of the one the browser kept. */
  version?: number;
}

/** The school's logo; a broken or missing image hides itself so the layout never changes. */
export function SchoolLogo({
  code,
  height,
  version,
}: {
  code: string;
  height: number;
  version?: number;
}) {
  return (
    // biome-ignore lint/performance/noImgElement: tiny school logo from our own API
    <img
      className="school-logo"
      src={`/api/branding/${code}/logo${version ? `?v=${version}` : ''}`}
      alt=""
      height={height}
      onError={(e) => {
        e.currentTarget.style.display = 'none';
      }}
    />
  );
}
