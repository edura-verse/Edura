import { Tel } from './ui';

export interface Payment {
  contact: string | null;
  instructions: string | null;
  qr: string | null;
}

/** A QR code or written details are a way to pay. A contact number alone is not. */
export const canPay = (p: Payment) => Boolean(p.qr || p.instructions);

/** wa.me wants the number in international form, digits only. */
// ponytail: assumes a Pakistani number when it starts with 0 (Edura's payment contact is one).
export function whatsappNumber(contact: string | null | undefined): string | null {
  const d = (contact ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('0')) return `92${d.slice(1)}`;
  return d;
}

/** Edura's QR code, number and instructions: whichever of them Edura has set. */
export function PayDetails({ payment }: { payment: Payment }) {
  return (
    <div className="stack-sm">
      {payment.qr && (
        // biome-ignore lint/performance/noImgElement: a data URL from Edura's payment settings
        <img src={payment.qr} alt="Edura payment QR code" className="pay-qr" />
      )}
      {payment.instructions && <p className="pay-how">{payment.instructions}</p>}
      {payment.contact && (
        <p className="muted">
          Edura:{' '}
          <strong>
            <Tel n={payment.contact} />
          </strong>{' '}
          (WhatsApp or SMS)
        </p>
      )}
    </div>
  );
}

/** Edura has set up no way to pay: say so, and never show payment steps that cannot be followed. */
export function NoPayment({
  payment,
  keeps,
  message,
}: {
  payment: Payment;
  /** What stays as it is meanwhile, e.g. "your students stay on the quote". */
  keeps: string;
  /** Prefilled WhatsApp message to Edura. */
  message: string;
}) {
  const wa = whatsappNumber(payment.contact);
  return (
    <div className="stack-sm">
      <p className="notice">
        Edura has not set up its payment details yet, so this cannot be paid here. Contact Edura
        support; {keeps}.
      </p>
      {wa && (
        <a
          className="btn whatsapp fit"
          href={`https://wa.me/${wa}?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Contact Edura support
        </a>
      )}
    </div>
  );
}
