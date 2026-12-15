import type { Actor } from '../../../platform/authz/actor.js';
import type { Permission } from '../../../platform/authz/permissions.js';
import type { Tx } from '../../../platform/db/db.js';
import type { Feature } from '../../billing/http/require-feature.js';

/** A cell is text, a whole number (money in paisa, percent in basis points, counts) or empty. */
export type Cell = string | number | null;
export type ColType = 'text' | 'int' | 'money' | 'percent' | 'date';
export interface ReportColumn {
  key: string;
  label: string;
  type: ColType;
}
/** dateRange: `from`/`to` (Asia/Karachi); campus: narrows to one campus; class: narrows to one class. */
export type ReportFilter = 'dateRange' | 'campus' | 'class';
export type ExportFormat = 'csv' | 'xlsx' | 'pdf';
export const FORMATS: ExportFormat[] = ['csv', 'xlsx', 'pdf'];

export interface ReportFilters {
  from: string;
  to: string;
  campusId?: string;
  classId?: string;
}
export interface ReportContext {
  /** Open in the caller's tenant and campus scope: row-level security already narrows every query. */
  tx: Tx;
  actor: Actor;
  filters: ReportFilters;
  /** The institute's today (YYYY-MM-DD). */
  today: string;
  /** Set for organization-scope reports only. */
  orgId?: string;
}
export interface ReportResult {
  rows: Cell[][];
  totals?: Cell[];
}

export interface ReportDef {
  /** Lower-case, dashes: part of the URL. Never renamed once released. */
  key: string;
  title: string;
  description: string;
  /** Where the hub lists it (Fees, Attendance, Organization...). */
  group: string;
  permission: Permission;
  feature?: Feature;
  filters: ReportFilter[];
  columns: ReportColumn[];
  run(ctx: ReportContext): Promise<ReportResult>;
  /** Formats offered; default all three. */
  export?: ExportFormat[];
  /** `organization` reports run for a Super Admin across every institute (see OrgReportsService). */
  scope?: 'institute' | 'organization';
}

const REGISTRY = new Map<string, ReportDef>();
const KEY = /^[a-z][a-z0-9-]{1,59}$/;

/** Reports register themselves here once, at start-up; a duplicate key is a programming error. */
export function registerReport(def: ReportDef): void {
  if (!KEY.test(def.key)) throw new Error(`bad report key ${def.key}`);
  if (REGISTRY.has(def.key)) throw new Error(`report ${def.key} registered twice`);
  if (!def.columns.length) throw new Error(`report ${def.key} has no columns`);
  REGISTRY.set(def.key, def);
}
export const listReports = (): ReportDef[] => [...REGISTRY.values()];
export const getReport = (key: string): ReportDef | undefined => REGISTRY.get(key);
export const formatsOf = (d: ReportDef): ExportFormat[] => d.export ?? FORMATS;
