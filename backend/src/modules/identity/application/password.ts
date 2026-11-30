import { randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

// argon2id (library default), 46 MiB x 2 passes: above OWASP's minimum (19 MiB x 2). Hashing runs on
// libuv's 4 threads, so at most ~184 MiB is in use at once on the 2 GiB host. Old hashes still verify
// (their parameters are stored in the hash) and upgrade on the next password change.
// ponytail: no rehash-on-login; add if you want every account upgraded without waiting.
const OPTIONS = { memoryCost: 47_104, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string): Promise<string> => hash(password, OPTIONS);

// Adding people (one at a time or by import) hashes through this gate: at most 2 of libuv's 4
// threads, so sign-ins (verifyPassword) always keep a free lane.
// ponytail: in-process gate for a single API node; a shared queue if the API ever runs on several.
const BULK_LANES = 2;
let bulkBusy = 0;
const bulkQueue: (() => void)[] = [];
export async function hashPasswordBulk(password: string): Promise<string> {
  if (bulkBusy < BULK_LANES) bulkBusy++;
  else await new Promise<void>((r) => bulkQueue.push(r)); // a finishing hash hands over its lane
  try {
    return await hashPassword(password);
  } finally {
    const next = bulkQueue.shift();
    if (next) next();
    else bulkBusy--;
  }
}

export const verifyPassword = (passwordHash: string, password: string): Promise<boolean> =>
  verify(passwordHash, password).catch(() => false);

let dummy: Promise<string> | undefined;
/** Verified against when the user does not exist, so timing does not reveal account existence. */
export const dummyHash = (): Promise<string> => {
  dummy ??= hashPassword('not-a-real-password');
  return dummy;
};

/** Length is what matters (NIST SP 800-63B): no composition rules, but no short or absurd passwords. */
export function assertPasswordPolicy(password: string, email?: string): void {
  const len = [...password].length;
  if (len < 10) throw new Error('password must be at least 10 characters');
  if (len > 256) throw new Error('password must be at most 256 characters');
  if (email && password.toLowerCase() === email.toLowerCase()) {
    throw new Error('password must not equal the email address');
  }
}

// No 0/O/1/l/I: temporary passwords are read aloud and copied by hand.
const TEMP_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
/** 12 random characters in three groups, e.g. "k7mq-x4vt-9bnh" (about 60 bits). Shown once. */
export function generateTempPassword(): string {
  const pick = () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
  return [0, 1, 2].map(() => Array.from({ length: 4 }, pick).join('')).join('-');
}
