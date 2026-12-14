import { apiGet } from '../../../../lib/session';

/** The inputs of a template, to start a form from ({} when there is none or it is another kind). */
export async function fromTemplate(id: string | undefined, kind: string) {
  if (!id) return {};
  const all =
    (await apiGet<{ id: string; kind: string; inputs: Record<string, unknown> }[]>(
      `/ai-tools/templates?kind=${kind}`,
    )) ?? [];
  return all.find((t) => t.id === id)?.inputs ?? {};
}
