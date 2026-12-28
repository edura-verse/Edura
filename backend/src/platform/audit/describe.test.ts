import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { areaOf, changes, describeEntry, hasText } from './describe.js';

const e = (
  action: string,
  meta: Record<string, unknown> | null = null,
  actor: string | null = 'Ayesha Khan',
) => ({
  actor,
  action,
  entityType: null,
  entityId: null,
  meta,
});

describe('areaOf', () => {
  it('maps prefixes to areas', () => {
    expect(areaOf('fees.payment_recorded')).toBe('fees');
    expect(areaOf('finance.adjustment_added')).toBe('finance');
    expect(areaOf('results.marks_saved')).toBe('results');
    expect(areaOf('assessment.published')).toBe('results');
    expect(areaOf('people.student_added')).toBe('people');
    expect(areaOf('auth.session_started')).toBe('signin');
    expect(areaOf('billing.plan_changed')).toBe('settings');
    expect(areaOf('quiz.live')).toBe('learning');
    expect(areaOf('promotions.rollover')).toBe('people');
    expect(areaOf('member.role_assigned')).toBe('signin');
    expect(areaOf('role.created')).toBe('signin');
    expect(areaOf('inventory.po_created')).toBe('inventory'); // os-s8
    expect(areaOf('something.new')).toBe('other');
  });
});

// os-s8
describe('inventory wording', () => {
  it('reads as plain sentences', () => {
    expect(
      describeEntry(e('inventory.asset_assigned', { tagNo: 'LAP-000012', person: 'Sana Ali' })),
    ).toBe('Ayesha Khan gave the asset LAP-000012 to Sana Ali');
    expect(
      describeEntry(e('inventory.po_submitted', { poNo: 'PO-000003', totalMinor: 150000 })),
    ).toBe('Ayesha Khan sent purchase order PO-000003 (PKR 1,500) for approval');
  });
});

describe('changes', () => {
  it('keeps only changed keys present in after, and hides secrets', () => {
    expect(
      changes(
        { a: 1, b: 'x', phone: '0300' },
        { a: 2, b: 'x', phone: '0311' },
        { secret: ['phone'] },
      ),
    ).toEqual({
      a: [1, 2],
      phone: ['•', '•'],
    });
  });
  it('treats null and undefined before as empty', () => {
    expect(changes({}, { admissionNo: 'A1' })).toEqual({ admissionNo: [null, 'A1'] });
  });
});

