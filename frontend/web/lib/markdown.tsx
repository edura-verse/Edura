import type { ReactNode } from 'react';

/**
 * Lesson text with a little formatting and no HTML: paragraphs, "# " and "## " headings, "- " lists,
 * **bold**, *italic* and links. Everything is built as React elements, so nothing a teacher types
 * can inject markup or script.
 */
const INLINE = /(\*\*[^*]+\*\*|\*[^*]+\*|https?:\/\/[^\s<>"]+)/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, n) => {
    const key = `${n}-${part.slice(0, 8)}`;
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (/^\*[^*]+\*$/.test(part)) return <em key={key}>{part.slice(1, -1)}</em>;
    if (/^https?:\/\//.test(part)) {
      return (
        <a key={key} href={part} target="_blank" rel="noopener noreferrer">
          {part}
        </a>
      );
    }
    return part;
  });
}

export function Lite({ text }: { text: string }) {
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <div className="lite">
      {blocks.map((b, i) => {
        const key = `b${i}`;
        const lines = b.split('\n');
        if (lines.every((l) => /^- /.test(l))) {
          return (
            <ul key={key}>
              {lines
                .map((l, j) => ({ id: `${key}-${j}`, text: l }))
                .map((item) => (
                  <li key={item.id}>{inline(item.text.slice(2))}</li>
                ))}
            </ul>
          );
        }
        if (/^## /.test(b)) return <h3 key={key}>{inline(b.slice(3))}</h3>;
        if (/^# /.test(b)) return <h2 key={key}>{inline(b.slice(2))}</h2>;
        return <p key={key}>{inline(b)}</p>;
      })}
    </div>
  );
}

/** The same text without its formatting marks and links, for reading aloud. */
export function plain(text: string): string {
  return text
    .replace(/https?:\/\/[^\s<>"]+/g, '')
    .replace(/^(#{1,2} |- )/gm, '')
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, '$1')
    .trim();
}
