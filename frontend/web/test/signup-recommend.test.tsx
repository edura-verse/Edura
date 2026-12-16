import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type PlanView, recommendPlan } from '../app/plan-cards';
import { SignupForm } from '../app/signup/signup-form';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

const plan = (key: string, monthly: number, s: number | null, t: number | null, c: number | null) =>
  ({
    key,
    name: key[0].toUpperCase() + key.slice(1),
    features: [],
    maxCampuses: c,
    maxStudents: s,
    maxTeachers: t,
    enrollmentMinor: 0,
    monthlyMinor: monthly,
  }) satisfies PlanView;
// Shuffled on purpose: the recommendation goes by price, not by list order.
const plans = [
  plan('enterprise', 5000, null, 150, null),
  plan('basic', 3000, 180, 15, 1),
  plan('standard', 4000, 450, 35, 2),
];

describe('plan recommendation', () => {
  it('picks the cheapest plan with room for every number', () => {
    expect(recommendPlan(plans, { students: 100, teachers: 10, campuses: 1 })?.key).toBe('basic');
    expect(recommendPlan(plans, { students: 100, teachers: 10, campuses: 2 })?.key).toBe(
      'standard',
    );
    expect(recommendPlan(plans, { students: 100, teachers: 20, campuses: 1 })?.key).toBe(
      'standard',
    );
    expect(recommendPlan(plans, { students: 900, teachers: 30, campuses: 1 })?.key).toBe(
      'enterprise',
    );
    expect(recommendPlan(plans, { students: 10, teachers: 200, campuses: 1 })).toBeUndefined();
  });
});

describe('registration', () => {
  it('asks for details first, then shows every plan with the fitting one recommended', () => {
    const { container } = render(<SignupForm plans={plans} />);
    expect(screen.getByText('Organization details')).toBeTruthy();
    expect(container.querySelector('.plan-cards')).toBeNull();

    const set = (name: string, value: string) =>
      fireEvent.change(container.querySelector(`[name="${name}"]`) as Element, {
        target: { value },
      });
    set('organizationName', 'Alpha School');
    set('address', '12 Mall Road, Gulberg');
    set('city', 'Lahore');
    set('phone', '0300 1234567');
    set('contactEmail', 'office@alpha.edu.pk');
    set('students', '300');
    set('teachers', '20');
    set('campuses', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Choose a plan')).toBeTruthy();
    expect(container.querySelectorAll('.plan-card')).toHaveLength(3);
    expect(container.querySelector('.plan-badge')?.closest('.plan-card')?.textContent).toContain(
      'Standard',
    );
    expect(screen.getByRole('button', { name: 'Too small for your numbers' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Claim free trial of Standard' }));
    expect(screen.getByText('Create your login')).toBeTruthy();
  });
});