describe('describeEntry', () => {
  it('writes a known action as a sentence', () => {
    expect(
      describeEntry(e('fees.payment_recorded', { amountMinor: 250000, voucherNo: 100015 })),
    ).toBe('Ayesha Khan recorded a payment of PKR 2,500 on voucher 100015');
  });
  it('adds before → after for changes, formatting money and labels', () => {
    expect(
      describeEntry(
        e('finance.adjustment_added', { voucherNo: 100015, changes: { lateFeeMinor: [0, 20000] } }),
      ),
    ).toBe('Ayesha Khan adjusted voucher 100015: late fee from PKR 0 to PKR 200');
  });
  it('shows hidden values as changed without the value', () => {
    expect(
      describeEntry(
        e('people.student_profile_updated', { name: 'Ali', changes: { phone: ['•', '•'] } }),
      ),
    ).toBe("Ayesha Khan updated Ali's profile: phone changed");
  });
  it('falls back to readable words for unknown actions and null meta', () => {
    expect(describeEntry(e('widgets.colour_set', null, null))).toBe('System: widgets colour set');
  });
  it('never prints [object Object] for nested meta', () => {
    expect(describeEntry(e('widgets.colour_set', { deep: { x: 1 } }))).not.toContain(
      '[object Object]',
    );
    expect(describeEntry(e('people.relationship_set', { deep: { x: 1 } }))).not.toContain(
      '[object Object]',
    );
  });
  it('survives odd shapes in changes, marks and meta without throwing', () => {
    const odd: unknown[] = [
      { phone: 5 },
      { phone: null },
      [1, 2],
      { x: { a: 1 } },
      { x: [1] },
      { x: [1, 2, 3] },
      'text',
      7,
      null,
    ];
    for (const changes of odd) {
      const line = describeEntry(e('finance.adjustment_added', { voucherNo: 1, changes }));
      expect(line).toMatch(/^Ayesha Khan adjusted voucher 1/);
      expect(line).not.toContain('[object Object]');
    }
    // A real pair next to junk still shows.
    expect(
      describeEntry(
        e('finance.adjustment_added', { voucherNo: 1, changes: { bad: 5, feeMinor: [0, 100] } }),
      ),
    ).toBe('Ayesha Khan adjusted voucher 1: fee from PKR 0 to PKR 1');
    for (const marks of [
      [null],
      [1, 'x', null],
      'text',
      { a: 1 },
      [{ student: 5, from: {}, to: [] }],
    ]) {
      const line = describeEntry(
        e('results.marks_saved', { exam: 'Mid', subject: 'Maths', marks }),
      );
      expect(line).toMatch(/^Ayesha Khan changed Maths marks in Mid/);
      expect(line).not.toContain('[object Object]');
    }
    for (const meta of ['text', 7, ['a'], true] as unknown as Record<string, unknown>[])
      expect(describeEntry(e('fees.payment_recorded', meta))).toBe(
        'Ayesha Khan recorded a payment of  on a voucher'.replace('  ', ' '),
      );
  });
  it('does not mistake object prototype names for actions', () => {
    for (const [action, words] of [
      ['constructor', 'constructor'],
      ['toString', 'toString'],
      ['__proto__', 'proto'],
      ['hasOwnProperty', 'hasOwnProperty'],
    ])
      expect(describeEntry(e(action as string, { name: 'X' }))).toBe(
        `Ayesha Khan: ${words} (name X)`,
      );
    expect(hasText('constructor')).toBe(false);
  });
  it('falls back to the action words when wording the entry throws', () => {
    const boom = new Proxy(
      {},
      {
        get: () => {
          throw new Error('boom');
        },
      },
    ) as Record<string, unknown>;
    expect(describeEntry(e('fees.payment_recorded', boom))).toBe(
      'Ayesha Khan: fees payment recorded',
    );
    expect(describeEntry(e('widgets.colour_set', boom))).toBe('Ayesha Khan: widgets colour set');
  });
  it('adds the plain details a fallback entry carries', () => {
    expect(
      describeEntry(
        e('widgets.colour_set', { name: 'Blue', count: 3, junk: 'x', date: '2026-12-01' }),
      ),
    ).toBe('Ayesha Khan: widgets colour set (name Blue, date 2026-12-01, count 3)');
  });
  it('says how many marks were left out', () => {
    const marks = Array.from({ length: 8 }, (_, i) => ({ student: `S${i}`, from: i, to: i + 1 }));
    expect(describeEntry(e('results.marks_saved', { exam: 'Mid', subject: 'Maths', marks }))).toBe(
      'Ayesha Khan changed Maths marks in Mid: S0 0 → 1, S1 1 → 2, S2 2 → 3, S3 3 → 4, S4 4 → 5 and 3 more',
    );
  });
  it('shows the reason and the payment method', () => {
    expect(
      describeEntry(
        e('fees.payment_recorded', { voucherNo: 7, amountMinor: 100000, method: 'bank_transfer' }),
      ),
    ).toBe('Ayesha Khan recorded a payment of PKR 1,000 on voucher 7 (by bank transfer)');
    expect(
      describeEntry(
        e('finance.adjustment_added', {
          voucherNo: 7,
          reason: 'Sibling',
          changes: { discountMinor: [0, 5000] },
        }),
      ),
    ).toBe('Ayesha Khan adjusted voucher 7 (reason: Sibling): discount from PKR 0 to PKR 50');
    expect(
      describeEntry(
        e('finance.late_fees_applied', {
          amountMinor: 20000,
          count: 3,
          reason: 'Late payment fee',
        }),
      ),
    ).toBe('Ayesha Khan applied a late fee of PKR 200 to 3 vouchers (reason: Late payment fee)');
  });
  it('uses singular and zero forms', () => {
    expect(describeEntry(e('fees.vouchers_created', { count: 1 }))).toBe(
      'Ayesha Khan created 1 fee voucher',
    );
    expect(describeEntry(e('fees.vouchers_deleted', { count: 2 }))).toBe(
      'Ayesha Khan deleted 2 fee vouchers',
    );
    expect(describeEntry(e('finance.late_fees_applied', { amountMinor: 20000, count: 1 }))).toBe(
      'Ayesha Khan applied a late fee of PKR 200 to 1 voucher',
    );
    expect(describeEntry(e('finance.late_fees_applied', { amountMinor: 20000, count: 0 }))).toBe(
      'Ayesha Khan ran the late fee check: no voucher needed a late fee of PKR 200',
    );
  });
  it('still words rows written before the names changed', () => {
    expect(describeEntry(e('finance.adjustment', { kind: 'discount', amountMinor: -50000 }))).toBe(
      'Ayesha Khan adjusted a voucher (discount of PKR 500)',
    );
    expect(describeEntry(e('results.exam_under_review', { exam: 'Mid' }))).toBe(
      'Ayesha Khan submitted Mid marks',
    );
    expect(describeEntry(e('results.exam_draft', { exam: 'Mid' }))).toBe(
      'Ayesha Khan returned Mid',
    );
    expect(describeEntry(e('finance.late_fees_applied', { amountMinor: 20000, charged: 2 }))).toBe(
      'Ayesha Khan applied a late fee of PKR 200 to 2 vouchers',
    );
  });
  it('names the lists an API key may read (older rows have none)', () => {
    expect(
      describeEntry(
        e('integrations.key_created', { label: 'ERP', scopes: ['fee_vouchers', 'payments'] }),
      ),
    ).toBe('Ayesha Khan created the API key ERP (reads fee vouchers, payments)');
    expect(describeEntry(e('integrations.key_created', { label: 'ERP' }))).toBe(
      'Ayesha Khan created the API key ERP',
    );
  });
  it('names a webhook by its origin (older rows kept a url), never the question a student asked', () => {
    expect(
      describeEntry(e('integrations.webhook_saved', { origin: 'https://hooks.example.com' })),
    ).toBe('Ayesha Khan saved the webhook https://hooks.example.com');
    expect(
      describeEntry(e('integrations.webhook_deleted', { url: 'https://old.example.com' })),
    ).toBe('Ayesha Khan deleted the webhook https://old.example.com');
    expect(
      describeEntry(e('assistant.asked', { text: 'my secret question', kind: 'unsure' })),
    ).toBe('Ayesha Khan asked Rahbar a question');
  });
  it('words archiving and restoring apart from saving', () => {
    const line = (a: string, m: Record<string, unknown>) => describeEntry(e(a, m));
    expect(line('letters.template_archived', { title: 'Sports Letter' })).toBe(
      'Ayesha Khan archived the letter template Sports Letter',
    );
    expect(line('letters.template_restored', { title: 'Character Certificate' })).toBe(
      'Ayesha Khan restored the letter template Character Certificate to its original wording',
    );
    expect(line('custom_fields.archived', { label: 'House' })).toBe(
      'Ayesha Khan archived the custom field House',
    );
    expect(line('custom_fields.restored', { label: 'House' })).toBe(
      'Ayesha Khan restored the custom field House',
    );
  });
  it('reads everyday school actions as sentences using names and details', () => {
    const line = (a: string, m: Record<string, unknown>) => describeEntry(e(a, m));
    expect(line('attendance.marked', { name: 'Grade 7 A', date: '2026-12-01', count: 31 })).toBe(
      'Ayesha Khan marked the daily attendance of Grade 7 A on 1 Dec 2026 (31 students)',
    );
    const course = {
      ...e('attendance.marked', { name: 'Maths', date: '2026-12-01', count: 19 }),
      entityType: 'course',
    };
    expect(describeEntry(course)).toBe(
      'Ayesha Khan marked the subject attendance of Maths on 1 Dec 2026 (19 students)',
    );
    expect(
      line('attendance.marked', {
        name: 'Grade 7 A',
        date: '2026-12-01',
        count: 18,
        fromCourseId: 'x',
      }),
    ).toBe(
      'Ayesha Khan marked the daily attendance of Grade 7 A on 1 Dec 2026 (18 students) from subject attendance',
    );
    expect(line('class.students_enrolled', { name: 'Grade 7 A', added: 1, skipped: 0 })).toBe(
      'Ayesha Khan enrolled 1 student in Grade 7 A',
    );
    expect(
      line('class.subject_assigned', { name: 'Grade 7 A', subject: 'Maths', person: 'Mr Ali' }),
    ).toBe('Ayesha Khan assigned Maths to Grade 7 A (taught by Mr Ali)');
    expect(line('timetable.entry_set', { name: 'Grade 7 A', day: 2 })).toBe(
      'Ayesha Khan set a lesson in the timetable of Grade 7 A on Tuesday',
    );
    expect(line('member.role_assigned', { name: 'Sana', role: 'fee_collector' })).toBe(
      'Ayesha Khan gave Sana the fee collector role',
    );
    expect(line('library.returned', { name: 'Atlas', daysLate: 3, fineMinor: 1500 })).toBe(
      'Ayesha Khan took back Atlas (3 days late, fine PKR 15)',
    );
    expect(
      line('promotions.decided', { name: 'Grade 7 A', promoted: 28, repeated: 2, left: 0 }),
    ).toBe('Ayesha Khan recorded year-end decisions for Grade 7 A (28 promoted, 2 repeated)');
    expect(line('requisition.rejected', { name: 'Chairs', reason: 'Too costly' })).toBe(
      'Ayesha Khan rejected the requisition Chairs (reason: Too costly)',
    );
  });
});

