import { Injectable } from '@nestjs/common';
import type { Tx } from '../../../platform/db/db.js';

/**
 * What payroll needs from other stages, behind one small port so payroll is built and tested
 * without them and swaps the real thing in at the marker (CROSS-STAGE.md).
 *
 *  - HrReader: leave and employment, from Stage 3's read functions ONLY (payroll never reads leave
 *    tables itself). Stage 3's marker (b3d5895) is out, but its code is not in this branch until the
 *    restack: until then the default reads nothing (zero days, 'active'). After the restack the
 *    module wires `import * as hr from '../../hr/public.js'` in as the reader (one line).
 *  - Approvals: Stage 1's engine, used directly (platform/approvals/engine.ts); the kinds are registered
 *    in ../register.ts and the decision hooks live in approval-hooks.ts.
 */
export type EmploymentStatus = 'active' | 'probation' | 'notice' | 'exited';
/** Mirrors Stage 3's `EmploymentSnapshot` (modules/hr/application/read.ts) field for field. */
export interface EmploymentSnapshot {
  recorded: boolean;
  status: EmploymentStatus;
  lastWorkingDay: string | null;
  exitedOn: string | null;
  finalSettlement: boolean;
}

/** Exactly Stage 3's three read functions (modules/hr/public.ts), so the adapter is `import * as hr`. */
export interface HrReader {
  employmentStatus(tx: Tx, staffUserId: string): Promise<EmploymentSnapshot>;
  /** Approved UNPAID leave days (half days count 0.5) inside [from, to], both inclusive. */
  unpaidLeaveDays(tx: Tx, staffUserId: string, from: string, to: string): Promise<number>;
  leaveDaysInPeriod(
    tx: Tx,
    staffUserId: string,
    from: string,
    to: string,
  ): Promise<{ paid: number; unpaid: number; total: number }>;
}

const NO_LEAVE: HrReader = {
  unpaidLeaveDays: async () => 0,
  leaveDaysInPeriod: async () => ({ paid: 0, unpaid: 0, total: 0 }),
  employmentStatus: async () => ({
    recorded: false,
    status: 'active',
    lastWorkingDay: null,
    exitedOn: null,
    finalSettlement: false,
  }),
};
/** The swappable ends. Production uses the defaults/adapters wired in the module; tests call `use`. */
@Injectable()
export class PayrollPorts {
  hr: HrReader = NO_LEAVE;
  use(p: { hr?: HrReader }) {
    if (p.hr) this.hr = p.hr;
  }
}
