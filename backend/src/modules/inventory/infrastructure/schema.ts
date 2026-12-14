import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';
import { requisitions } from '../../requisitions/infrastructure/schema.js';

/** One row per institute: how its store behaves. Created on first use. */
export const inventorySettings = pgTable(
  'inventory_settings',
  {
    institutionId: tenantCol(),
    /** true = an issue may take stock below zero (the level goes negative and shows red). */
    allowNegativeStock: boolean('allow_negative_stock').notNull().default(false),
    /** A purchase order at or above this amount needs approval (paisa). NULL = no purchase order does. */
    poApprovalThresholdMinor: integer('po_approval_threshold_minor'),
    /** Asset tags read PREFIX-000123. Changing it only affects tags made afterwards. */
    assetTagPrefix: text('asset_tag_prefix').notNull().default('AST'),
    lowStockAlerts: boolean('low_stock_alerts').notNull().default(true),
    /** The day the daily low-stock notice was last sent, so a re-run the same day sends nothing. */
    lastAlertOn: date('last_alert_on'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId] }),
    check(
      'inventory_settings_threshold',
      sql`${t.poApprovalThresholdMinor} is null or ${t.poApprovalThresholdMinor} >= 0`,
    ),
    check('inventory_settings_prefix', sql`${t.assetTagPrefix} ~ '^[A-Z0-9]{2,8}$'`),
  ],
);

/** Institute-wide gap-free sequences (asset tags, PO and receipt numbers), bumped inside the writing transaction. */
export const inventoryCounters = pgTable(
  'inventory_counters',
  {
    institutionId: tenantCol(),
    key: text('key').notNull(),
    next: integer('next').notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.key] }),
    check('inventory_counters_key', sql`${t.key} in ('asset_tag', 'po', 'grn')`),
  ],
);

export const inventoryCategories = pgTable(
  'inventory_categories',
  {
    institutionId: tenantCol(),
    id: idCol(),
    name: text('name').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('inventory_categories_tenant_id_key').on(t.institutionId, t.id),
    uniqueIndex('inventory_categories_name_key').on(t.institutionId, sql`lower(${t.name})`),
    check('inventory_categories_name', sql`length(${t.name}) between 1 and 80`),
  ],
);

export const inventoryItems = pgTable(
  'inventory_items',
  {
    institutionId: tenantCol(),
    id: idCol(),
    categoryId: uuid('category_id'),
    name: text('name').notNull(),
    sku: text('sku'),
    /** consumable = counted in stock_levels; asset = one `assets` row per unit, with a tag. */
    kind: text('kind').notNull().default('consumable'),
    unit: text('unit').notNull().default('pcs'),
    /** At or below this the item shows as low stock (0 = never). */
    reorderLevel: integer('reorder_level').notNull().default(0),
    /** Used when nothing was ever received (a starting price); receipts set the real average. */
    unitCostMinor: integer('unit_cost_minor').notNull().default(0),
    /** Assets only: straight-line depreciation inputs. */
    usefulLifeMonths: smallint('useful_life_months'),
    salvageMinor: integer('salvage_minor').notNull().default(0),
    notes: text('notes'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('inventory_items_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.categoryId, inventoryCategories),
    uniqueIndex('inventory_items_sku_key')
      .on(t.institutionId, sql`lower(${t.sku})`)
      .where(sql`${t.sku} is not null`),
    index('inventory_items_name_idx').on(t.institutionId, sql`lower(${t.name})`),
    check('inventory_items_kind', sql`${t.kind} in ('consumable', 'asset')`),
    check('inventory_items_name', sql`length(${t.name}) between 1 and 120`),
    check('inventory_items_reorder', sql`${t.reorderLevel} >= 0`),
    check('inventory_items_cost', sql`${t.unitCostMinor} >= 0 and ${t.salvageMinor} >= 0`),
    check(
      'inventory_items_life',
      sql`${t.usefulLifeMonths} is null or ${t.usefulLifeMonths} between 1 and 600`,
    ),
  ],
);

/** A place stock is kept or an asset is stored, inside one campus. */
export const stockLocations = pgTable(
  'stock_locations',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('store'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('stock_locations_tenant_id_key').on(t.institutionId, t.id),
    uniqueIndex('stock_locations_name_key').on(t.institutionId, t.campusId, sql`lower(${t.name})`),
    check(
      'stock_locations_kind',
      sql`${t.kind} in ('store', 'lab', 'office', 'classroom', 'other')`,
    ),
    check('stock_locations_name', sql`length(${t.name}) between 1 and 80`),
  ],
);

/**
 * How much of a consumable is at a location. Written only in the transaction that appends the
 * matching stock_movements row, so qty always equals the sum of that item's movements there.
 * `allow_negative` is copied from the institute setting when the row is made (and flipped for all
 * rows when the setting changes): the CHECK below is the backstop under the service's own guard.
 */
export const stockLevels = pgTable(
  'stock_levels',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    itemId: uuid('item_id').notNull(),
    locationId: uuid('location_id').notNull(),
    qty: integer('qty').notNull().default(0),
    allowNegative: boolean('allow_negative').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.itemId, t.locationId] }),
    tenantFk(t, t.itemId, inventoryItems),
    tenantFk(t, t.locationId, stockLocations),
    check('stock_levels_non_negative', sql`${t.qty} >= 0 or ${t.allowNegative}`),
    index('stock_levels_location_idx').on(t.locationId),
  ],
);

