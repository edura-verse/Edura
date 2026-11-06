/** A small percentage bar; "No records" when nothing has been marked. */
export function Bar({ percent }: { percent: number | null }) {
  if (percent === null) return <p className="muted">No records yet</p>;
  const tone = percent >= 85 ? 'good' : percent >= 70 ? 'mid' : 'low';
  return (
    <div className="meter">
      <div className="bar" role="img" aria-label={`${percent} percent`}>
        <span className={`bar-fill ${tone}`} style={{ width: `${percent}%` }} />
      </div>
      <strong>{percent}%</strong>
    </div>
  );
}
