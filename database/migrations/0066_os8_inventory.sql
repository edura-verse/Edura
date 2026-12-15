CREATE TABLE "asset_assignments" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"asset_id" uuid NOT NULL,
	"to_kind" text NOT NULL,
	"to_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"returned_at" timestamp with time zone,
	"returned_by" uuid,
	"return_condition" text,
	"return_note" text,
	CONSTRAINT "asset_assignments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "asset_assignments_kind" CHECK ("asset_assignments"."to_kind" in ('staff', 'room', 'class')),
	CONSTRAINT "asset_assignments_return" CHECK (("asset_assignments"."returned_at" is null) = ("asset_assignments"."returned_by" is null)
        and ("asset_assignments"."returned_at" is null or "asset_assignments"."return_condition" in ('good', 'fair', 'damaged')))
);
--> statement-breakpoint
CREATE TABLE "asset_maintenance" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"asset_id" uuid NOT NULL,
	"kind" text DEFAULT 'repair' NOT NULL,
	"description" text NOT NULL,
	"supplier_id" uuid,
	"cost_minor" integer,
	"status_before" text NOT NULL,
	"opened_by" uuid NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"outcome" text,
	CONSTRAINT "asset_maintenance_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "asset_maintenance_kind" CHECK ("asset_maintenance"."kind" in ('repair', 'service', 'inspection')),
	CONSTRAINT "asset_maintenance_cost" CHECK ("asset_maintenance"."cost_minor" is null or "asset_maintenance"."cost_minor" >= 0),
	CONSTRAINT "asset_maintenance_before" CHECK ("asset_maintenance"."status_before" in ('in_store', 'assigned')),
	CONSTRAINT "asset_maintenance_closed" CHECK (("asset_maintenance"."closed_at" is null) = ("asset_maintenance"."closed_by" is null))
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"tag_no" text NOT NULL,
	"item_id" uuid NOT NULL,
	"serial_no" text,
	"purchase_date" date NOT NULL,
	"purchase_cost_minor" integer DEFAULT 0 NOT NULL,
	"useful_life_months" smallint,
	"salvage_minor" integer DEFAULT 0 NOT NULL,
	"location_id" uuid,
	"status" text DEFAULT 'in_store' NOT NULL,
	"assignee_kind" text,
	"assignee_id" uuid,
	"grn_line_id" uuid,
	"notes" text,
	"disposed_at" timestamp with time zone,
	"disposal_reason" text,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "assets_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "assets_tag_key" UNIQUE("institution_id","tag_no"),
	CONSTRAINT "assets_status" CHECK ("assets"."status" in ('in_store', 'assigned', 'under_maintenance', 'disposed')),
	CONSTRAINT "assets_assignee_kind" CHECK ("assets"."assignee_kind" is null or "assets"."assignee_kind" in ('staff', 'room', 'class')),
	CONSTRAINT "assets_assignee_state" CHECK (("assets"."assignee_id" is null) = ("assets"."assignee_kind" is null)
        and ("assets"."status" <> 'assigned' or "assets"."assignee_id" is not null)
        and ("assets"."status" not in ('in_store', 'disposed') or "assets"."assignee_id" is null)),
	CONSTRAINT "assets_cost" CHECK ("assets"."purchase_cost_minor" >= 0 and "assets"."salvage_minor" >= 0),
	CONSTRAINT "assets_life" CHECK ("assets"."useful_life_months" is null or "assets"."useful_life_months" between 1 and 600)
);
--> statement-breakpoint
CREATE TABLE "goods_receipt_lines" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"grn_id" uuid NOT NULL,
	"po_line_id" uuid,
	"item_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"unit_cost_minor" integer NOT NULL,
	CONSTRAINT "goods_receipt_lines_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "goods_receipt_lines_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "goods_receipt_lines_qty" CHECK ("goods_receipt_lines"."qty" between 1 and 1000000),
	CONSTRAINT "goods_receipt_lines_cost" CHECK ("goods_receipt_lines"."unit_cost_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "goods_receipts" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"grn_no" text NOT NULL,
	"po_id" uuid,
	"supplier_id" uuid,
	"location_id" uuid NOT NULL,
	"received_on" date NOT NULL,
	"note" text,
	"idempotency_key" text,
	"received_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipts_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "goods_receipts_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "goods_receipts_no_key" UNIQUE("institution_id","grn_no"),
	CONSTRAINT "goods_receipts_idempotency_key" UNIQUE("institution_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "inventory_categories" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_categories_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "inventory_categories_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "inventory_categories_name" CHECK (length("inventory_categories"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "inventory_counters" (
	"institution_id" uuid NOT NULL,
	"key" text NOT NULL,
	"next" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "inventory_counters_institution_id_key_pk" PRIMARY KEY("institution_id","key"),
	CONSTRAINT "inventory_counters_key" CHECK ("inventory_counters"."key" in ('asset_tag', 'po', 'grn'))
);
--> statement-breakpoint
CREATE TABLE "inventory_items" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"category_id" uuid,
	"name" text NOT NULL,
	"sku" text,
	"kind" text DEFAULT 'consumable' NOT NULL,
	"unit" text DEFAULT 'pcs' NOT NULL,
	"reorder_level" integer DEFAULT 0 NOT NULL,
	"unit_cost_minor" integer DEFAULT 0 NOT NULL,
	"useful_life_months" smallint,
	"salvage_minor" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_items_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "inventory_items_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "inventory_items_kind" CHECK ("inventory_items"."kind" in ('consumable', 'asset')),
	CONSTRAINT "inventory_items_name" CHECK (length("inventory_items"."name") between 1 and 120),
	CONSTRAINT "inventory_items_reorder" CHECK ("inventory_items"."reorder_level" >= 0),
	CONSTRAINT "inventory_items_cost" CHECK ("inventory_items"."unit_cost_minor" >= 0 and "inventory_items"."salvage_minor" >= 0),
	CONSTRAINT "inventory_items_life" CHECK ("inventory_items"."useful_life_months" is null or "inventory_items"."useful_life_months" between 1 and 600)
);
--> statement-breakpoint
CREATE TABLE "inventory_settings" (
	"institution_id" uuid NOT NULL,
	"allow_negative_stock" boolean DEFAULT false NOT NULL,
	"po_approval_threshold_minor" integer,
	"asset_tag_prefix" text DEFAULT 'AST' NOT NULL,
	"low_stock_alerts" boolean DEFAULT true NOT NULL,
	"last_alert_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_settings_institution_id_pk" PRIMARY KEY("institution_id"),
	CONSTRAINT "inventory_settings_threshold" CHECK ("inventory_settings"."po_approval_threshold_minor" is null or "inventory_settings"."po_approval_threshold_minor" >= 0),
	CONSTRAINT "inventory_settings_prefix" CHECK ("inventory_settings"."asset_tag_prefix" ~ '^[A-Z0-9]{2,8}$')
);
--> statement-breakpoint
CREATE TABLE "purchase_order_lines" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"po_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"unit_cost_minor" integer NOT NULL,
	"received_qty" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "purchase_order_lines_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "purchase_order_lines_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "purchase_order_lines_item_key" UNIQUE("po_id","item_id"),
	CONSTRAINT "purchase_order_lines_qty" CHECK ("purchase_order_lines"."qty" between 1 and 1000000),
	CONSTRAINT "purchase_order_lines_cost" CHECK ("purchase_order_lines"."unit_cost_minor" >= 0),
	CONSTRAINT "purchase_order_lines_received" CHECK ("purchase_order_lines"."received_qty" between 0 and "purchase_order_lines"."qty")
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"po_no" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"requisition_id" uuid,
	"deliver_to_location_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"expected_on" date,
	"notes" text,
	"idempotency_key" text,
	"created_by" uuid NOT NULL,
	"ordered_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "purchase_orders_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "purchase_orders_no_key" UNIQUE("institution_id","po_no"),
	CONSTRAINT "purchase_orders_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "purchase_orders_status" CHECK ("purchase_orders"."status" in ('draft', 'pending_approval', 'approved', 'rejected', 'ordered', 'partially_received', 'received', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "requisition_lines" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"requisition_id" uuid NOT NULL,
	"item_id" uuid,
	"description" text NOT NULL,
	"qty" integer NOT NULL,
	"est_unit_cost_minor" integer,
	"position" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "requisition_lines_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "requisition_lines_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "requisition_lines_qty" CHECK ("requisition_lines"."qty" between 1 and 100000),
	CONSTRAINT "requisition_lines_cost" CHECK ("requisition_lines"."est_unit_cost_minor" is null or "requisition_lines"."est_unit_cost_minor" >= 0),
	CONSTRAINT "requisition_lines_description" CHECK (length("requisition_lines"."description") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "stock_levels" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"qty" integer DEFAULT 0 NOT NULL,
	"allow_negative" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_levels_item_id_location_id_pk" PRIMARY KEY("item_id","location_id"),
	CONSTRAINT "stock_levels_non_negative" CHECK ("stock_levels"."qty" >= 0 or "stock_levels"."allow_negative")
);
--> statement-breakpoint
CREATE TABLE "stock_locations" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'store' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_locations_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "stock_locations_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "stock_locations_kind" CHECK ("stock_locations"."kind" in ('store', 'lab', 'office', 'classroom', 'other')),
	CONSTRAINT "stock_locations_name" CHECK (length("stock_locations"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"qty_delta" integer NOT NULL,
	"unit_cost_minor" integer DEFAULT 0 NOT NULL,
	"ref_kind" text,
	"ref_id" uuid,
	"transfer_id" uuid,
	"note" text,
	"idempotency_key" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "stock_movements_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "stock_movements_kind" CHECK ("stock_movements"."kind" in ('receipt', 'issue', 'transfer_out', 'transfer_in', 'adjustment', 'write_off')),
	CONSTRAINT "stock_movements_sign" CHECK ("stock_movements"."qty_delta" <> 0 and (
        ("stock_movements"."kind" in ('receipt', 'transfer_in') and "stock_movements"."qty_delta" > 0)
        or ("stock_movements"."kind" in ('issue', 'transfer_out', 'write_off') and "stock_movements"."qty_delta" < 0)
        or "stock_movements"."kind" = 'adjustment')),
	CONSTRAINT "stock_movements_cost" CHECK ("stock_movements"."unit_cost_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_write_offs" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"target_kind" text NOT NULL,
	"item_id" uuid,
	"location_id" uuid,
	"qty" integer,
	"asset_id" uuid,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_write_offs_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "stock_write_offs_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "stock_write_offs_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "stock_write_offs_target" CHECK ("stock_write_offs"."target_kind" in ('stock', 'asset')),
	CONSTRAINT "stock_write_offs_status" CHECK ("stock_write_offs"."status" in ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "stock_write_offs_shape" CHECK (("stock_write_offs"."target_kind" = 'stock' and "stock_write_offs"."item_id" is not null and "stock_write_offs"."location_id" is not null and "stock_write_offs"."qty" > 0 and "stock_write_offs"."asset_id" is null)
        or ("stock_write_offs"."target_kind" = 'asset' and "stock_write_offs"."asset_id" is not null and "stock_write_offs"."item_id" is null and "stock_write_offs"."location_id" is null and "stock_write_offs"."qty" is null)),
	CONSTRAINT "stock_write_offs_reason" CHECK (length("stock_write_offs"."reason") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address" text,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "suppliers_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "suppliers_name" CHECK (length("suppliers"."name") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_tenant_id_key" UNIQUE("institution_id","id");--> statement-breakpoint
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_institution_id_asset_id_assets_institution_id_id_fk" FOREIGN KEY ("institution_id","asset_id") REFERENCES "public"."assets"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_institution_id_assigned_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","assigned_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_institution_id_returned_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","returned_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_institution_id_asset_id_assets_institution_id_id_fk" FOREIGN KEY ("institution_id","asset_id") REFERENCES "public"."assets"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_institution_id_supplier_id_suppliers_institution_id_id_fk" FOREIGN KEY ("institution_id","supplier_id") REFERENCES "public"."suppliers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_institution_id_opened_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","opened_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_institution_id_closed_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","closed_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_institution_id_item_id_inventory_items_institution_id_id_fk" FOREIGN KEY ("institution_id","item_id") REFERENCES "public"."inventory_items"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_institution_id_location_id_stock_locations_institution_id_id_fk" FOREIGN KEY ("institution_id","location_id") REFERENCES "public"."stock_locations"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_institution_id_grn_line_id_goods_receipt_lines_institution_id_id_fk" FOREIGN KEY ("institution_id","grn_line_id") REFERENCES "public"."goods_receipt_lines"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_institution_id_grn_id_goods_receipts_institution_id_id_fk" FOREIGN KEY ("institution_id","grn_id") REFERENCES "public"."goods_receipts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_institution_id_po_line_id_purchase_order_lines_institution_id_id_fk" FOREIGN KEY ("institution_id","po_line_id") REFERENCES "public"."purchase_order_lines"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_institution_id_item_id_inventory_items_institution_id_id_fk" FOREIGN KEY ("institution_id","item_id") REFERENCES "public"."inventory_items"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_institution_id_po_id_purchase_orders_institution_id_id_fk" FOREIGN KEY ("institution_id","po_id") REFERENCES "public"."purchase_orders"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_institution_id_supplier_id_suppliers_institution_id_id_fk" FOREIGN KEY ("institution_id","supplier_id") REFERENCES "public"."suppliers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_institution_id_location_id_stock_locations_institution_id_id_fk" FOREIGN KEY ("institution_id","location_id") REFERENCES "public"."stock_locations"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_institution_id_received_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","received_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_categories" ADD CONSTRAINT "inventory_categories_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_counters" ADD CONSTRAINT "inventory_counters_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_institution_id_category_id_inventory_categories_institution_id_id_fk" FOREIGN KEY ("institution_id","category_id") REFERENCES "public"."inventory_categories"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_settings" ADD CONSTRAINT "inventory_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_institution_id_po_id_purchase_orders_institution_id_id_fk" FOREIGN KEY ("institution_id","po_id") REFERENCES "public"."purchase_orders"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_institution_id_item_id_inventory_items_institution_id_id_fk" FOREIGN KEY ("institution_id","item_id") REFERENCES "public"."inventory_items"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_institution_id_supplier_id_suppliers_institution_id_id_fk" FOREIGN KEY ("institution_id","supplier_id") REFERENCES "public"."suppliers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_institution_id_deliver_to_location_id_stock_locations_institution_id_id_fk" FOREIGN KEY ("institution_id","deliver_to_location_id") REFERENCES "public"."stock_locations"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_institution_id_requisition_id_requisitions_institution_id_id_fk" FOREIGN KEY ("institution_id","requisition_id") REFERENCES "public"."requisitions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_institution_id_requisition_id_requisitions_institution_id_id_fk" FOREIGN KEY ("institution_id","requisition_id") REFERENCES "public"."requisitions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_institution_id_item_id_inventory_items_institution_id_id_fk" FOREIGN KEY ("institution_id","item_id") REFERENCES "public"."inventory_items"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_institution_id_item_id_inventory_items_institution_id_id_fk" FOREIGN KEY ("institution_id","item_id") REFERENCES "public"."inventory_items"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_institution_id_location_id_stock_locations_institution_id_id_fk" FOREIGN KEY ("institution_id","location_id") REFERENCES "public"."stock_locations"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_institution_id_item_id_inventory_items_institution_id_id_fk" FOREIGN KEY ("institution_id","item_id") REFERENCES "public"."inventory_items"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_institution_id_location_id_stock_locations_institution_id_id_fk" FOREIGN KEY ("institution_id","location_id") REFERENCES "public"."stock_locations"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_write_offs" ADD CONSTRAINT "stock_write_offs_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_write_offs" ADD CONSTRAINT "stock_write_offs_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_write_offs" ADD CONSTRAINT "stock_write_offs_institution_id_item_id_inventory_items_institution_id_id_fk" FOREIGN KEY ("institution_id","item_id") REFERENCES "public"."inventory_items"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_write_offs" ADD CONSTRAINT "stock_write_offs_institution_id_location_id_stock_locations_institution_id_id_fk" FOREIGN KEY ("institution_id","location_id") REFERENCES "public"."stock_locations"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_write_offs" ADD CONSTRAINT "stock_write_offs_institution_id_asset_id_assets_institution_id_id_fk" FOREIGN KEY ("institution_id","asset_id") REFERENCES "public"."assets"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_write_offs" ADD CONSTRAINT "stock_write_offs_institution_id_requested_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","requested_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_write_offs" ADD CONSTRAINT "stock_write_offs_institution_id_decided_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","decided_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_assignments_open_key" ON "asset_assignments" USING btree ("asset_id") WHERE "asset_assignments"."returned_at" is null;--> statement-breakpoint
CREATE INDEX "asset_assignments_to_idx" ON "asset_assignments" USING btree ("to_kind","to_id") WHERE "asset_assignments"."returned_at" is null;--> statement-breakpoint
CREATE INDEX "asset_assignments_asset_idx" ON "asset_assignments" USING btree ("asset_id","assigned_at");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_maintenance_open_key" ON "asset_maintenance" USING btree ("asset_id") WHERE "asset_maintenance"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "asset_maintenance_asset_idx" ON "asset_maintenance" USING btree ("asset_id","opened_at");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_serial_key" ON "assets" USING btree ("institution_id","item_id",lower("serial_no")) WHERE "assets"."serial_no" is not null;--> statement-breakpoint
CREATE INDEX "assets_status_idx" ON "assets" USING btree ("institution_id","status");--> statement-breakpoint
CREATE INDEX "assets_assignee_idx" ON "assets" USING btree ("assignee_kind","assignee_id") WHERE "assets"."assignee_id" is not null;--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_grn_idx" ON "goods_receipt_lines" USING btree ("grn_id");--> statement-breakpoint
CREATE INDEX "goods_receipts_po_idx" ON "goods_receipts" USING btree ("po_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_categories_name_key" ON "inventory_categories" USING btree ("institution_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_items_sku_key" ON "inventory_items" USING btree ("institution_id",lower("sku")) WHERE "inventory_items"."sku" is not null;--> statement-breakpoint
CREATE INDEX "inventory_items_name_idx" ON "inventory_items" USING btree ("institution_id",lower("name"));--> statement-breakpoint
CREATE INDEX "purchase_order_lines_po_idx" ON "purchase_order_lines" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_status_idx" ON "purchase_orders" USING btree ("institution_id","status");--> statement-breakpoint
CREATE INDEX "purchase_orders_requisition_idx" ON "purchase_orders" USING btree ("requisition_id") WHERE "purchase_orders"."requisition_id" is not null;--> statement-breakpoint
CREATE INDEX "requisition_lines_requisition_idx" ON "requisition_lines" USING btree ("requisition_id");--> statement-breakpoint
CREATE INDEX "stock_levels_location_idx" ON "stock_levels" USING btree ("location_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_locations_name_key" ON "stock_locations" USING btree ("institution_id","campus_id",lower("name"));--> statement-breakpoint
CREATE INDEX "stock_movements_item_idx" ON "stock_movements" USING btree ("item_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_location_idx" ON "stock_movements" USING btree ("location_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_transfer_idx" ON "stock_movements" USING btree ("transfer_id") WHERE "stock_movements"."transfer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_write_offs_one_pending_asset" ON "stock_write_offs" USING btree ("asset_id") WHERE "stock_write_offs"."status" = 'pending' and "stock_write_offs"."asset_id" is not null;--> statement-breakpoint
CREATE INDEX "stock_write_offs_status_idx" ON "stock_write_offs" USING btree ("institution_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers" USING btree ("institution_id",lower("name"));--> statement-breakpoint
-- Inventory and assets (School OS stage 8): tenant tables first, then the campus-owned ones narrowed to their campus.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['inventory_settings', 'inventory_counters',
  'inventory_categories', 'inventory_items', 'suppliers', 'stock_locations', 'stock_levels',
  'stock_movements', 'purchase_orders', 'purchase_order_lines', 'goods_receipts',
  'goods_receipt_lines', 'assets', 'asset_assignments', 'asset_maintenance', 'stock_write_offs',
  'requisition_lines']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['stock_locations', 'stock_levels',
  'stock_movements', 'purchase_orders', 'purchase_order_lines', 'goods_receipts',
  'goods_receipt_lines', 'assets', 'asset_assignments', 'asset_maintenance', 'stock_write_offs',
  'requisition_lines']) AS t;
--> statement-breakpoint
-- History that must never be rewritten: stock movements and goods receipts are append-only (a mistake is
-- a new reversing row); assets and their records are never deleted (an asset is disposed of, not removed).
REVOKE UPDATE, DELETE ON stock_movements, goods_receipts, goods_receipt_lines FROM app_runtime, app_platform;
--> statement-breakpoint
REVOKE DELETE ON assets, asset_assignments, asset_maintenance, stock_write_offs FROM app_runtime, app_platform;
--> statement-breakpoint
-- Inventory is an Enterprise feature (decision D1). Plans are platform data (no RLS).
UPDATE plans SET features = array_append(features, 'inventory')
  WHERE key = 'enterprise' AND NOT 'inventory' = ANY(features);
--> statement-breakpoint
-- inventory:read and inventory:manage are new: give them to the roles that run the institute. Per institute
-- with the tenant set, because roles and role_permissions force row-level security (see 0017).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT r.institution_id, r.id, p.key FROM roles r
        CROSS JOIN (VALUES ('inventory:read'), ('inventory:manage')) AS p(key)
      WHERE r.institution_id = i.id AND r.key IN ('owner', 'institute_admin', 'administrator', 'campus_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
