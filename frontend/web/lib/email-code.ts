/** Helpers for the screens that ask for a 6-digit code (confirm email or number, sign-up). */

/** Seconds between two codes (the backend's cooldown). */
export const RESEND_WAIT_S = 30;
/** How long a code works (the backend's TTL). */
const CODE_LIFE_MS = 10 * 60_000;

/** "482 913" or "482-913", pasted from an email, is the code 482913. */
export const digits = (raw: string) => raw.replace(/\D/g, '').slice(0, 6);

export const waitText = (s: number) => (s < 120 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`);

export interface SentCode {
  email: string;
  /** The number typed beside the email, where the screen asks for both. */
  phone?: string;
  /** Set when the code went to the number on WhatsApp, not to the email. */
  channel?: 'whatsapp';
  /** One of two codes (first sign-in), so the screens stay numbered after a reload. */
  two?: boolean;
  /** When it was sent (ms). */
  at: number;
}

/**
 * Remembered for this tab only, so Back or a reload returns to the code box. Only the address, the number and
 * the time are kept, never the code. Families share devices: give each account its own key.
 */
export function rememberCode(key: string, sent: SentCode | null) {
  try {
    if (sent) sessionStorage.setItem(`edura-code:${key}`, JSON.stringify(sent));
    else sessionStorage.removeItem(`edura-code:${key}`);
  } catch {
    // Storage blocked: the screen still works, it just forgets on reload.
  }
}

/** The code still waiting to be entered, if it has not expired. */
export function liveCode(key: string, now = Date.now()): SentCode | null {
  try {
    const sent = JSON.parse(
      sessionStorage.getItem(`edura-code:${key}`) ?? 'null',
    ) as SentCode | null;
    return sent && now - sent.at < CODE_LIFE_MS ? sent : null;
  } catch {
    return null;
  }
}
