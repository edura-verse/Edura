import { isIP } from 'node:net';
import { z } from 'zod';
import { FREE_TIER, parseModels } from '../ai/chain.js';

/** A line left empty in .env (`KEY=`) means "not set". */
const blank = (v: unknown) => (v === '' ? undefined : v);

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
  // Three-layer security (docs/superpowers/specs/2026-12-15-three-layer-security-design.md).
  // off = nothing scored; watch = scored, logged and stored but nobody is ever slowed, refused or
  // locked; on = enforced. Production stays on `watch` until trusted devices exist, because the
  // account cooldown is only safe once a known device can bypass it.
  SECURITY_MODE: z.enum(['off', 'watch', 'on']).default('watch'),
  // How many failed answers the tarpit may hold open at once; beyond it a failure is answered
  // immediately, so the trap cannot exhaust our own sockets.
  TARPIT_MAX_HELD: z.coerce.number().int().min(0).default(200),
  // Staff, administrators, teachers and Owners must use two-step verification from this date
  // (ISO date, e.g. 2027-01-15). Unset = the old rule only (a role flagged requires_mfa).
  MFA_STAFF_ENFORCED_FROM: z.preprocess(
    blank,
    z.string().datetime({ offset: true }).or(z.string().date()).optional(),
  ),
  DATABASE_URL: z.string().min(1),
  // Deliberately no PLATFORM_DATABASE_URL: the tenant-facing API process never holds the
  // cross-tenant role. Only the seed/CLI scripts and a future separate platform service do.
  // 32 random bytes, base64. Encrypts MFA secrets (and later provider credentials) at rest.
  APP_ENCRYPTION_KEY: z.string().min(1),
  SESSION_COOKIE_NAME: z.string().min(1).default('edura_session'),
  // Optional shared cache (Redis or Valkey), e.g. redis://:password@redis:6379 or rediss:// for TLS.
  // Unset = every API process keeps its own in-process cache (tests, local dev, a single node).
  // Only an accelerator: if it is down, requests are answered from the database. It holds display
  // names, permissions and plans for a few seconds, so treat it like the database: a private
  // network, and in production a password (required) and rediss:// when it is on another host.
  REDIS_URL: z.preprocess(
    blank,
    z
      .string()
      .url()
      .refine((u) => /^rediss?:\/\//.test(u), 'REDIS_URL must start with redis:// or rediss://')
      .optional(),
  ),
  // Uploaded files (quiz images and audio, lesson media). With the R2 keys set, files go to
  // Cloudflare R2; without them, development uses a local folder and production refuses uploads.
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  R2_BUCKET: z.string().min(1).default('edura-files'),
  /** Meeting recordings (spec 2026-12-09): browsers upload to and play from this bucket directly. */
  R2_RECORDINGS_BUCKET: z.string().min(1).default('edura-recordings'),
  /** Overrides https://<account>.r2.cloudflarestorage.com (tests point it at a local server). */
  R2_ENDPOINT: z.string().url().optional(),
  STORAGE_LOCAL_DIR: z.string().default('.data/files'),
  // Face check-in models (backend/scripts/fetch-face-models.mjs). `fake` is for tests only.
  FACE_MODELS_DIR: z.string().default('models'),
  FACE_ENGINE: z.enum(['onnx', 'fake']).default('onnx'),
  // The webhook sender (modules/integrations). Tests turn it off and drive it by hand.
  WEBHOOK_WORKER: z.enum(['on', 'off']).default('on'),
  // The background job runner (platform/jobs). The worker service runs it in production; the API runs
  // it only where there is no worker (development). Tests turn it off and drive it by hand.
  JOBS_WORKER: z.enum(['on', 'off']).default('on'), // os-s1
  // 32 random bytes, base64: encrypts each institute's provider credentials (platform/secrets).
  // Optional at boot; storing a credential without it is refused in production, dev uses a labelled dev key.
  PROVIDER_SECRETS_KEY: z.preprocess(blank, z.string().min(40).max(64).optional()), // os-s1
  // The language model behind Rahbar and any later AI feature (platform/ai). `off` = no call ever
  // leaves the server and every feature uses its own non-AI path; this is also the kill switch.
  AI_PROVIDER: z.enum(['off', 'bedrock', 'gemini']).default('off'),
  // Google AI Studio API key for the Gemini API (free tier). Backend only: never in the web app or Git.
  GEMINI_API_KEY: z.preprocess(blank, z.string().min(20).optional()),
  // Resend (platform/email): sends the codes students and parents use to confirm their email.
  // Backend only. MAIL_FROM must be on a domain verified in Resend to reach anyone but the account owner.
  RESEND_API_KEY: z.preprocess(blank, z.string().min(10).optional()),
  MAIL_FROM: z.preprocess(blank, z.string().optional()),
  // Codes on WhatsApp as another way to do the first sign-in step (platform/whatsapp/codes.ts).
  // off = not offered. gateway = OpenWA-OTP (free, unofficial). meta = WhatsApp Cloud API.
  // log = print the code instead of sending (development only).
  WHATSAPP_CODES: z.enum(['off', 'log', 'gateway', 'meta']).default('off'),
  WHATSAPP_GATEWAY_URL: z.preprocess(blank, z.string().url().optional()),
  WHATSAPP_GATEWAY_KEY: z.preprocess(blank, z.string().min(20).optional()),
  WHATSAPP_CODE_PHONE_NUMBER_ID: z.preprocess(blank, z.string().optional()),
  WHATSAPP_CODE_ACCESS_TOKEN: z.preprocess(blank, z.string().min(20).optional()),
  WHATSAPP_CODE_TEMPLATE: z.preprocess(blank, z.string().optional()),
  WHATSAPP_CODE_TEMPLATE_LANG: z.preprocess(blank, z.string().default('en_US')),
  // Students and parents (username sign-in) confirm an email before using Edura (spec 2026-12-15 §2.3).
  // Tests turn it off and the suites that test it turn it on.
  CONTACT_EMAIL_GATE: z.enum(['on', 'off']).default('on'),
  // An organization's owner confirms their email with a code at registration. Its own switch, so
  // turning the step above off does not drop this one. No code is asked when email cannot be sent.
  SIGNUP_EMAIL_CODE: z.enum(['on', 'off']).default('on'),
  // The Gemini models tried in this order; when one is full the next answers at once (platform/ai/chain).
  // "id, id@perMinute/perDay"; unset = every free-tier model (FREE_TIER in chain.ts).
  AI_MODELS: z.preprocess(blank, z.string().optional()).transform((v, ctx) => {
    try {
      return v === undefined ? FREE_TIER : parseModels(v);
    } catch (e) {
      ctx.addIssue({ code: 'custom', message: (e as Error).message });
      return z.NEVER;
    }
  }),
  // Amazon Bedrock API key (AWS's own variable name). Backend only: never in the web app or Git.
  AWS_BEARER_TOKEN_BEDROCK: z.preprocess(blank, z.string().min(20).optional()),
  AWS_BEDROCK_REGION: z
    .string()
    .regex(/^[a-z]{2}(-[a-z]+)+-\d$/)
    .default('ap-southeast-2'),
  // Any Bedrock text model or inference profile id. Changing model is changing this line.
  AI_MODEL: z.string().min(1).default('amazon.nova-lite-v1:0'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(6000),
  /** Ceiling on the answer length of any single call. */
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(300),
  // Estimated spend (list prices) after which no more calls are made until the next UTC day/month.
  AI_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(1),
  AI_MONTHLY_BUDGET_USD: z.coerce.number().nonnegative().default(10),
  /** Calls to the provider per minute across all of Edura: stops a runaway loop or a flood. */
  AI_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(120),
  // os-s9: AI teacher suite (modules/ai-tools). Generations are long answers, so they have their own
  // output ceiling and timeout; Rahbar keeps AI_MAX_OUTPUT_TOKENS (300) and AI_TIMEOUT_MS.
  AI_GENERATION_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(3000),
  AI_GENERATION_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  /** Platform ceiling of AI generations per institute per month (an institute may set it lower). */
  AI_TENANT_MONTHLY_QUOTA: z.coerce.number().int().nonnegative().default(300),
  /** Generations one person may start per minute. */
  AI_USER_PER_MINUTE: z.coerce.number().int().positive().default(6),
  // "input,output" in USD per million tokens, for a model whose price the code does not know.
  AI_PRICE_USD_PER_MTOK: z.preprocess(
    blank,
    z
      .string()
      .regex(/^\d+(\.\d+)?,\d+(\.\d+)?$/)
      .transform((v) => v.split(',').map(Number) as [number, number])
      .optional(),
  ),
  // Live Meetings video (Cloudflare Realtime SFU). Backend only. Unset = meetings without video.
  CF_REALTIME_APP_ID: z.preprocess(
    blank,
    z
      .string()
      .regex(/^[A-Za-z0-9]{16,64}$/)
      .optional(),
  ),
  CF_REALTIME_APP_SECRET: z.preprocess(blank, z.string().min(20).optional()),
  // Optional Cloudflare TURN key, for students on networks that block UDP.
  CF_TURN_KEY_ID: z.preprocess(
    blank,
    z
      .string()
      .regex(/^[A-Za-z0-9]{16,64}$/)
      .optional(),
  ),
  CF_TURN_KEY_SECRET: z.preprocess(blank, z.string().min(20).optional()),
  // The product domain (edura.com, edura.ai, ...): <school-code>.<SITE_DOMAIN> is a school's own
  // address. Empty = school addresses off. Filled by up.sh from /edura/site-url on Domain day.
  SITE_DOMAIN: z.preprocess(
    blank,
    z
      .string()
      .regex(/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$|^localhost$/)
      .optional(),
  ),
  // Switches own domains on, and is where one points: its owner adds a CNAME edura.<their domain> ->
  // this name. Deliberately NOT defaulted to SITE_DOMAIN: setting SITE_DOMAIN alone (Domain day) must
  // not promise own domains before there are certificates and tunnel routes for them (see
  // infra-architecture.md, item 7). Unset = off, and the Branding tab says so.
  CUSTOM_DOMAIN_TARGET: z.preprocess(
    blank,
    z
      .string()
      .regex(/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$|^localhost$/)
      .optional(),
  ),
  // os-s5: Cloudflare Turnstile on the public enquiry form. Both unset = no check (honeypot and rate
  // limits still apply). The site key is public (the page loads the widget with it); the secret is
  // backend only. Setting one without the other is refused at boot.
  TURNSTILE_SITE_KEY: z.preprocess(blank, z.string().min(8).max(100).optional()),
  TURNSTILE_SECRET_KEY: z.preprocess(blank, z.string().min(8).max(200).optional()),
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
  if (env.AI_PROVIDER === 'bedrock' && !env.AWS_BEARER_TOKEN_BEDROCK)
    throw new Error('AI_PROVIDER=bedrock needs AWS_BEARER_TOKEN_BEDROCK (a Bedrock API key)');
  if (Boolean(env.TURNSTILE_SITE_KEY) !== Boolean(env.TURNSTILE_SECRET_KEY))
    throw new Error('TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be set together'); // os-s5
  if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY)
    throw new Error('AI_PROVIDER=gemini needs GEMINI_API_KEY (an API key from Google AI Studio)');
  if (env.NODE_ENV === 'production') {
    if (!env.SESSION_COOKIE_NAME.startsWith('__Host-')) {
      throw new Error('SESSION_COOKIE_NAME must start with __Host- in production');
    }
    if (env.DATABASE_SSL !== 'require')
      throw new Error('DATABASE_SSL must be require in production');
    // These local-development values were once published in the repo: never accept them in production.
    if (env.APP_ENCRYPTION_KEY === 'ZGV2LW9ubHktZmFrZS1rZXktMzItYnl0ZXMtbG5nISE=')
      throw new Error('APP_ENCRYPTION_KEY is the public local-dev key; generate a real one');
    if (env.FACE_ENGINE === 'fake') throw new Error('FACE_ENGINE=fake is for tests only');
    // The cache holds display names, permissions and plans for a few seconds: guard it like data.
    if (env.REDIS_URL && !new URL(env.REDIS_URL).password)
      throw new Error(
        'REDIS_URL must include a password in production (redis://:password@host:6379)',
      );
    if (process.env.EDURA_DEMO_APPROVALS === 'on')
      // os-s1
      throw new Error('EDURA_DEMO_APPROVALS=on is for development and tests only');
    if (/:[^:@/]*_dev@/.test(env.DATABASE_URL))
      throw new Error('DATABASE_URL uses a public local-dev password; set a real one');
  }
  return env;
}
