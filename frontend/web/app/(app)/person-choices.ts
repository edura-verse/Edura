import type { ComboOption } from '../combobox';
import { displayName } from './ui';

/** What the lists of people carry; each endpoint sends some of it. */
export interface Choosable {
  userId?: string;
  id?: string;
  name: string;
  /** Written by the server for the pickers: class and roll number, employee ID, whose parent. */
  detail?: string;
  search?: string;
  kind?: string;
  status?: string;
  username?: string | null;
  className?: string | null;
  sectionName?: string | null;
  rollNo?: string | null;
  admissionNo?: string | null;
  employeeId?: string | null;
  designation?: string | null;
}

const GROUPS: Record<string, string> = {
  student: 'Students',
  staff: 'Staff',
  guardian: 'Guardians',
};
const ORDER = Object.keys(GROUPS);

/**
 * People as choices for a search-as-you-type picker: found by name, class, roll number or employee
 * ID, told apart by a second line, and listed under Students / Staff / Guardians when the server
 * says which each one is.
 */
export function personChoices(rows: Choosable[]): ComboOption[] {
  return [...rows]
    .sort((a, b) => ORDER.indexOf(a.kind ?? '') - ORDER.indexOf(b.kind ?? ''))
    .map((p) => {
      const detail = [
        p.detail ??
          ([p.className, p.sectionName, p.rollNo && `Roll ${p.rollNo}`, p.employeeId, p.designation]
            .filter(Boolean)
            .join(' · ') ||
            p.username),
        p.status && p.status !== 'active' && 'Not active yet',
      ]
        .filter(Boolean)
        .join(' · ');
      return {
        value: p.userId ?? p.id ?? '',
        label: displayName(p.name),
        detail: detail || undefined,
        group: p.kind ? GROUPS[p.kind] : undefined,
        search:
          p.search ?? [p.username, p.admissionNo, p.rollNo, p.employeeId].filter(Boolean).join(' '),
      };
    });
}
