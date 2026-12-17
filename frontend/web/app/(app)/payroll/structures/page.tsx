import { apiGet, can } from '../../../../lib/session';
import { ActionButton, DataForm, type Field } from '../../kit';
import { ModalButton } from '../../modal-button';
import { PageHead, Pill, SideCard, Table } from '../../ui';
import { payrollPage } from '../shared';

export const metadata = { title: 'Salary Structures' };

interface Component {
  id: string;
  name: string;
  kind: string;
  active: boolean;
}
interface Structure {
  id: string;
  name: string;
  active: boolean;
  componentIds: string[];
  staffCount: number;
}

export default async function Structures() {
  const { session, blocked } = await payrollPage('payroll:read', 'Salary Structures');
  if (blocked) return blocked;
  const [rows, components] = await Promise.all([
    apiGet<Structure[]>('/payroll/structures'),
    apiGet<Component[]>('/payroll/components'),
  ]);
  const comps = components ?? [];
  const name = new Map(comps.map((c) => [c.id, c.name]));
  const manage = can(session, 'payroll:manage');
  const fields = (s?: Structure): Field[] => [
    {
      name: 'name',
      label: 'Name',
      required: true,
      maxLength: 80,
      defaultValue: s?.name,
      placeholder: 'e.g. Teaching staff',
    },
    {
      name: 'componentIds',
      label: 'Components in this structure',
      type: 'checks',
      defaultValue: s?.componentIds,
      options: comps
        .filter((c) => c.active || s?.componentIds.includes(c.id))
        .map((c) => ({
          value: c.id,
          label: `${c.name} (${c.kind === 'earning' ? 'earning' : 'deduction'})`,
        })),
    },
    ...(s
      ? [{ name: 'active', label: 'In use', type: 'checkbox' as const, defaultValue: s.active }]
      : []),
  ];
  return (
    <div className="stack">
      <PageHead
        title="Salary Structures"
        sub="A structure is a ready-made list of components, such as one for teaching staff and one for support staff. Staff are given a structure on their salary profile."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Structures"
          unit={['structure', 'structures']}
          rows={rows ?? []}
          id={(s) => s.id}
          empty="No structures yet."
          cols={[
            { h: 'Name', r: (s) => s.name },
            {
              h: 'Components',
              r: (s) =>
                s.componentIds.length ? (
                  s.componentIds
                    .map((id) => name.get(id) ?? '')
                    .filter(Boolean)
                    .join(', ')
                ) : (
                  <span className="muted">None</span>
                ),
            },
            { h: 'Staff', r: (s) => s.staffCount },
            {
              h: 'Status',
              r: (s) => (
                <Pill tone={s.active ? 'ok' : undefined}>{s.active ? 'In use' : 'Not in use'}</Pill>
              ),
            },
            ...(manage
              ? [
                  {
                    h: '',
                    right: true,
                    r: (s: Structure) => (
                      <div className="row">
                        <ModalButton
                          label="Edit"
                          title={`Edit ${s.name}`}
                          icon={null}
                          className="btn small secondary"
                        >
                          <DataForm
                            endpoint={`/payroll/structures/${s.id}`}
                            method="PUT"
                            submit="Save"
                            fields={fields(s)}
                            reset={false}
                          />
                        </ModalButton>
                        <ActionButton
                          label={s.active ? 'Stop using' : 'Use again'}
                          method="PUT"
                          endpoint={`/payroll/structures/${s.id}`}
                          body={{ name: s.name, componentIds: s.componentIds, active: !s.active }}
                        />
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="clipboard" title="Add a structure">
              {comps.length === 0 ? (
                <p className="empty">Add some salary components first.</p>
              ) : (
                <DataForm
                  endpoint="/payroll/structures"
                  submit="+ Add structure"
                  fields={fields()}
                  done="Structure added."
                />
              )}
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
