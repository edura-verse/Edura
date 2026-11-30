import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';

/**
 * The MCP endpoint replays allowlisted GET routes in-process (fastify.inject). Those replays carry
 * this per-process secret, so only they may present an `mcp` key to AuthGuard: a key pasted into a
 * browser cookie or sent straight to the REST API never carries it and is refused.
 */
@Injectable()
export class McpGate {
  static readonly HEADER = 'x-edura-mcp';
  static readonly SCHOOL = 'x-edura-mcp-school';
  readonly secret = randomBytes(32).toString('hex');

  matches(v: unknown): boolean {
    if (typeof v !== 'string' || v.length !== this.secret.length) return false;
    return timingSafeEqual(Buffer.from(v), Buffer.from(this.secret));
  }
}
