import { Atkinson_Hyperlegible_Next } from 'next/font/google';
import { headers } from 'next/headers';
import { type ReactNode, Suspense } from 'react';
import './globals.css';
import { UrlMask } from './url-mask';

// Downloaded at build time and self-hosted: the browser never contacts Google (CSP stays 'self').
// Same typeface as ilmiya.com; designed for legibility.
const sans = Atkinson_Hyperlegible_Next({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
});

export const metadata = {
  title: { default: 'Edura', template: '%s · Edura' },
  description: 'Courses, attendance, results and fees for your school, college or academy.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const view = (await headers()).get('x-edura-view') ?? '/';
  return (
    <html lang="en" className={sans.variable}>
      <body>
        <Suspense fallback={null}>
          <UrlMask initial={view}>{children}</UrlMask>
        </Suspense>
      </body>
    </html>
  );
}
