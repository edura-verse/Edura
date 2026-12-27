import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type PlanView, recommendPlan, sizeRanges } from '../app/plan-cards';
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

describe('size ranges', () => {
  it('cuts the range cards at the plans own limits', () => {
    const label = (min: number, limits: (number | null)[]) =>
      sizeRanges(limits, min).map((r) => `${r.label}=${r.value}`);
    expect(label(0, [null, 180, 450])).toEqual([
      'Up to 180=180',
      '181–450=450',
      'More than 450=451',
    ]);
    expect(label(1, [null, 1, 2])).toEqual(['1=1', '2=2', 'More than 2=3']);
    // Every range but the last fits a plan exactly at its top value.
    for (const r of sizeRanges([180, 450, null], 0).slice(0, -1))
      expect(recommendPlan(plans, { students: r.value, teachers: 0, campuses: 1 })).toBeDefined();
  });
});

/** The step the tracker marks as current. */
const currentStep = () => document.querySelector('[aria-current="step"]')?.textContent;

describe('registration', () => {
  it('asks for details first, then shows every plan with the fitting one recommended', async () => {
    const { container } = render(<SignupForm plans={plans} />);
    expect(currentStep()).toContain('Organization details');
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
    set('schoolCode', 'alpha-school');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    // One question per page, answered by a range card.
    expect(screen.getByText('How many students do you have?')).toBeTruthy();
    expect(screen.queryByText('How many teachers do you have?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /181–450/ }));
    expect(screen.getByText('How many teachers do you have?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /16–35/ }));
    expect(screen.getByText('How many campuses (branches) do you have?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^1 campus$/ }));

    expect(currentStep()).toContain('Choose a plan');
    expect(container.querySelectorAll('.plan-card')).toHaveLength(3);
    expect(container.querySelector('.plan-badge')?.closest('.plan-card')?.textContent).toContain(
      'Standard',
    );
    // Every plan can be claimed, not only the recommended one (owner 2026-12-16).
    for (const name of ['Basic', 'Standard', 'Enterprise'])
      expect(
        (screen.getByRole('button', { name: `Claim free trial of ${name}` }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Claim free trial of Standard' }));
    expect(currentStep()).toContain('Create your login');

    // Owner 2026-12-16: a code goes to the email; the organization is made only after it is entered.
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const answers: Record<string, object> = {
      '/api/signup/email-code': { required: true, expiresInS: 600 },
      '/api/signup/email-code/verify': { emailProof: 'proof-1' },
      '/api/signup/phone-code': { required: true, expiresInS: 600 },
      '/api/signup/phone-code/verify': { phoneProof: 'proof-2' },
      '/api/signup': { active: true },
    };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      // The used code is forgotten before the organization is made, so a failure there and a
      // reload never reopen the code box for it.
      if (url === '/api/signup') expect(sessionStorage.getItem('edura-code:signup')).toBeNull();
      return new Response(JSON.stringify(answers[url]), { status: 200 });
    });
    set('adminName', 'Hassan Ali');
    set('email', 'Owner@Alpha.edu.pk');
    set('password', 'a long enough password');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Confirm your email' })).toBeTruthy(),
    );
    expect(calls.map((c) => c.url)).toEqual(['/api/signup/email-code']);
    expect(calls[0]?.body).toEqual({ email: 'owner@alpha.edu.pk' });
    expect(sessionStorage.getItem('edura-code:signup')).toContain('owner@alpha.edu.pk');
    // A new code can be asked for, but not straight away (the API enforces the same wait).
    const resend = screen.getByRole('button', { name: /Send a new code/ }) as HTMLButtonElement;
    expect(resend.disabled).toBe(true);
    expect(resend.textContent).toMatch(/\(\d+s\)/);

    set('emailCode', '123456');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    // Then the number, which started as the organization's.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Confirm your number' })).toBeTruthy(),
    );
    expect(calls[1]?.body).toEqual({ email: 'owner@alpha.edu.pk', code: '123456' });
    expect(calls[2]).toEqual({ url: '/api/signup/phone-code', body: { phone: '0300 1234567' } });
    set('phoneCode', '654321');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(calls).toHaveLength(5));
    expect(calls[3]?.body).toEqual({ phone: '0300 1234567', code: '654321' });
    expect(calls[4]).toMatchObject({
      url: '/api/signup',
      body: {
        emailProof: 'proof-1',
        phoneProof: 'proof-2',
        ownerPhone: '0300 1234567',
        planKey: 'standard',
        students: 450,
        teachers: 35,
      },
    });
    vi.unstubAllGlobals();
  });
});
