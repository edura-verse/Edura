import { describe, expect, it } from 'vitest';
import { ACTIONS } from './actions.js';
import { flat, parseStep, request } from './agent.js';

const action = (name: string) => ACTIONS.find((a) => a.name === name) as (typeof ACTIONS)[number];

describe('Rahbar agent helpers', () => {
  it('finds the JSON in a model reply, in or out of a code fence', () => {
    expect(parseStep('```json\n{"tool":"whoami"}\n```')).toEqual({ tool: 'whoami' });
    expect(parseStep('Sure: {"answer":"hi"}')).toEqual({ answer: 'hi' });
    expect(parseStep('no json here')).toBeNull();
    expect(parseStep('[1,2]')).toBeNull();
  });

  it('accepts nested or dotted values', () => {
    expect(
      flat({ name: 'A', guardian: { name: 'B', email: 'e' }, audience: ['staff', 'students'] }),
    ).toEqual({
      name: 'A',
      'guardian.name': 'B',
      'guardian.email': 'e',
      audience: 'staff, students',
    });
  });

  it('builds the route request: nested body, rupees to paisa, path params, fixed values', () => {
    expect(
      request(action('add_teacher'), {
        name: 'Sara',
        email: 's@x.pk',
        'details.salaryMinor': '45000.5',
        'details.phone': '',
      }),
    ).toEqual({
      path: '/people/staff',
      body: {
        roleKey: 'teacher',
        name: 'Sara',
        email: 's@x.pk',
        details: { salaryMinor: 4500050 },
      },
    });
    const fee = request(action('collect_fee'), {
      id: 'abc-123',
      amountMinor: '100',
      receivedOn: '2026-12-15',
      method: 'cash',
    });
    expect(fee.path).toBe('/fees/students/abc-123/collect');
    expect(fee.body).toMatchObject({ amountMinor: 10000, method: 'cash' });
    expect(fee.body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      request(action('send_announcement'), {
        kind: 'notice',
        title: 'T',
        body: 'B',
        audience: 'staff, guardians',
      }).body,
    ).toMatchObject({ audience: ['staff', 'guardians'] });
    expect(
      request(action('create_voucher'), {
        studentUserIds: 'u1',
        title: 'Tuition',
        amountPkr: '1500',
        dueOn: '2026-12-31',
      }).body,
    ).toEqual({ studentUserIds: ['u1'], title: 'Tuition', amountPkr: 1500, dueOn: '2026-12-31' });
  });

  it('refuses a missing required value or a path param that is not an id', () => {
    expect(() => request(action('add_student'), { name: 'A' })).toThrow();
    expect(() =>
      request(action('collect_fee'), {
        id: '../../admin',
        amountMinor: '1',
        receivedOn: '2026-12-15',
        method: 'cash',
      }),
    ).toThrow();
  });
});
