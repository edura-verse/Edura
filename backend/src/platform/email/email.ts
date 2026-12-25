// Email (spec 2026-11-06-email-otp-password-reset-design.md §3): Resend's REST API with the
// built-in fetch, no SDK. The key lives only in the backend environment and is never logged.

export interface EmailPort {
  send(m: { to: string; subject: string; text: string }): Promise<void>;
}

/**
 * RESEND_API_KEY set: real email. Not set: in development the message is printed (so the flow can
 * be used locally); in production there is no fallback at all.
 */
export function createEmail(env: {
  NODE_ENV: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
}): EmailPort {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) {
    if (env.NODE_ENV === 'production') throw new Error('RESEND_API_KEY is required in production');
    return {
      async send(m) {
        console.warn(
          `\n[email, not sent: no RESEND_API_KEY] to ${m.to}\n${m.subject}\n${m.text}\n`,
        );
      },
    };
  }
  // Resend's test sender reaches only the Resend account owner's own address; a verified domain
  // (MAIL_FROM on it) is needed to email anyone else.
  const from = env.MAIL_FROM?.trim() || 'Edura <onboarding@resend.dev>';
  return {
    async send(m) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`email not sent: Resend answered ${res.status}`);
    },
  };
}

/** Whether this server can send email at all: in production only with a Resend key. */
export function canSendEmail(env: { NODE_ENV: string; RESEND_API_KEY?: string }): boolean {
  return env.NODE_ENV !== 'production' || Boolean(env.RESEND_API_KEY);
}

/** Whether username accounts must confirm an email: never in production before email can be sent. */
export function contactEmailGateOn(env: {
  NODE_ENV: string;
  RESEND_API_KEY?: string;
  CONTACT_EMAIL_GATE: 'on' | 'off';
}): boolean {
  return env.CONTACT_EMAIL_GATE === 'on' && canSendEmail(env);
}
