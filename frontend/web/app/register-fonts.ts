import {
  IBM_Plex_Mono,
  Kalam,
  Newsreader,
  Noto_Nastaliq_Urdu,
  Schibsted_Grotesk,
} from 'next/font/google';

// The "Register" look of the public pages (Figma "edura", Dec 2026). Downloaded at build time and
// self-hosted like Inter: the browser never contacts Google. The public and sign-in pages read the
// variables under `.rg` (register.css), the signed-in portal under `.app.rgp` ((app)/portal.css).
const serif = Newsreader({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--rg-serif',
});
const sans = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--rg-sans' });
const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['500', '600'],
  display: 'swap',
  variable: '--rg-mono',
});
const hand = Kalam({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--rg-hand' });
const urdu = Noto_Nastaliq_Urdu({
  subsets: ['arabic'],
  weight: '400',
  display: 'swap',
  variable: '--rg-urdu',
  preload: false,
});

/** Class names that declare the five font variables; put them on the `.rg` root. */
export const rgFonts = [serif, sans, mono, hand, urdu].map((f) => f.variable).join(' ');
