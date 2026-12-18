import { pkr } from '../../../lib/format';

/** Dashboard charts drawn as plain SVG on the server. Hover a mark for its value (native tooltip);
 * every chart also carries a screen-reader table with the same figures. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11-05" -> "5 Nov" */
const dayLabel = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
};
/** "2026-11" -> "Nov" */
export const monthLabel = (ym: string) => MONTHS[Number(ym.split('-')[1]) - 1];

// One drawing box for both charts; the SVG scales to its card, so text stays proportional.
const W = 640;
const H = 220;
const PAD = { l: 44, r: 56, t: 16, b: 28 };
const plotW = W - PAD.l - PAD.r;
const plotH = H - PAD.t - PAD.b;

export function AttendanceTrend({
  days,
}: {
  days: { date: string; marked: number; present: number; percent: number }[];
}) {
  const n = days.length;
  // Start the scale just below the worst day so normal ups and downs are visible, never below 0.
  const lo = Math.max(0, Math.floor((Math.min(...days.map((d) => d.percent)) - 5) / 10) * 10);
  const ticks = [0, 1, 2, 3].map((i) => Math.round(lo + (i * (100 - lo)) / 3));
  const x = (i: number) => PAD.l + (n === 1 ? plotW / 2 : (i * plotW) / (n - 1));
  const y = (p: number) => PAD.t + ((100 - p) * plotH) / (100 - lo || 1);
  const path = days.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.percent)}`).join('');
  const last = days[n - 1];
  const labelled = new Set([0, Math.floor((n - 1) / 2), n - 1]);
  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Attendance on the last ${n} class days, latest ${last.percent}%`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text className="tick" x={PAD.l - 8} y={y(t)} dy="0.35em" textAnchor="end">
              {t}%
            </text>
          </g>
        ))}
        {days.map((d, i) =>
          labelled.has(i) ? (
            <text
              key={d.date}
              className="tick"
              x={x(i)}
              y={H - 8}
              textAnchor={n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
            >
              {dayLabel(d.date)}
            </text>
          ) : null,
        )}
        <path className="line" d={path} pathLength={1} />
        {days.map((d, i) => (
          <g key={d.date} className="pt">
            <title>{`${dayLabel(d.date)}: ${d.percent}% (${d.present} of ${d.marked} present or late)`}</title>
            <circle className="hit" cx={x(i)} cy={y(d.percent)} r={14} />
            <circle
              className={i === n - 1 ? 'dot last' : 'dot'}
              cx={x(i)}
              cy={y(d.percent)}
              r={4}
            />
          </g>
        ))}
      </svg>
      <table className="sr-only">
        <caption>Attendance by day</caption>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <th>{dayLabel(d.date)}</th>
              <td>{d.percent}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Round a maximum up to a clean step of its power of ten, so the half-way tick is a round number too. */
const niceMax = (v: number) => {
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * p >= v) ?? 10) * p;
};

/** A bar's label: "9.8 lakh" from a lakh (100,000 rupees) up, else the rupees. */
const short = (minor: number) =>
  minor >= 10_000_000 ? `${(minor / 10_000_000).toFixed(1)} lakh` : pkr(minor);

export function FeesByMonth({ months }: { months: { month: string; collectedMinor: number }[] }) {
  const top = niceMax(Math.max(...months.map((m) => m.collectedMinor)));
  const slot = plotW / months.length;
  const bw = Math.min(56, slot * 0.64);
  const y = (v: number) => PAD.t + plotH - (v * plotH) / top;
  const cur = months.length - 1;
  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Fees collected in each of the last six months"
      >
        {months.map((m, i) => {
          const cx = PAD.l + slot * i + slot / 2;
          const h = y(0) - y(m.collectedMinor);
          const r = Math.min(4, h);
          const x0 = cx - bw / 2;
          // Square at the baseline, 4px rounded at the top.
          const d =
            h > 0
              ? `M${x0},${y(0)}V${y(0) - h + r}Q${x0},${y(0) - h} ${x0 + r},${y(0) - h}H${x0 + bw - r}Q${x0 + bw},${y(0) - h} ${x0 + bw},${y(0) - h + r}V${y(0)}Z`
              : '';
          return (
            <g key={m.month} className="pt">
              <title>{`${monthLabel(m.month)}: ${pkr(m.collectedMinor)}`}</title>
              <rect className="hit" x={cx - slot / 2} y={PAD.t} width={slot} height={plotH} />
              {d && <path className={i === cur ? 'bar cur' : 'bar'} d={d} />}
              {h > 0 && (
                <text className="val" x={cx} y={y(0) - h - 8} textAnchor="middle">
                  {short(m.collectedMinor)}
                </text>
              )}
              <text
                className={i === cur ? 'tick cur' : 'tick'}
                x={cx}
                y={H - 8}
                textAnchor="middle"
              >
                {monthLabel(m.month)}
              </text>
            </g>
          );
        })}
      </svg>
      <table className="sr-only">
        <caption>Fees collected by month</caption>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}>
              <th>{monthLabel(m.month)}</th>
              <td>{pkr(m.collectedMinor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** How this month's vouchers stand (Figma "Vouchers at a glance"): the share paid in large type,
 * then one bar split by status. The list under it, in the same colours, is the key. */
export function ShareBar({
  parts,
  caption,
}: {
  parts: { key: string; label: string; n: number }[];
  caption: string;
}) {
  const total = parts.reduce((n, p) => n + p.n, 0);
  const paid = parts[0]?.n ?? 0;
  return (
    <figure className="share">
      <figcaption>
        <strong>{total ? Math.round((100 * paid) / total) : 0}%</strong> {caption}
      </figcaption>
      <span
        className="progress share-bar"
        role="img"
        aria-label={parts.map((p) => `${p.label}: ${p.n}`).join(', ')}
      >
        {parts.map((p) =>
          p.n ? <span key={p.key} className={`seg ${p.key}`} style={{ flexGrow: p.n }} /> : null,
        )}
      </span>
    </figure>
  );
}