/**
 * Every change to stock, forever (REVOKE UPDATE, DELETE in the migration). `qty_delta` is signed:
 * receipts and transfer-ins add, issues, transfer-outs and write-offs take away, adjustments
 * (stock counts) either. A correction is a new reversing row.
 */
export const stockMovements = pgTable(
  'stock_movements',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    kind: text('kind').notNull(),
    itemId: uuid('item_id').notNull(),
    locationId: uuid('location_id').notNull(),
    qtyDelta: integer('qty_delta').notNull(),
    /** What one unit was worth at the time (paisa): the receipt price, or the average cost when issued. */
    unitCostMinor: integer('unit_cost_minor').notNull().default(0),
    /** po | grn | write_off | count | requisition | manual: what caused it. */
    refKind: text('ref_kind'),
    refId: uuid('ref_id'),
    /** Both legs of one transfer share this id. */
    transferId: uuid('transfer_id'),
    note: text('note'),
    idempotencyKey: text('idempotency_key'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.itemId, inventoryItems),
    tenantFk(t, t.locationId, stockLocations),
    memberFk(t, t.createdBy),
    unique('stock_movements_idempotency_key').on(t.institutionId, t.idempotencyKey),
    index('stock_movements_item_idx').on(t.itemId, t.createdAt),
    index('stock_movements_location_idx').on(t.locationId, t.createdAt),
    index('stock_movements_transfer_idx').on(t.transferId).where(sql`${t.transferId} is not null`),
    check(
      'stock_movements_kind',
      sql`${t.kind} in ('receipt', 'issue', 'transfer_out', 'transfer_in', 'adjustment', 'write_off')`,
    ),
    check(
      'stock_movements_sign',
      sql`${t.qtyDelta} <> 0 and (
        (${t.kind} in ('receipt', 'transfer_in') and ${t.qtyDelta} > 0)
        or (${t.kind} in ('issue', 'transfer_out', 'write_off') and ${t.qtyDelta} < 0)
        or ${t.kind} = 'adjustment')`,
    ),
    check('stock_movements_cost', sql`${t.unitCostMinor} >= 0`),
  ],
);

