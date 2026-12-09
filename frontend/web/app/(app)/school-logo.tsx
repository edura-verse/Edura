'use client';

/** The school's own logo and colour, from Settings (session brandColor/hasLogo). */
export interface Brand {
  code: string;
  brandColor: string | null;
  hasLogo: boolean;
}

/** The school's logo; a broken or missing image hides itself so the layout never changes. */
export function SchoolLogo({ code, height }: { code: string; height: number }) {
  return (
    // biome-ignore lint/performance/noImgElement: tiny school logo from our own API
    <img
      className="school-logo"
      src={`/api/branding/${code}/logo`}
      alt=""
      height={height}
      onError={(e) => {
        e.currentTarget.style.display = 'none';
      }}
    />
  );
}
