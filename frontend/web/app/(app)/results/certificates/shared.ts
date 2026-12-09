import { messageFor } from '../../../../lib/client';

/** POSTs to an API route that answers with a PDF and saves it; returns an error message, or null. */
export async function postPdf(path: string, body: unknown, name: string): Promise<string | null> {
  try {
    const res = await fetch(`/api${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { code?: string };
      return messageFor(data.code);
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return null;
  } catch {
    return messageFor('NETWORK');
  }
}

/** Certificate kinds (backend KINDS) with their label and the title a new one starts with. */
export const KINDS: Record<string, { label: string; title: string }> = {
  merit: { label: 'Merit', title: 'Certificate of Merit' },
  attendance: { label: 'Attendance', title: 'Certificate of Attendance' },
  sports: { label: 'Sports', title: 'Certificate of Achievement in Sports' },
  completion: { label: 'Completion', title: 'Certificate of Completion' },
  position: { label: 'Position', title: '1st Position' },
  participation: { label: 'Participation', title: 'Certificate of Participation' },
  custom: { label: 'Custom', title: '' },
};