/** Every action the code can write has its own sentence, so a new one cannot quietly fall back to raw words. */
describe('every audit action has wording', () => {
  const SRC = fileURLToPath(new URL('../..', import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.isDirectory()
        ? files(join(dir, f.name))
        : f.name.endsWith('.ts') && !f.name.endsWith('.test.ts')
          ? [join(dir, f.name)]
          : [],
    );
  /** The text between the brackets of every `.audit(` / `recordAudit(` call. */
  const calls = (src: string) => {
    const out: string[] = [];
    for (const m of src.matchAll(/(?:\.audit|recordAudit)\(/g)) {
      let depth = 1;
      let i = (m.index ?? 0) + m[0].length;
      const start = i;
      for (; depth && i < src.length; i++) depth += src[i] === '(' ? 1 : src[i] === ')' ? -1 : 0;
      out.push(src.slice(start, i));
    }
    return out;
  };
  // Actions built from a template, with every value they can take.
  const DYNAMIC: Record<string, string[]> = {
    'calendar.event_': ['published', 'unpublished'],
    'requisition.': ['submitted', 'under_review', 'approved', 'rejected', 'fulfilled'],
    'results.exam_': ['submitted', 'returned', 'approved', 'published'],
    // os-s2: what became of an online payment message
    'fees.online_payment_': ['received', 'applied', 'ignored', 'failed', 'duplicate'],
    'results.paper_': ['returned', 'approved'],
    'identity.contact_change_': ['approved', 'rejected'],
  };
  // Passed through a helper (`repost(..., 'quote.students_added')`), which the scan cannot see into.
  const VIA_HELPER = [
    'quote.students_added',
    'quote.student_removed',
    // os-s8: PurchasingService.step(..., action)
    'inventory.po_ordered',
    'inventory.po_reopened',
    'inventory.po_closed',
  ];

  const found = new Set<string>(VIA_HELPER);
  const templates = new Set<string>();
  for (const f of files(SRC).filter((x) => !x.includes(join('platform', 'audit')))) {
    for (const c of calls(readFileSync(f, 'utf8'))) {
      for (const m of c.matchAll(/(['`])([a-z_]+\.[a-z_.]+)\1/g)) found.add(m[2] as string);
      for (const m of c.matchAll(/`([a-z_]+\.[a-z_]*)\$\{/g)) templates.add(m[1] as string);
    }
  }

  it('finds the actions in the source (the scan itself works)', () => {
    expect(found.size).toBeGreaterThan(120);
    expect(found.has('fees.payment_recorded')).toBe(true);
  });
  it('has a sentence for every action written', () => {
    expect([...found].filter((a) => !hasText(a)).sort()).toEqual([]);
  });
  it('knows every value of the actions built from a template', () => {
    expect([...templates].filter((p) => !(p in DYNAMIC)).sort()).toEqual([]);
    const missing = Object.entries(DYNAMIC)
      .flatMap(([p, vs]) => vs.map((v) => p + v))
      .filter((a) => !hasText(a));
    expect(missing).toEqual([]);
  });
});
