import { ActionButton, DataForm, type Field } from '../../kit';
import { ModalButton } from '../../modal-button';
import { Card, Pill } from '../../ui';

export interface PaymentDetail {
  id: string;
  kind: 'bank' | 'note';
  label: string;
  bankName: string | null;
  branchName: string | null;
  branchCode: string | null;
  accountTitle: string | null;
  accountNo: string | null;
  iban: string | null;
  note: string | null;
  isDefault: boolean;
}
export interface PaymentPlace {
  id: string;
  name: string;
  paymentDetailId: string | null;
  campusPayments: { id: string; name: string; paymentDetailId: string | null }[];
}

const bankFields = (d?: PaymentDetail): Field[] => [
  {
    name: 'label',
    label: 'Name in this list',
    required: true,
    maxLength: 60,
    placeholder: 'e.g. HBL Main',
    defaultValue: d?.label ?? '',
  },
  {
    name: 'bankName',
    label: 'Bank',
    required: true,
    maxLength: 80,
    defaultValue: d?.bankName ?? '',
  },
  { name: 'branchName', label: 'Branch name', maxLength: 80, defaultValue: d?.branchName ?? '' },
  { name: 'branchCode', label: 'Branch code', maxLength: 20, defaultValue: d?.branchCode ?? '' },
  {
    name: 'accountTitle',
    label: 'Account title',
    required: true,
    maxLength: 120,
    defaultValue: d?.accountTitle ?? '',
  },
  { name: 'accountNo', label: 'Account number', maxLength: 40, defaultValue: d?.accountNo ?? '' },
  {
    name: 'iban',
    label: 'IBAN',
    placeholder: 'PK36 SCBL 0000 0011 2345 6702',
    hint: 'Enter the account number, the IBAN or both.',
    defaultValue: d?.iban ?? '',
  },
];
const noteFields = (d?: PaymentDetail): Field[] => [
  {
    name: 'label',
    label: 'Name in this list',
    required: true,
    maxLength: 60,
    placeholder: 'e.g. Cash at the office',
    defaultValue: d?.label ?? '',
  },
  {
    name: 'note',
    label: 'What families should do',
    type: 'textarea',
    required: true,
    maxLength: 300,
    placeholder: 'e.g. Pay in cash at the school office, Monday to Saturday, 8 am to 1 pm.',
    hint: 'Printed on the voucher instead of a bank account.',
    defaultValue: d?.note ?? '',
  },
];

const summary = (d: PaymentDetail) =>
  d.kind === 'note'
    ? d.note
    : [
        d.bankName,
        [d.branchName, d.branchCode && `(${d.branchCode})`].filter(Boolean).join(' '),
        d.accountTitle,
        d.accountNo && `A/c ${d.accountNo}`,
        d.iban && `IBAN ${d.iban}`,
      ]
        .filter(Boolean)
        .join(' · ');

/**
 * Where families pay (Super Admin): bank accounts and payment notes, one default for the whole
 * organization, and which entry each institute or campus prints on its fee vouchers.
 */
export function PaymentSection({
  details,
  institutes,
}: {
  details: PaymentDetail[];
  institutes: PaymentPlace[];
}) {
  const byId = new Map(details.map((d) => [d.id, d]));
  const def = details.find((d) => d.isDefault);
  const options = details.map((d) => ({ value: d.id, label: d.label }));
  const pick = (
    institute: string,
    name: string,
    value: string | null,
    fallback: string,
    campusId?: string,
  ) => (
    <DataForm
      key={campusId ?? institute}
      inline
      method="PUT"
      endpoint={`/org/institutes/${institute}/payment-detail`}
      extra={campusId ? { campusId } : {}}
      submit="Save"
      reset={false}
      fields={[
        {
          name: 'detailId',
          label: name,
          type: 'select',
          defaultValue: value ?? '',
          options: [{ value: '', label: fallback }, ...options],
        },
      ]}
    />
  );
  return (
    <div id="payment" className="stack">
      <Card title="Where families pay">
        <p className="muted">
          Printed on every fee voucher. Add a bank account, or a note such as "pay in cash at the
          office" for places that take fees by hand. The default is used everywhere unless you
          choose another entry for an institute or campus below.
        </p>
        {details.length ? (
          <ul className="todo">
            {details.map((d) => (
              <li key={d.id}>
                <span>
                  <strong>{d.label}</strong> {d.isDefault && <Pill tone="ok">Default</Pill>}{' '}
                  {d.kind === 'note' && <Pill>Note</Pill>}
                  <br />
                  <span className="muted">{summary(d)}</span>
                </span>
                <span className="row">
                  <ModalButton
                    label="Edit"
                    title={`Edit ${d.label}`}
                    className="btn small secondary"
                    icon={null}
                  >
                    <DataForm
                      method="PATCH"
                      endpoint={`/org/payment-details/${d.id}`}
                      extra={{ kind: d.kind }}
                      submit="Save"
                      reset={false}
                      fields={d.kind === 'bank' ? bankFields(d) : noteFields(d)}
                    />
                  </ModalButton>
                  {!d.isDefault && (
                    <ActionButton
                      label="Make default"
                      endpoint={`/org/payment-details/${d.id}/default`}
                    />
                  )}
                  {(!d.isDefault || details.length === 1) && (
                    <ActionButton
                      label="Delete"
                      method="DELETE"
                      endpoint={`/org/payment-details/${d.id}`}
                      confirm={`Delete ${d.label}? Institutes and campuses that use it go back to the default.`}
                      tone="danger"
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">
            None yet. Until you add one, vouchers tell families to pay at the school office.
          </p>
        )}
        <div className="row">
          <ModalButton label="Add bank account" title="Add a bank account">
            <DataForm
              endpoint="/org/payment-details"
              extra={{ kind: 'bank' }}
              submit="Add bank account"
              done="Added."
              fields={bankFields()}
            />
          </ModalButton>
          <ModalButton
            label="Add payment note"
            title="Add a payment note"
            className="btn secondary"
          >
            <DataForm
              endpoint="/org/payment-details"
              extra={{ kind: 'note' }}
              submit="Add note"
              done="Added."
              fields={noteFields()}
            />
          </ModalButton>
        </div>
      </Card>

      {details.length > 1 && def && (
        <Card title="Which entry each place uses">
          <p className="muted">
            A campus uses its own choice, else its institute's, else the default ({def.label}).
          </p>
          {institutes.map((i) => {
            const own = i.paymentDetailId ? byId.get(i.paymentDetailId) : undefined;
            return (
              <div key={i.id} className="stack-sm">
                <h3>{i.name}</h3>
                {pick(i.id, 'Whole institute', i.paymentDetailId, `Default (${def.label})`)}
                {i.campusPayments.length > 1 &&
                  i.campusPayments.map((c) =>
                    pick(
                      i.id,
                      c.name,
                      c.paymentDetailId,
                      `Same as the institute (${(own ?? def).label})`,
                      c.id,
                    ),
                  )}
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
