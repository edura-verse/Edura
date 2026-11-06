import { Lexend } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

// Downloaded at build time and self-hosted: the browser never contacts Google (CSP stays 'self').
// Lexend was designed for reading ease, a good fit for students.
const sans = Lexend({ subsets: ['latin'], display: 'swap', variable: '--font-sans' });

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
