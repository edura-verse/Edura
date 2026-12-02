import { apiGet, requireSession } from '../../../../../lib/session';
import { PageHead } from '../../../ui';

export const metadata = { title: 'Who are these codes?' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * AI apps get people as codes (P-...), never names. Their answers link here; signed in to Edura,
 * the owner of that AI app connection sees who each code is. The names never go to the AI app.
 */
export default async function RevealCodes({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; d?: string; codes?: string }>;
}) {
  await requireSession();
  const { c = '', d = '', codes = '' } = await searchParams;
  const valid = UUID.test(c) && DAY.test(d);
  const rows =
    valid && codes.trim()
      ? await apiGet<{ code: string; name: string | null }[]>(
          `/ai-connections/${c}/reveal?day=${d}&codes=${encodeURIComponent(codes)}`,
        )
      : null;
  return (
    <div className="stack narrow">
      <PageHead
        title="Who are these codes?"
        sub="Your AI app sees people only as codes, never their names. Here, in Edura, you can see who they are. Codes change every day and differ for each AI app you connect."
      />
      {!valid ? (
        <p className="alert">Open this page from the link at the end of an AI app answer.</p>
      ) : (
        <section className="card card-body">
          <form className="form" method="get">
            <input type="hidden" name="c" value={c} />
            <input type="hidden" name="d" value={d} />
            <label>
              Codes from the answer of {d}
              <textarea
                name="codes"
                rows={3}
                defaultValue={codes}
                placeholder="P-1A2B3C4D5E, P-..."
              />
            </label>
            <button className="btn" type="submit">
              Show names
            </button>
          </form>
          {codes.trim() && !rows && (
            <p role="alert" className="alert">
              Edura could not read those codes. Check they are copied whole (P- and 10 letters or
              digits), at most 100 at a time, from an AI app you still have connected.
            </p>
          )}
          {rows && (
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.code}>
                    <td>
                      <code>{r.code}</code>
                    </td>
                    <td>
                      {r.name ?? <span className="hint">Not found (another day or AI app?)</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
