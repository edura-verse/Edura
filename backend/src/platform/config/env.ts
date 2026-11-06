import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Loopback by default so a dev API is never exposed to the network; containers set 0.0.0.0.
  HOST: z.string().default('127.0.0.1'),
  // How many reverse proxies sit in front (client IP is taken from X-Forwarded-For only that far).
  // 0 = trust none. Trusting more than really exist lets attackers spoof their IP past rate limits.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  DATABASE_SSL: z.enum(['disable', 'require']).default('disable'),
  RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().positive().default(600),
  RATE_LIMIT_USER_PER_MINUTE: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_TENANT_PER_MINUTE: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  // Deliberately no PLATFORM_DATABASE_URL: the tenant-facing API process never holds the
  // cross-tenant role. Only the seed/CLI scripts and a future separate platform service do.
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
  if (env.NODE_ENV === 'production') {
    if (!env.SESSION_COOKIE_NAME.startsWith('__Host-')) {
      throw new Error('SESSION_COOKIE_NAME must start with __Host- in production');
    }
    if (env.DATABASE_SSL !== 'require')
      throw new Error('DATABASE_SSL must be require in production');
    // These local-development values were once published in the repo: never accept them in production.
    if (env.APP_ENCRYPTION_KEY === 'ZGV2LW9ubHktZmFrZS1rZXktMzItYnl0ZXMtbG5nISE=')
      throw new Error('APP_ENCRYPTION_KEY is the public local-dev key; generate a real one');
    if (/:[^:@/]*_dev@/.test(env.DATABASE_URL))
      throw new Error('DATABASE_URL uses a public local-dev password; set a real one');
  }
  return env;
}
