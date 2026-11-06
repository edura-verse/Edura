/** Page-loading animation: an open book whose pages keep turning. Pure CSS, no JS. */
export function BookLoader({ full }: { full?: boolean }) {
  return (
    <div className={full ? 'loader full' : 'loader'} role="status" aria-live="polite">
      <div className="book" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <p>Loading…</p>
    </div>
  );
}
