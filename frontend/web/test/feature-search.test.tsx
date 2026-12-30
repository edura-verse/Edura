import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

import { myFeatures, reveal, target } from '../app/(app)/feature-link';
import { FEATURES } from '../app/(app)/features';
import { GlobalSearch } from '../app/(app)/global-search';

const titles = (perms: string[], roles: string[] = [], plan: string[] = []) =>
  myFeatures(perms, roles, plan).map((f) => f.title);
const TEACHER = [
  'academics:read',
  'attendance:read',
  'courses:read',
  'assessments:read',
  'results:read',
];

describe('which features someone sees', () => {
  it('shows a teacher their own work and none of the office', () => {
    const t = titles(TEACHER, ['teacher'], ['learning']);
    expect(t).toContain('Mark class attendance');
    expect(t).toContain('Create an online quiz');
    expect(t).toContain('Two-step verification'); // everyone's account pages
    for (const office of [
      'Generate fee vouchers',
      'Fee adjustments',
      'Add a student',
      'Audit log',
      'Fee reminders',
    ])
      expect(t).not.toContain(office);
  });

  it("shows a guardian their child's things only", () => {
    const g = titles([], ['guardian'], ['learning']);
    expect(g).toContain("My children's progress");
    expect(g).toContain('Fees and receipts');
    expect(g).not.toContain('Add a student');
    expect(g).not.toContain('Take a quiz'); // students only
  });

  it('hides features of a plan the school does not have', () => {
    expect(titles(TEACHER, ['teacher'], [])).not.toContain('Pathways and certificates');
  });

  it('links every feature to a page of the app', () => {
    for (const f of FEATURES) expect(f.href, f.title).toMatch(/^\/[a-z]/);
  });
});

describe('opening a feature inside a page', () => {
  it('finds a card by its heading and opens a pop-up button, but never presses submit', async () => {
    document.body.innerHTML = `
      <section class="card"><h2>Fee reminders</h2></section>
      <button type="button" id="b1">New message</button>
      <form><button type="submit">Create exam</button></form>`;
    expect(target('#fee-reminders')?.textContent).toBe('Fee reminders');
    expect(target('#create-exam')).toBeNull();
    const opened = vi.fn();
    document.getElementById('b1')?.addEventListener('click', opened);
    Element.prototype.scrollIntoView = vi.fn();
    reveal('#new-message');
    expect(opened).toHaveBeenCalledOnce();
  });
});

describe('the search box', () => {
  it('lists a feature with its path and opens it on click', () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    HTMLDialogElement.prototype.close = vi.fn();
    render(
      <GlobalSearch
        permissions={['people:read', 'people:manage']}
        roles={['admin']}
        features={[]}
        campusId={null}
        campuses={[]}
      />,
    );
    fireEvent.change(screen.getByLabelText('Search everything'), {
      target: { value: 'import students' },
    });
    const hit = screen.getByText('Import many students or staff from a PDF or spreadsheet');
    expect(
      screen.getByText(
        'People › Students › Import, export and bulk actions › Import students or staff',
      ),
    ).toBeTruthy();
    fireEvent.click(hit);
    expect(push).toHaveBeenCalledWith('/students/import');
  });
});

import { NAV, visible } from '../app/(app)/nav-config';

describe('the left menu', () => {
  const menu = (perms: string[], roles: string[], plan: string[] = []) =>
    NAV.flatMap((g) => visible(g.items, perms, roles, plan).map((i) => `${g.label}/${i.label}`));

  it('lists every page in a section, each only for people who can open it', () => {
    const owner = menu(
      ['comms:send', 'incidents:report', 'settings:manage', 'attendance:read'],
      ['owner'],
      ['incidents'],
    );
    for (const p of [
      'Communication/Messages',
      'Communication/Communications',
      'Communication/Notifications',
      'Communication/Review Chats',
      'Admin/Incidents',
      'Academics/Course Attendance',
      'My Account/Security',
    ])
      expect(owner).toContain(p);
    // A plan without the feature hides it (the server would refuse it anyway).
    expect(menu(['incidents:report'], ['owner'], [])).not.toContain('Admin/Incidents');
    // Requisitions were taken out of the portal (QA R1).
    expect(owner).not.toContain('Admin/Requisitions');
    const student = menu([], ['student']);
    expect(student).toContain('Communication/Messages');
    expect(student).toContain('My Account/Change Password');
    for (const p of [
      'Communication/Communications',
      'Communication/Review Chats',
      'Admin/Incidents',
    ])
      expect(student).not.toContain(p);
  });
});
