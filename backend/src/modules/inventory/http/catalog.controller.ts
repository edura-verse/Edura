import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { CatalogService } from '../application/catalog.service.js';
import { InventoryReportsService } from '../application/reports.service.js';
import {
  itemBody,
  itemPatch,
  itemQuery,
  locationBody,
  locationPatch,
  name,
  pageQuery,
  settingsPatch,
  supplierBody,
  supplierPatch,
  uuid,
} from './schemas.js';

const withArchived = z.object({ archived: z.enum(['1', 'true']).optional() });

@RequireFeature('inventory')
@Controller('inventory')
export class CatalogController {
  constructor(
    @Inject(CatalogService) private readonly svc: CatalogService,
    @Inject(InventoryReportsService) private readonly reports: InventoryReportsService,
  ) {}

  @RequirePermission('inventory:read')
  @Get('dashboard')
  dashboard(@Auth() a: AuthContext) {
    return this.reports.dashboard(actorOf(a));
  }

  // ── categories ──
  @RequirePermission('inventory:read')
  @Get('categories')
  categories(@Auth() a: AuthContext) {
    return this.svc.categories(actorOf(a));
  }
  @RequirePermission('inventory:manage')
  @Post('categories')
  @HttpCode(201)
  addCategory(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.addCategory(actorOf(a), z.object({ name: name.max(80) }).parse(raw).name);
  }
  @RequirePermission('inventory:manage')
  @Patch('categories/:id')
  @HttpCode(204)
  async updateCategory(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateCategory(
      actorOf(a),
      uuid.parse(id),
      z
        .object({ name: name.max(80), archived: z.boolean() })
        .partial()
        .parse(raw),
    );
  }

  // ── items ──
  @RequirePermission('inventory:read')
  @Get('items')
  items(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = itemQuery.parse(q);
    return this.svc.items(actorOf(a), { ...f, ...pageQuery(q) });
  }
  @RequirePermission('inventory:read')
  @Get('items/:id')
  item(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.item(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('inventory:manage')
  @Post('items')
  @HttpCode(201)
  addItem(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.addItem(actorOf(a), itemBody.parse(raw));
  }
  @RequirePermission('inventory:manage')
  @Patch('items/:id')
  @HttpCode(204)
  async updateItem(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateItem(actorOf(a), uuid.parse(id), itemPatch.parse(raw));
  }

  // ── places ──
  @RequirePermission('inventory:read')
  @Get('locations')
  locations(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.locations(actorOf(a), Boolean(withArchived.parse(q).archived));
  }
  @RequirePermission('inventory:manage')
  @Post('locations')
  @HttpCode(201)
  addLocation(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.addLocation(actorOf(a), locationBody.parse(raw));
  }
  @RequirePermission('inventory:manage')
  @Patch('locations/:id')
  @HttpCode(204)
  async updateLocation(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateLocation(actorOf(a), uuid.parse(id), locationPatch.parse(raw));
  }

  // ── suppliers ──
  @RequirePermission('inventory:read')
  @Get('suppliers')
  suppliers(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.suppliers(actorOf(a), Boolean(withArchived.parse(q).archived));
  }
  @RequirePermission('inventory:manage')
  @Post('suppliers')
  @HttpCode(201)
  addSupplier(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.addSupplier(actorOf(a), supplierBody.parse(raw));
  }
  @RequirePermission('inventory:manage')
  @Patch('suppliers/:id')
  @HttpCode(204)
  async updateSupplier(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateSupplier(actorOf(a), uuid.parse(id), supplierPatch.parse(raw));
  }

  // ── settings ──
  @RequirePermission('inventory:read')
  @Get('settings')
  settings(@Auth() a: AuthContext) {
    return this.svc.settings(actorOf(a));
  }
  /** Institute-wide, so it needs the organization settings permission, not just inventory:manage. */
  @RequirePermission('settings:manage')
  @Put('settings')
  updateSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.updateSettings(actorOf(a), settingsPatch.parse(raw));
  }
}
