import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { Public } from '../../../platform/authz/access.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';

/** Same shape as the institutions_slug_format database check. */
const CODE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

interface Brand {
  name: string;
  brandColor: string | null;
  logo: Buffer | null;
  logoType: string | null;
}

/**
 * A school's public face for its own web address (<code>.<SITE_DOMAIN>) and the app bar: display
 * name, colour and logo only. Nothing else about the school, and nothing about people. A school that
 * is not active looks exactly like one that does not exist.
 */
@Controller('branding')
export class BrandingController {
  constructor(@Inject(Db) private readonly db: Db) {}

  private async load(code: string): Promise<Brand> {
    if (!CODE.test(code)) throw new AppError('RESOURCE_NOT_FOUND');
    const [inst] = (
      await this.db.global((tx) =>
        tx.execute<{ id: string; legal_name: string }>(
          sql`select id, legal_name from institutions where slug = ${code} and status = 'active'`,
        ),
      )
    ).rows;
    if (!inst) throw new AppError('RESOURCE_NOT_FOUND');
    // institution_settings is tenant-only (RLS): read it inside that school's tenant.
    const [s] = (
      await this.db.withTenant({ tenantId: inst.id, campus: ALL_CAMPUSES }, (tx) =>
        tx.execute<{
          name: string | null;
          brand_color: string | null;
          logo: Buffer | null;
          logo_type: string | null;
        }>(
          sql`select display_name as name, brand_color, logo, logo_type from institution_settings`,
        ),
      )
    ).rows;
    const color = s?.brand_color ?? null;
    return {
      name: s?.name || inst.legal_name,
      brandColor: color && /^#[0-9a-f]{6}$/i.test(color) ? color : null,
      logo: s?.logo ?? null,
      logoType: s?.logo_type ?? null,
    };
  }

  @Public()
  @Get(':code')
  async get(@Param('code') code: string) {
    const b = await this.load(code);
    return { code, name: b.name, brandColor: b.brandColor, hasLogo: Boolean(b.logo && b.logoType) };
  }

  @Public()
  @Get(':code/logo')
  async logo(@Param('code') code: string, @Res({ passthrough: true }) reply: FastifyReply) {
    const b = await this.load(code);
    if (!b.logo || !b.logoType) throw new AppError('RESOURCE_NOT_FOUND');
    void reply
      .header('content-type', b.logoType)
      .header('cache-control', 'public, max-age=300')
      .header('x-content-type-options', 'nosniff');
    return b.logo;
  }
}
