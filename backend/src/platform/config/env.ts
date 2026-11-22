import { isIP } from 'node:net';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Loopback by default so a dev API is never exposed to the network; containers set 0.0.0.0.
  HOST: z.string().default('127.0.0.1'),
  // Addresses (IPs or CIDRs) of the reverse proxies allowed to tell the API the client's IP via
  // X-Forwarded-For: in practice the web app, which forwards every visitor's real address. Empty =
  // trust none (direct callers). Never list an address that untrusted clients can connect from:
  // they could then spoof their IP past the rate limits. Local web app on this host: 127.0.0.1,::1
  TRUSTED_PROXIES: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .refine(
      (list) =>
        list.every((a) => {
          const [ip, bits, extra] = a.split('/');
          return (
            extra === undefined &&
            isIP(ip ?? '') !== 0 &&
            (bits === undefined || /^\d{1,3}$/.test(bits))
          );
        }),
      'TRUSTED_PROXIES must be a comma-separated list of IP addresses or CIDR ranges',
    ),
  DATABASE_SSL: z.enum(['disable', 'require']).default('disable'),
  RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().positive().default(600),
  RATE_LIMIT_USER_PER_MINUTE: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_TENANT_PER_MINUTE: z.coerce.number().int().positive().default(3000),
  // Changes (POST/PUT/PATCH/DELETE) per signed-in person: far below reads, against scripted abuse.
  RATE_LIMIT_USER_WRITES_PER_MINUTE: z.coerce.number().int().positive().default(60),
  DATABASE_URL: z.string().min(1),
  // Deliberately no PLATFORM_DATABASE_URL: the tenant-facing API process never holds the
  // cross-tenant role. Only the seed/CLI scripts and a future separate platform service do.
  // 32 random bytes, base64. Encrypts MFA secrets (and later provider credentials) at rest.
  APP_ENCRYPTION_KEY: z.string().min(1),
  SESSION_COOKIE_NAME: z.string().min(1).default('edura_session'),
  // Uploaded files (quiz images and audio, lesson media). With the R2 keys set, files go to
  // Cloudflare R2; without them, development uses a local folder and production refuses uploads.
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  R2_BUCKET: z.string().min(1).default('edura-files'),
  /** Overrides https://<account>.r2.cloudflarestorage.com (tests point it at a local server). */
  R2_ENDPOINT: z.string().url().optional(),
  STORAGE_LOCAL_DIR: z.string().default('.data/files'),
  /** Per organization. */
  STORAGE_QUOTA_MB: z.coerce.number().int().positive().default(500),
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
