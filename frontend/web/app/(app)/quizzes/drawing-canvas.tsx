'use client';

import { useEffect, useRef, useState } from 'react';
import { fileUrl } from '../media';

export interface Stroke {
  c: string;
  w: number;
  p: number[];
}
const COLOURS = ['#111827', '#dc2626', '#2563eb', '#16a34a'];
const MAX_NUMBERS = 5900; // the server accepts 6000 numbers per stroke

/**
 * A pen on a canvas. The drawing is kept as strokes (lists of points), so it is a small piece of
 * data, not a picture file. With `background`, the student draws on top of the teacher's image.
 */
export function DrawingCanvas({
  width,
  height,
  strokes,
  onChange,
  readOnly,
  background,
}: {
  width: number;
  height: number;
  strokes: Stroke[];
  onChange?: (s: Stroke[]) => void;
  readOnly?: boolean;
  background?: string | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const [colour, setColour] = useState(COLOURS[0] as string);
  const [size, setSize] = useState(3);

  // Redraw whenever the strokes change.
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    for (const s of strokes) {
      ctx.strokeStyle = s.c;
      ctx.lineWidth = s.w;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < s.p.length; i += 2) {
        const x = s.p[i] as number;
        const y = s.p[i + 1] as number;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        if (s.p.length === 2) ctx.lineTo(x + 0.1, y); // a single dot
      }
      ctx.stroke();
    }
  }, [strokes, width, height]);

  const at = (e: React.PointerEvent) => {
    const r = (ref.current as HTMLCanvasElement).getBoundingClientRect();
    return [
      Math.round(((e.clientX - r.left) / r.width) * width * 10) / 10,
      Math.round(((e.clientY - r.top) / r.height) * height * 10) / 10,
    ] as const;
  };
  const down = (e: React.PointerEvent) => {
    if (readOnly || !onChange) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    live.current = { c: colour, w: size, p: [x, y] };
    onChange([...strokes, live.current]);
  };
  const move = (e: React.PointerEvent) => {
    const s = live.current;
    if (!s || !onChange || s.p.length >= MAX_NUMBERS) return;
    const [x, y] = at(e);
    const dx = x - (s.p[s.p.length - 2] as number);
    const dy = y - (s.p[s.p.length - 1] as number);
    if (dx * dx + dy * dy < 4) return; // ignore tiny moves: keeps the drawing small
    live.current = { ...s, p: [...s.p, x, y] };
    onChange([...strokes.slice(0, -1), live.current]);
  };
  const up = () => {
    live.current = null;
  };

  return (
    <div className="drawing stack-sm">
      <div
        className="drawing-board"
        style={{ maxWidth: width, aspectRatio: `${width} / ${height}` }}
      >
        {background && (
          // biome-ignore lint/performance/noImgElement: a private, session-protected file
          <img src={fileUrl(background)} alt="" />
        )}
        <canvas
          ref={ref}
          width={width}
          height={height}
          role="img"
          aria-label={
            strokes.length ? `A drawing of ${strokes.length} strokes` : 'An empty drawing area'
          }
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
      </div>
      {!readOnly && onChange && (
        <div className="row drawing-tools">
          {COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              className="swatch"
              style={{ background: c }}
              aria-label={`Pen colour ${c}`}
              aria-pressed={c === colour}
              onClick={() => setColour(c)}
            />
          ))}
          <label className="inline">
            <span className="sr-only">Pen size</span>
            <input
              type="range"
              min={1}
              max={12}
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
            />
          </label>
          <button
            type="button"
            className="btn secondary small"
            disabled={!strokes.length}
            onClick={() => onChange(strokes.slice(0, -1))}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn secondary small"
            disabled={!strokes.length}
            onClick={() => onChange([])}
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
