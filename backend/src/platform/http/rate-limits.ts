import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { RateLimiter } from './rate-limit.js';

const MINUTE = 60_000;
const QUARTER_HOUR = 15 * MINUTE;

/**
 * Every limiter in one place (OWASP: limit by IP, user and tenant, and tighten credential endpoints).
 *  - ip / user / tenant: broad abuse and noisy-neighbour control on every request
 *  - userWrites: changes per person, much tighter than reads
 *  - login*:  credential and one-time-code guessing
 *  - mfaConfirm: enrolment code guessing
 */
@Injectable()
export class RateLimits {
  readonly ip: RateLimiter;
  readonly user: RateLimiter;
  readonly tenant: RateLimiter;
  readonly userWrites: RateLimiter;
  readonly loginIdentity = new RateLimiter(10, QUARTER_HOUR);
  readonly loginIp = new RateLimiter(60, QUARTER_HOUR);
  readonly mfaConfirm = new RateLimiter(10, QUARTER_HOUR);
  /** One contact-email code per account every 30 seconds (per account, so siblings never wait). */
  readonly contactCode = new RateLimiter(1, 30_000);
  /** Assistant questions per person: generous for chatting, tight against scraping through it. */
  readonly assistant = new RateLimiter(30, MINUTE);
  /** Public organization sign-up: few per IP per hour (each creates a tenant). */
  readonly signupIp = new RateLimiter(5, 4 * QUARTER_HOUR);
  /** Sign-up email codes sent from one address (each email is also capped by OTP_LIMITS). */
  readonly signupCodeIp = new RateLimiter(10, 4 * QUARTER_HOUR);
  /** One sign-up code per email address every 30 seconds (the resend button waits the same). */
  readonly signupCodeEmail = new RateLimiter(1, 30_000);
  /** Live meeting changes per person (whiteboard, chat, video signalling); reads are still `user`. */
  readonly liveWrites = new RateLimiter(240, MINUTE);
  /** Chat file and voice-message uploads per person. */
  readonly chatUploads = new RateLimiter(30, MINUTE);
  /** MCP tool calls per AI app connection. */
  readonly mcp = new RateLimiter(30, MINUTE);
  /** Public API calls per API key (an organization's own systems syncing data). */
  readonly publicApi = new RateLimiter(600, MINUTE);
  /** New AI app keys per person (each needs the password). */
  readonly mcpCreate = new RateLimiter(10, QUARTER_HOUR);
  /** Face check-in and enrolment attempts per person (face matching costs CPU). */
  readonly faceCheckIn = new RateLimiter(10, 4 * QUARTER_HOUR);

  constructor(@Inject(ENV) env: Env) {
    this.ip = new RateLimiter(env.RATE_LIMIT_IP_PER_MINUTE, MINUTE);
    this.user = new RateLimiter(env.RATE_LIMIT_USER_PER_MINUTE, MINUTE);
    this.tenant = new RateLimiter(env.RATE_LIMIT_TENANT_PER_MINUTE, MINUTE);
    this.userWrites = new RateLimiter(env.RATE_LIMIT_USER_WRITES_PER_MINUTE, MINUTE);
  }
}
