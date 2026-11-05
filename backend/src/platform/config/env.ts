import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  PLATFORM_DATABASE_URL: z.string().min(1).optional(),
  // 32 random bytes, base64. Encrypts MFA secrets (and later provider credentials) at rest.
  APP_ENCRYPTION_KEY: z.string().min(1),
  SESSION_COOKIE_NAME: z.string().min(1).default('edura_session'),
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const env = schema.parse(source);
  if (env.NODE_ENV === 'production' && !env.SESSION_COOKIE_NAME.startsWith('__Host-')) {
    throw new Error('SESSION_COOKIE_NAME must start with __Host- in production');
  }
  return env;
}