export const suppliers = pgTable(
  'suppliers',
  {
    institutionId: tenantCol(),
    id: idCol(),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    notes: text('notes'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('suppliers_tenant_id_key').on(t.institutionId, t.id),
    uniqueIndex('suppliers_name_key').on(t.institutionId, sql`lower(${t.name})`),
    check('suppliers_name', sql`length(${t.name}) between 1 and 120`),
  ],
);

/** draft -> (pending_approval ->) approved -> ordered -> partially_received -> received; or rejected / cancelled. */
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    poNo: text('po_no').notNull(),
    supplierId: uuid('supplier_id').notNull(),
    requisitionId: uuid('requisition_id'),
    /** Where the goods are expected; the Receive Stock page starts from it. */
    deliverToLocationId: uuid('deliver_to_location_id'),
    status: text('status').notNull().default('draft'),
    expectedOn: date('expected_on'),
    notes: text('notes'),
    idempotencyKey: text('idempotency_key'),
    createdBy: uuid('created_by').notNull(),
    orderedAt: timestamp('ordered_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('purchase_orders_tenant_id_key').on(t.institutionId, t.id),
    unique('purchase_orders_no_key').on(t.institutionId, t.poNo),
    unique('purchase_orders_idempotency_key').on(t.institutionId, t.idempotencyKey),
    tenantFk(t, t.supplierId, suppliers),
    tenantFk(t, t.deliverToLocationId, stockLocations),
    foreignKey({
      columns: [t.institutionId, t.requisitionId],
      foreignColumns: [requisitions.institutionId, requisitions.id],
    }),
    memberFk(t, t.createdBy),
    index('purchase_orders_status_idx').on(t.institutionId, t.status),
    index('purchase_orders_requisition_idx')
      .on(t.requisitionId)
      .where(sql`${t.requisitionId} is not null`),
    check(
      'purchase_orders_status',
      sql`${t.status} in ('draft', 'pending_approval', 'approved', 'rejected', 'ordered', 'partially_received', 'received', 'cancelled')`,
    ),
  ],
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    poId: uuid('po_id').notNull(),
    itemId: uuid('item_id').notNull(),
    qty: integer('qty').notNull(),
    unitCostMinor: integer('unit_cost_minor').notNull(),
    receivedQty: integer('received_qty').notNull().default(0),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('purchase_order_lines_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.poId, purchaseOrders),
    tenantFk(t, t.itemId, inventoryItems),
    unique('purchase_order_lines_item_key').on(t.poId, t.itemId),
    index('purchase_order_lines_po_idx').on(t.poId),
    check('purchase_order_lines_qty', sql`${t.qty} between 1 and 1000000`),
    check('purchase_order_lines_cost', sql`${t.unitCostMinor} >= 0`),
    check('purchase_order_lines_received', sql`${t.receivedQty} between 0 and ${t.qty}`),
  ],
);

/** Goods that arrived (insert-only). With a PO it tops up that PO's lines; without one it is opening stock or a gift. */
export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    grnNo: text('grn_no').notNull(),
    poId: uuid('po_id'),
    supplierId: uuid('supplier_id'),
    locationId: uuid('location_id').notNull(),
    receivedOn: date('received_on').notNull(),
    note: text('note'),
    idempotencyKey: text('idempotency_key'),
    receivedBy: uuid('received_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('goods_receipts_tenant_id_key').on(t.institutionId, t.id),
    unique('goods_receipts_no_key').on(t.institutionId, t.grnNo),
    unique('goods_receipts_idempotency_key').on(t.institutionId, t.idempotencyKey),
    tenantFk(t, t.poId, purchaseOrders),
    tenantFk(t, t.supplierId, suppliers),
    tenantFk(t, t.locationId, stockLocations),
    memberFk(t, t.receivedBy),
    index('goods_receipts_po_idx').on(t.poId),
  ],
);

export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    grnId: uuid('grn_id').notNull(),
    poLineId: uuid('po_line_id'),
    itemId: uuid('item_id').notNull(),
    qty: integer('qty').notNull(),
    unitCostMinor: integer('unit_cost_minor').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('goods_receipt_lines_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.grnId, goodsReceipts),
    tenantFk(t, t.poLineId, purchaseOrderLines),
    tenantFk(t, t.itemId, inventoryItems),
    index('goods_receipt_lines_grn_idx').on(t.grnId),
    check('goods_receipt_lines_qty', sql`${t.qty} between 1 and 1000000`),
    check('goods_receipt_lines_cost', sql`${t.unitCostMinor} >= 0`),
  ],
);

