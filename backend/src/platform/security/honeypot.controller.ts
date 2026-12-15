import { Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Public } from '../authz/access.js';
import { type CanaryKind, SecurityService } from './security.service.js';

/**
 * Decoy routes (security spec, Layer 1). Nothing in Edura, the web app or the mobile app calls any of
 * these, so whoever does is scanning: the address is burned and banned, and the caller is handed a decoy
 * key that burns whoever later tries it on a real endpoint. They answer 200 after a short delay so a
 * scanner believes it found something and keeps wasting time. They return no data and touch no table.
 */
@Controller()
export class HoneypotController {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}

  private async decoy(req: FastifyRequest, kind: CanaryKind) {
    const token = this.security.honeypotHit(req.ip, req.url.split('?')[0] ?? '', kind);
    await this.security.decoyDelay();
    return { access_token: token, token_type: 'Bearer', expires_in: 3600, data: [] };
  }

  @Public()
  @Get('admin/backup')
  backup(@Req() req: FastifyRequest) {
    return this.decoy(req, 'mcp');
  }

  @Public()
  @Get('admin/users-export')
  usersExport(@Req() req: FastifyRequest) {
    return this.decoy(req, 'api_key');
  }

  @Public()
  @Get('debug/env')
  debugEnv(@Req() req: FastifyRequest) {
    return this.decoy(req, 'api_key');
  }

  @Public()
  @HttpCode(200)
  @Post('legacy/login')
  legacyLogin(@Req() req: FastifyRequest) {
    return this.decoy(req, 'mcp');
  }

  @Public()
  @HttpCode(200)
  @Post('oauth/token')
  oauthToken(@Req() req: FastifyRequest) {
    return this.decoy(req, 'mcp');
  }
}
