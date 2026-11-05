import { hash, verify } from '@node-rs/argon2';

// argon2id (library default) at OWASP's minimum parameters; raise after measuring prod hardware.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string): Promise<string> => hash(password, OPTIONS);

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