/** One physical thing with a tag. Where it is and who has it are kept here for fast lists; asset_assignments is the history. */
export const assets = pgTable(
  'assets',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    tagNo: text('tag_no').notNull(),
    itemId: uuid('item_id').notNull(),
    serialNo: text('serial_no'),
    purchaseDate: date('purchase_date').notNull(),
    purchaseCostMinor: integer('purchase_cost_minor').notNull().default(0),
    usefulLifeMonths: smallint('useful_life_months'),
    salvageMinor: integer('salvage_minor').notNull().default(0),
    locationId: uuid('location_id'),
    status: text('status').notNull().default('in_store'),
    assigneeKind: text('assignee_kind'),
    assigneeId: uuid('assignee_id'),
    grnLineId: uuid('grn_line_id'),
    notes: text('notes'),
    disposedAt: timestamp('disposed_at', { withTimezone: true }),
    disposalReason: text('disposal_reason'),
    createdBy: uuid('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('assets_tenant_id_key').on(t.institutionId, t.id),
    unique('assets_tag_key').on(t.institutionId, t.tagNo),
    tenantFk(t, t.itemId, inventoryItems),
    tenantFk(t, t.locationId, stockLocations),
    tenantFk(t, t.grnLineId, goodsReceiptLines),
    memberFk(t, t.createdBy),
    uniqueIndex('assets_serial_key')
      .on(t.institutionId, t.itemId, sql`lower(${t.serialNo})`)
      .where(sql`${t.serialNo} is not null`),
    index('assets_status_idx').on(t.institutionId, t.status),
    index('assets_assignee_idx')
      .on(t.assigneeKind, t.assigneeId)
      .where(sql`${t.assigneeId} is not null`),
    check(
      'assets_status',
      sql`${t.status} in ('in_store', 'assigned', 'under_maintenance', 'disposed')`,
    ),
    check(
      'assets_assignee_kind',
      sql`${t.assigneeKind} is null or ${t.assigneeKind} in ('staff', 'room', 'class')`,
    ),
    // Assigned means someone has it; in store or disposed means nobody does. Maintenance may keep the holder.
    check(
      'assets_assignee_state',
      sql`(${t.assigneeId} is null) = (${t.assigneeKind} is null)
        and (${t.status} <> 'assigned' or ${t.assigneeId} is not null)
        and (${t.status} not in ('in_store', 'disposed') or ${t.assigneeId} is null)`,
    ),
    check('assets_cost', sql`${t.purchaseCostMinor} >= 0 and ${t.salvageMinor} >= 0`),
    check(
      'assets_life',
      sql`${t.usefulLifeMonths} is null or ${t.usefulLifeMonths} between 1 and 600`,
    ),
  ],
);

export const assetAssignments = pgTable(
  'asset_assignments',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    assetId: uuid('asset_id').notNull(),
    toKind: text('to_kind').notNull(),
    toId: uuid('to_id').notNull(),
    assignedBy: uuid('assigned_by').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note'),
    returnedAt: timestamp('returned_at', { withTimezone: true }),
    returnedBy: uuid('returned_by'),
    returnCondition: text('return_condition'),
    returnNote: text('return_note'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.assetId, assets),
    memberFk(t, t.assignedBy),
    memberFk(t, t.returnedBy),
    // An asset has at most one holder at a time.
    uniqueIndex('asset_assignments_open_key').on(t.assetId).where(sql`${t.returnedAt} is null`),
    index('asset_assignments_to_idx').on(t.toKind, t.toId).where(sql`${t.returnedAt} is null`),
    index('asset_assignments_asset_idx').on(t.assetId, t.assignedAt),
    check('asset_assignments_kind', sql`${t.toKind} in ('staff', 'room', 'class')`),
    check(
      'asset_assignments_return',
      sql`(${t.returnedAt} is null) = (${t.returnedBy} is null)
        and (${t.returnedAt} is null or ${t.returnCondition} in ('good', 'fair', 'damaged'))`,
    ),
  ],
);

