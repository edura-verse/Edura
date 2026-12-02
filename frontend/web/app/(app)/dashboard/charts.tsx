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
/** 1250000 minor -> "12.5K" (rupees, for axis ticks) */
const compact = (minor: number) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(
    minor / 100,
  );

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
  const ticks = [lo, Math.round((lo + 100) / 2), 100];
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
        aria-label={`Attendance on the last ${n} school days, latest ${last.percent}%`}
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
        <path className="line" d={path} />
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
        <text className="end" x={x(n - 1) + 10} y={y(last.percent)} dy="0.35em">
          {last.percent}%
        </text>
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

export function FeesByMonth({ months }: { months: { month: string; collectedMinor: number }[] }) {
  const top = niceMax(Math.max(...months.map((m) => m.collectedMinor)));
  const ticks = [0, top / 2, top];
  const slot = plotW / months.length;
  const bw = 24;
  const y = (v: number) => PAD.t + plotH - (v * plotH) / top;
  const cur = months.length - 1;
  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Fees collected in each of the last six months"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text className="tick" x={PAD.l - 8} y={y(t)} dy="0.35em" textAnchor="end">
              {compact(t)}
            </text>
          </g>
        ))}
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
              <text
                className={i === cur ? 'tick cur' : 'tick'}
                x={cx}
                y={H - 8}
                textAnchor="middle"
              >
                {monthLabel(m.month)}
              </text>
              {i === cur && (
                <text className="end" x={cx} y={y(m.collectedMinor) - 8} textAnchor="middle">
                  {compact(m.collectedMinor)}
                </text>
              )}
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

/** One whole split into parts: a thin segmented bar with a legend that carries every figure. */
export function Segments({
  label,
  parts,
}: {
  label: string;
  parts: { key: string; label: string; value: number; color: string; note?: string }[];
}) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div className="segments">
      <div className="seg-bar" role="img" aria-label={label}>
        {shown.map((p) => (
          <span
            key={p.key}
            title={`${p.label}: ${p.value}`}
            style={{ flexGrow: p.value, background: p.color }}
          />
        ))}
      </div>
      <ul className="seg-legend">
        {parts.map((p) => (
          <li key={p.key}>
            <span className="key" style={{ background: p.color }} />
            <span>{p.label}</span>
            <span className="num">
              {p.value}
              {total > 0 && <small> · {Math.round((100 * p.value) / total)}%</small>}
            </span>
            {p.note && <small className="note">{p.note}</small>}
          </li>
        ))}
      </ul>
    </div>
  );
}
