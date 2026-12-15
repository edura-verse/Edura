/** Pakistani IBANs are 24 characters: PK, 2 check digits, a 4-letter bank code, 16 letters or digits. */
export function normalizeIban(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/** The ISO 13616 mod-97 check, so a mistyped digit is caught when the profile is saved, not at the bank. */
export function validIban(iban: string): boolean {
  if (!/^PK\d{2}[A-Z]{4}[A-Z0-9]{16}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

/** "PK36••••••••••••••••1234": enough for a person to recognise their own account. */
export const maskIban = (iban: string | null): string | null =>
  iban ? `${iban.slice(0, 4)}${'•'.repeat(Math.max(0, iban.length - 8))}${iban.slice(-4)}` : null;
