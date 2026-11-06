import { Atkinson_Hyperlegible_Next } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={sans.variable}>
      <body>{children}</body>
    </html>
  );
}
