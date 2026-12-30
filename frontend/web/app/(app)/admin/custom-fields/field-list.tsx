'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { type Def, rules } from '../../custom-values';
import { ActionButton } from '../../kit';
import { Pill, Table } from '../../ui';

export interface Row {
  id: string;
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'boolean' | 'choice';
  options: string[];
  required: boolean;
  settings: NonNullable<Def['settings']>;
  position: number;
  archivedAt: string | null;
}

const TYPE = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  boolean: 'Yes / No',
  choice: 'Choice',
};

/** Reorders by swapping the positions of two neighbours. */
function Move({ from, to, label }: { from: Row; to: Row; label: 'Up' | 'Down' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn small secondary"
        aria-label={`Move ${from.label} ${label.toLowerCase()}`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const a = await send('PATCH', `/custom-fields/${from.id}`, { position: to.position });
          const b = a.ok
            ? await send('PATCH', `/custom-fields/${to.id}`, { position: from.position })
            : a;
          setBusy(false);
          if (b.ok) router.refresh();
          else setErr(messageFor(b.data.code));
        }}
      >
        {label}
      </button>
      {err && (
        <span role="alert" className="alert inline-alert">
          {err}
        </span>
      )}
    </>
  );
}

export function FieldList({ rows }: { rows: Row[] }) {
  return (
    <Table
      rows={rows}
      id={(r) => r.id}
      empty="No fields yet."
      cols={[
        {
          h: 'Field',
          r: (r) => (
            <>
              {r.label} {r.archivedAt && <Pill tone="warn">Archived</Pill>}
            </>
          ),
        },
        { h: 'Type', r: (r) => TYPE[r.type] },
        {
          h: 'Rules',
          r: (r) =>
            [r.type === 'choice' ? r.options.join(', ') : rules(r), r.settings?.unit]
              .filter(Boolean)
              .join(' · ') || '—',
        },
        { h: 'Required', r: (r) => (r.required ? 'Yes' : 'No') },
        { h: 'In letters', r: (r) => <code>{`{{custom.${r.key}}}`}</code> },
        {
          h: '',
          right: true,
          r: (r) => {
            const i = rows.indexOf(r);
            const up = rows[i - 1];
            const down = rows[i + 1];
            return (
              <div className="row">
                {up && <Move from={r} to={up} label="Up" />}
                {down && <Move from={r} to={down} label="Down" />}
                {r.archivedAt ? (
                  <ActionButton label="Restore" endpoint={`/custom-fields/${r.id}/restore`} />
                ) : (
                  <ActionButton
                    label="Archive"
                    tone="danger"
                    endpoint={`/custom-fields/${r.id}/archive`}
                    confirm={`Archive "${r.label}"? It stops appearing on forms. Values already saved are kept.`}
                  />
                )}
              </div>
            );
          },
        },
      ]}
    />
  );
}
