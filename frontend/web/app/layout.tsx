import type { Metadata, Viewport } from 'next';
import { Atkinson_Hyperlegible_Next } from 'next/font/google';
import { headers } from 'next/headers';
import { type ReactNode, Suspense } from 'react';
import './globals.css';
import './watermelon.css';
import { UrlMask } from './url-mask';

// Downloaded at build time and self-hosted: the browser never contacts Google (CSP stays 'self').
// Same typeface as ilmiya.com; designed for legibility.
const sans = Atkinson_Hyperlegible_Next({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
});

const DESCRIPTION =
  'Attendance, results, fees and timetables for schools, colleges and academies in Pakistan. Free for teachers; schools pay per student.';
// The public address (e.g. https://edura.pk), for absolute share and canonical links. Unset (no
// domain yet) = Next uses the request's own host for the share image and no canonical is sent.
const SITE_URL = process.env.SITE_URL;

export const metadata: Metadata = {
  title: { default: 'Edura · School management for Pakistan', template: '%s · Edura' },
  description: DESCRIPTION,
  applicationName: 'Edura',
  // Signed out, every public page is shown at "/" (the URL mask, proxy.ts), so "/" is canonical.
  ...(SITE_URL && { metadataBase: new URL(SITE_URL), alternates: { canonical: '/' } }),
  openGraph: {
    type: 'website',
    siteName: 'Edura',
    locale: 'en_PK',
    title: 'Edura · Run your whole school from one calm place',
    description: DESCRIPTION,
  },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = { themeColor: '#298559' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const view = (await headers()).get('x-edura-view') ?? '/';
  return (
    <html lang="en" className={sans.variable} data-scroll-behavior="smooth">
      <body>
        <Suspense fallback={null}>
          <UrlMask initial={view}>{children}</UrlMask>
        </Suspense>
      </body>
    </html>
  );
}
