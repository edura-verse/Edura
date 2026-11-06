'use client';

import { DataForm } from '../../kit';

export function SubmitForm({ id, resubmit }: { id: string; resubmit: boolean }) {
  return (
    <DataForm
      endpoint={`/homework/${id}/submit`}
      submit={resubmit ? 'Replace my submission' : 'Hand in'}
      done="Handed in."
      reset={false}
      fields={[
        { name: 'answer', label: 'Your answer', type: 'textarea', maxLength: 5000 },
        { name: 'attachmentRef', label: 'Link to your file', maxLength: 300 },
      ]}
    />
  );
}