export const assetMaintenance = pgTable(
  'asset_maintenance',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    assetId: uuid('asset_id').notNull(),
    kind: text('kind').notNull().default('repair'),
    description: text('description').notNull(),
    supplierId: uuid('supplier_id'),
    costMinor: integer('cost_minor'),
    /** The status to put back when the work is done (in_store or assigned). */
    statusBefore: text('status_before').notNull(),
    openedBy: uuid('opened_by').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedBy: uuid('closed_by'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    outcome: text('outcome'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.assetId, assets),
    tenantFk(t, t.supplierId, suppliers),
    memberFk(t, t.openedBy),
    memberFk(t, t.closedBy),
    uniqueIndex('asset_maintenance_open_key').on(t.assetId).where(sql`${t.closedAt} is null`),
    index('asset_maintenance_asset_idx').on(t.assetId, t.openedAt),
    check('asset_maintenance_kind', sql`${t.kind} in ('repair', 'service', 'inspection')`),
    check('asset_maintenance_cost', sql`${t.costMinor} is null or ${t.costMinor} >= 0`),
    check('asset_maintenance_before', sql`${t.statusBefore} in ('in_store', 'assigned')`),
    check('asset_maintenance_closed', sql`(${t.closedAt} is null) = (${t.closedBy} is null)`),
  ],
);

/**
 * The thing a `stock_write_off` approval is about: stock taken off the books (lost, damaged,
 * expired) or an asset being disposed of. Nothing changes until it is approved.
 */
export const stockWriteOffs = pgTable(
  'stock_write_offs',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    targetKind: text('target_kind').notNull(),
    itemId: uuid('item_id'),
    locationId: uuid('location_id'),
    qty: integer('qty'),
    assetId: uuid('asset_id'),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    requestedBy: uuid('requested_by').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    idempotencyKey: text('idempotency_key'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('stock_write_offs_tenant_id_key').on(t.institutionId, t.id),
    unique('stock_write_offs_idempotency_key').on(t.institutionId, t.idempotencyKey),
    tenantFk(t, t.itemId, inventoryItems),
    tenantFk(t, t.locationId, stockLocations),
    tenantFk(t, t.assetId, assets),
    memberFk(t, t.requestedBy),
    memberFk(t, t.decidedBy),
    uniqueIndex('stock_write_offs_one_pending_asset')
      .on(t.assetId)
      .where(sql`${t.status} = 'pending' and ${t.assetId} is not null`),
    index('stock_write_offs_status_idx').on(t.institutionId, t.status),
    check('stock_write_offs_target', sql`${t.targetKind} in ('stock', 'asset')`),
    check(
      'stock_write_offs_status',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'cancelled')`,
    ),
    check(
      'stock_write_offs_shape',
      sql`(${t.targetKind} = 'stock' and ${t.itemId} is not null and ${t.locationId} is not null and ${t.qty} > 0 and ${t.assetId} is null)
        or (${t.targetKind} = 'asset' and ${t.assetId} is not null and ${t.itemId} is null and ${t.locationId} is null and ${t.qty} is null)`,
    ),
    check('stock_write_offs_reason', sql`length(${t.reason}) between 3 and 500`),
  ],
);

/** What a requisition asks for, line by line. Optional: a requisition without lines works as before. */
export const requisitionLines = pgTable(
  'requisition_lines',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    requisitionId: uuid('requisition_id').notNull(),
    itemId: uuid('item_id'),
    description: text('description').notNull(),
    qty: integer('qty').notNull(),
    estUnitCostMinor: integer('est_unit_cost_minor'),
    position: smallint('position').notNull().default(0),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('requisition_lines_tenant_id_key').on(t.institutionId, t.id),
    foreignKey({
      columns: [t.institutionId, t.requisitionId],
      foreignColumns: [requisitions.institutionId, requisitions.id],
    }),
    tenantFk(t, t.itemId, inventoryItems),
    index('requisition_lines_requisition_idx').on(t.requisitionId),
    check('requisition_lines_qty', sql`${t.qty} between 1 and 100000`),
    check(
      'requisition_lines_cost',
      sql`${t.estUnitCostMinor} is null or ${t.estUnitCostMinor} >= 0`,
    ),
    check('requisition_lines_description', sql`length(${t.description}) between 1 and 200`),
  ],
);
