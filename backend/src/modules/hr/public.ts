/**
 * What other stages may import from HR (Stage 4 payroll reads leave and status; Stage 8 inventory
 * registers an exit-clearance check). Signatures are final: see /var/tmp/edura-os/progress/s3.md.
 */

export {
  type EmploymentSnapshot,
  type EmploymentStatus,
  employmentStatus,
  leaveDaysInPeriod,
  unpaidLeaveDays,
} from './application/read.js';
export {
  type ClearanceProvider,
  type ClearanceResult,
  clearanceProviders,
  registerClearanceProvider,
} from './domain/clearance-registry.js';
