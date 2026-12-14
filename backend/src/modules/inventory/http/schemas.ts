import { z } from 'zod';
import { isoDate, name, text, uuid } from '../../academics/http/schemas.js';

export { isoDate, name, text, uuid };

/** Money in paisa: whole, 0 or more, within a 4-byte column. */
export const paisa = z.number().int().min(0).max(2_000_000_000);
export const qty = z.number().int().min(1).max(1_000_000);
const idemKey = z.string().trim().min(8).max(80);
export const idempotencyKey = idemKey.optional();

/** ?page=&pageSize= for list endpoints. */
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});
/** ?page=&pageSize= to limit/offset, pageSize at most 200 (default 25). */
export const pageQuery = (q: unknown) => {
  const p = paging.parse(q);
  const pageSize = Math.min(200, Math.max(1, p.pageSize ?? 25));
  const page = Math.max(1, p.page ?? 1);
  return { limit: pageSize, offset: (page - 1) * pageSize, page, pageSize };
};

const flag = z
  .enum(['1', 'true', 'yes', 'on'])
  .optional()
  .transform((v) => v !== undefined);

export const itemQuery = paging.extend({
  q: text(80).optional(),
  categoryId: uuid.optional(),
  kind: z.enum(['consumable', 'asset']).optional(),
  low: flag,
  archived: flag,
});
export const itemBody = z
  .object({
    name: name.max(120),
    categoryId: uuid.nullish(),
    sku: text(40).min(1).nullish(),
    kind: z.enum(['consumable', 'asset']).default('consumable'),
    unit: text(20).min(1).default('pcs'),
    reorderLevel: z.number().int().min(0).max(1_000_000).default(0),
    unitCostMinor: paisa.default(0),
    usefulLifeMonths: z.number().int().min(1).max(600).nullish(),
    salvageMinor: paisa.default(0),
    notes: text(500).nullish(),
  })
  .refine((v) => v.kind === 'asset' || (v.usefulLifeMonths == null && v.salvageMinor === 0), {
    message: 'Useful life and salvage value are for assets only',
    path: ['usefulLifeMonths'],
  });
export const itemPatch = z
  .object({
    name: name.max(120),
    categoryId: uuid.nullable(),
    sku: text(40).min(1).nullable(),
    unit: text(20).min(1),
    reorderLevel: z.number().int().min(0).max(1_000_000),
    unitCostMinor: paisa,
    usefulLifeMonths: z.number().int().min(1).max(600).nullable(),
    salvageMinor: paisa,
    notes: text(500).nullable(),
    archived: z.boolean(),
  })
  .partial();

export const locationBody = z.object({
  name: name.max(80),
  kind: z.enum(['store', 'lab', 'office', 'classroom', 'other']).default('store'),
  campusId: uuid.optional(),
});
export const locationPatch = z
  .object({
    name: name.max(80),
    kind: z.enum(['store', 'lab', 'office', 'classroom', 'other']),
    archived: z.boolean(),
  })
  .partial();

export const supplierBody = z.object({
  name: name.max(120),
  contactName: text(100).min(1).optional(),
  phone: text(40).min(1).optional(),
  email: z.string().trim().email().max(120).optional(),
  address: text(300).min(1).optional(),
  notes: text(500).min(1).optional(),
});
export const supplierPatch = z
  .object({
    name: name.max(120),
    contactName: text(100).nullable(),
    phone: text(40).nullable(),
    email: z.string().trim().email().max(120).nullable(),
    address: text(300).nullable(),
    notes: text(500).nullable(),
    archived: z.boolean(),
  })
  .partial();

export const settingsPatch = z
  .object({
    allowNegativeStock: z.boolean(),
    poApprovalThresholdMinor: paisa.nullable(),
    assetTagPrefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2,8}$/, '2 to 8 letters or digits'),
    lowStockAlerts: z.boolean(),
  })
  .partial();

