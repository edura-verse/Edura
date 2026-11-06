'use client';

/** Builds the CSV in the browser from the rows already on screen. Cells starting with = + - @ are neutralised. */
export function CsvButton({ rows, name }: { rows: (string | number)[][]; name: string }) {
  const cell = (v: string | number) => {
    const s = String(v);
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return (
    <button
      type="button"
      className="btn secondary"
      onClick={() => {
        const blob = new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], {
          type: 'text/csv;charset=utf-8',
        });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${name.replace(/[^\w-]+/g, '_')}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
      }}
    >
      Download CSV
    </button>
  );
}