export const issueBody = z.object({
  itemId: uuid,
  locationId: uuid,
  qty,
  note: text(300).min(1).optional(),
  idempotencyKey,
});
export const transferBody = z.object({
  itemId: uuid,
  fromLocationId: uuid,
  toLocationId: uuid,
  qty,
  note: text(300).min(1).optional(),
  idempotencyKey,
});
export const countBody = z.object({
  locationId: uuid,
  lines: z
    .array(z.object({ itemId: uuid, countedQty: z.number().int().min(0).max(10_000_000) }))
    .min(1)
    .max(500),
  note: text(300).min(1).optional(),
  idempotencyKey,
});
export const writeOffBody = z
  .object({
    targetKind: z.enum(['stock', 'asset']),
    itemId: uuid.optional(),
    locationId: uuid.optional(),
    qty: qty.optional(),
    assetId: uuid.optional(),
    reason: text(500).min(3),
    idempotencyKey,
  })
  .refine(
    (v) =>
      v.targetKind === 'stock'
        ? v.itemId && v.locationId && v.qty && !v.assetId
        : v.assetId && !v.itemId && !v.locationId && !v.qty,
    { message: 'Name the stock (item, place, quantity) or the asset, not both' },
  );

const poLine = z.object({ itemId: uuid, qty, unitCostMinor: paisa });
export const poBody = z.object({
  supplierId: uuid,
  campusId: uuid.optional(),
  deliverToLocationId: uuid.nullish(),
  expectedOn: isoDate.nullish(),
  notes: text(500).nullish(),
  lines: z.array(poLine).min(1).max(100),
  idempotencyKey,
});
export const poPatch = z
  .object({
    supplierId: uuid,
    deliverToLocationId: uuid.nullable(),
    expectedOn: isoDate.nullable(),
    notes: text(500).nullable(),
    lines: z.array(poLine).min(1).max(100),
  })
  .partial();
export const poFromRequisition = z.object({
  supplierId: uuid,
  deliverToLocationId: uuid.nullish(),
  expectedOn: isoDate.nullish(),
  lines: z
    .array(z.object({ lineId: uuid, itemId: uuid.optional(), unitCostMinor: paisa.optional() }))
    .max(100)
    .optional(),
  idempotencyKey,
});
export const receiptBody = z.object({
  poId: uuid.optional(),
  locationId: uuid,
  supplierId: uuid.optional(),
  receivedOn: isoDate,
  note: text(300).min(1).optional(),
  lines: z
    .array(
      z.object({
        poLineId: uuid.optional(),
        itemId: uuid.optional(),
        qty,
        unitCostMinor: paisa.optional(),
        serials: z.array(text(80).min(1)).max(1000).optional(),
      }),
    )
    .min(1)
    .max(100),
  idempotencyKey,
});

export const assetBody = z.object({
  itemId: uuid,
  locationId: uuid,
  purchaseDate: isoDate,
  purchaseCostMinor: paisa,
  count: z.number().int().min(1).max(200).optional(),
  serials: z.array(text(80).min(1)).max(200).optional(),
  notes: text(500).min(1).optional(),
});
export const assetPatch = z
  .object({
    serialNo: text(80).min(1).nullable(),
    notes: text(500).nullable(),
    locationId: uuid,
    usefulLifeMonths: z.number().int().min(1).max(600).nullable(),
    salvageMinor: paisa,
  })
  .partial();
export const assignBody = z.object({
  toKind: z.enum(['staff', 'room', 'class']),
  toId: uuid,
  note: text(300).min(1).optional(),
});
export const returnBody = z.object({
  condition: z.enum(['good', 'fair', 'damaged']).default('good'),
  note: text(300).min(1).optional(),
  locationId: uuid.optional(),
});
export const maintenanceBody = z.object({
  kind: z.enum(['repair', 'service', 'inspection']).default('repair'),
  description: text(500).min(3),
  supplierId: uuid.optional(),
});
export const maintenanceDone = z.object({
  outcome: text(500).min(1).optional(),
  costMinor: paisa.optional(),
});
