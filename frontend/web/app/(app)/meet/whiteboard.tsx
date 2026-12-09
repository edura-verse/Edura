'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { IconType } from 'react-icons';
import {
  LuArrowUpRight,
  LuCircle,
  LuDownload,
  LuEraser,
  LuGrid3X3,
  LuHand,
  LuHighlighter,
  LuImage,
  LuMinus,
  LuMousePointer2,
  LuPencil,
  LuRedo2,
  LuSquare,
  LuTrash2,
  LuTriangle,
  LuType,
  LuUndo2,
  LuZoomIn,
  LuZoomOut,
} from 'react-icons/lu';
import {
  applyOp,
  type Board,
  bounds,
  draw,
  exportBoard,
  hit,
  imageToDataUrl,
  type Kind,
  moved,
  newId,
  type Obj,
  type Op,
} from '../../../lib/board';
import { messageFor, send } from '../../../lib/client';

type Tool = Kind | 'select' | 'eraser' | 'hand';
export type OpsListener = (ops: { seq: number; op: Op }[]) => void;

const COLORS = ['#1f2a24', '#b1263b', '#1f5fbf', '#1d6f46', '#b4470f', '#7a3fb0'];
const TOOLS: { t: Tool; label: string; icon: IconType; host?: boolean }[] = [
  { t: 'select', label: 'Select and move', icon: LuMousePointer2 },
  { t: 'pen', label: 'Pen', icon: LuPencil },
  { t: 'hl', label: 'Highlighter', icon: LuHighlighter },
  { t: 'eraser', label: 'Eraser', icon: LuEraser },
  { t: 'text', label: 'Text', icon: LuType },
  { t: 'line', label: 'Line', icon: LuMinus },
  { t: 'arrow', label: 'Arrow', icon: LuArrowUpRight },
  { t: 'rect', label: 'Rectangle', icon: LuSquare },
  { t: 'ellipse', label: 'Circle', icon: LuCircle },
  { t: 'tri', label: 'Triangle', icon: LuTriangle },
  { t: 'hand', label: 'Move the view', icon: LuHand },
];
const BACKGROUNDS = ['plain', 'grid', 'lines'] as const;
/** Ops are sent in small batches: one request per ~quarter second while drawing. */
const FLUSH_MS = 250;
const MAX_BATCH_CHARS = 200_000;

/**
 * The meeting whiteboard. Live: loads the board, applies everyone's ops in the server's order and
 * sends my changes as small ops. Read-only (meeting history): shows a saved board for export.
 */
export function Whiteboard({
  meetingId,
  title,
  me,
  host,
  canEdit,
  subscribe,
  saved,
}: {
  meetingId: string;
  title: string;
  me: string;
  host: boolean;
  canEdit: boolean;
  /** Live ops from the room's event stream. Absent in read-only mode. */
  subscribe?: (fn: OpsListener) => () => void;
  /** A saved board to show read-only. */
  saved?: Board;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const board = useRef<Board>(saved ? { ...saved } : {});
  const seq = useRef(0);
  const loaded = useRef(!!saved);
  const early = useRef<{ seq: number; op: Op }[]>([]);
  const view = useRef({ x: 0, y: 0, z: 1 });
  const outbox = useRef<Op[]>([]);
  const history = useRef<{ undo: Op; redo: Op }[]>([]);
  const future = useRef<{ undo: Op; redo: Op }[]>([]);
  const drag = useRef<{
    kind: 'draw' | 'move' | 'pan' | 'erase';
    obj?: Obj;
    start: { x: number; y: number };
    before?: Obj;
    erased?: Obj[];
  } | null>(null);
  const [tool, setTool] = useState<Tool>(canEdit ? 'pen' : 'hand');
  const [color, setColor] = useState(COLORS[0] as string);
  const [width, setWidth] = useState(3);
  const [bg, setBg] = useState<(typeof BACKGROUNDS)[number]>('grid');
  const [selected, setSelected] = useState<string | null>(null);
  const [typing, setTyping] = useState<{ x: number; y: number; sx: number; sy: number } | null>(
    null,
  );
  const [err, setErr] = useState<string | null>(null);
  const [, bump] = useState(0);

  const paint = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    const dpr = window.devicePixelRatio || 1;
    const { x, y, z } = view.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -x * dpr * z, -y * dpr * z);
    if (bg !== 'plain') {
      const step = 32;
      const w = c.width / dpr / z;
      const h = c.height / dpr / z;
      ctx.strokeStyle = '#e6ece8';
      ctx.lineWidth = 1 / z;
      ctx.beginPath();
      for (let gy = Math.floor(y / step) * step; gy < y + h; gy += step) {
        ctx.moveTo(x, gy);
        ctx.lineTo(x + w, gy);
      }
      if (bg === 'grid')
        for (let gx = Math.floor(x / step) * step; gx < x + w; gx += step) {
          ctx.moveTo(gx, y);
          ctx.lineTo(gx, y + h);
        }
      ctx.stroke();
    }
    draw(ctx, board.current, () => requestAnimationFrame(paint));
    const sel = selected && board.current[selected];
    if (sel) {
      const r = bounds(sel);
      ctx.setLineDash([6 / z, 4 / z]);
      ctx.strokeStyle = '#298559';
      ctx.lineWidth = 1.5 / z;
      ctx.strokeRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8);
      ctx.setLineDash([]);
    }
    if (drag.current?.kind === 'draw' && drag.current.obj) draw(ctx, { p: drag.current.obj });
  }, [bg, selected]);

  // Size the canvas to its box (sharp on high-density screens) and redraw on resize.
  useEffect(() => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w) return;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.max(1, Math.round(w.clientWidth * dpr));
      c.height = Math.max(1, Math.round(w.clientHeight * dpr));
      paint();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(w);
    fit();
    return () => ro.disconnect();
  }, [paint]);

  const reload = useCallback(async () => {
    const r = await fetch(`/api/meetings/${meetingId}/board`, { credentials: 'same-origin' });
    if (!r.ok) return;
    const b = (await r.json()) as { seq: number; objects: Board };
    board.current = b.objects;
    seq.current = b.seq;
    loaded.current = true;
    for (const e of early.current)
      if (e.seq > seq.current) {
        applyOp(board.current, e.op);
        seq.current = e.seq;
      }
    early.current = [];
    paint();
    bump((n) => n + 1);
  }, [meetingId, paint]);

  // Live: load the board, then apply ops from the stream in the server's order.
  useEffect(() => {
    if (!subscribe) return;
    const off = subscribe((ops) => {
      if (!loaded.current) {
        early.current.push(...ops);
        return;
      }
      for (const e of ops) {
        if (e.seq <= seq.current) continue;
        applyOp(board.current, e.op);
        seq.current = e.seq;
      }
      requestAnimationFrame(paint);
    });
    void reload();
    return off;
  }, [subscribe, reload, paint]);

  // Batched sending; a refused op (permissions changed) reloads the board from the server.
  useEffect(() => {
    if (!subscribe) return;
    const id = setInterval(async () => {
      if (!outbox.current.length) return;
      const batch: Op[] = [];
      let size = 0;
      while (outbox.current.length && batch.length < 50) {
        const n = JSON.stringify(outbox.current[0]).length;
        if (batch.length && size + n > MAX_BATCH_CHARS) break;
        batch.push(outbox.current.shift() as Op);
        size += n;
      }
      const { ok, data } = await send('POST', `/meetings/${meetingId}/board`, { ops: batch });
      if (!ok) setErr(messageFor(data.code as string | undefined));
      if (!ok || (data.refused as number) > 0) void reload();
    }, FLUSH_MS);
    return () => clearInterval(id);
  }, [meetingId, subscribe, reload]);

  /** Applies my change locally at once and queues it for everyone. */
  const commit = (op: Op, undo: Op) => {
    applyOp(board.current, op);
    outbox.current.push(op);
    history.current.push({ undo, redo: op });
    future.current = [];
    paint();
    bump((n) => n + 1);
  };
  const replay = (from: typeof history, to: typeof future, pick: 'undo' | 'redo') => {
    const e = from.current.pop();
    if (!e) return;
    const op = e[pick];
    applyOp(board.current, op);
    outbox.current.push(op);
    to.current.push(e);
    paint();
    bump((n) => n + 1);
  };
  const mine = (o: Obj) => host || o.by === me || !o.by;

  const toBoard = (e: { clientX: number; clientY: number }) => {
    const r = (canvas.current as HTMLCanvasElement).getBoundingClientRect();
    const { x, y, z } = view.current;
    return {
      x: x + (e.clientX - r.left) / z,
      y: y + (e.clientY - r.top) / z,
      sx: e.clientX - r.left,
      sy: e.clientY - r.top,
    };
  };

  const onDown = (e: React.PointerEvent) => {
    if (!subscribe && tool !== 'hand') return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toBoard(e);
    const round = (n: number) => Math.round(n * 10) / 10;
    if (tool === 'hand' || e.button === 1 || !canEdit) {
      drag.current = { kind: 'pan', start: { x: e.clientX, y: e.clientY } };
      return;
    }
    if (tool === 'text') {
      setTyping({ x: p.x, y: p.y, sx: p.sx, sy: p.sy });
      return;
    }
    if (tool === 'select') {
      const o = hit(board.current, p.x, p.y, 6 / view.current.z);
      setSelected(o && mine(o) ? o.id : null);
      if (o && mine(o)) drag.current = { kind: 'move', obj: o, before: o, start: p };
      return;
    }
    if (tool === 'eraser') {
      drag.current = { kind: 'erase', start: p, erased: [] };
      onMove(e);
      return;
    }
    const base = { id: newId(), c: color, s: tool === 'hl' ? Math.max(width * 4, 12) : width };
    const obj: Obj = ['pen', 'hl'].includes(tool)
      ? { ...base, k: tool as Kind, pts: [round(p.x), round(p.y)] }
      : ['line', 'arrow'].includes(tool)
        ? { ...base, k: tool as Kind, pts: [round(p.x), round(p.y), round(p.x), round(p.y)] }
        : { ...base, k: tool as Kind, x: round(p.x), y: round(p.y), w: 0, h: 0 };
    drag.current = { kind: 'draw', obj, start: p };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toBoard(e);
    const round = (n: number) => Math.round(n * 10) / 10;
    if (d.kind === 'pan') {
      view.current.x -= (e.clientX - d.start.x) / view.current.z;
      view.current.y -= (e.clientY - d.start.y) / view.current.z;
      d.start = { x: e.clientX, y: e.clientY };
    } else if (d.kind === 'erase') {
      const o = hit(board.current, p.x, p.y, 8 / view.current.z);
      if (o && mine(o)) {
        d.erased?.push(o);
        delete board.current[o.id];
      }
    } else if (d.kind === 'move' && d.before) {
      d.obj = moved(d.before, round(p.x - d.start.x), round(p.y - d.start.y));
      board.current[d.obj.id] = d.obj;
    } else if (d.kind === 'draw' && d.obj) {
      const o = d.obj;
      if (o.k === 'pen' || o.k === 'hl') {
        const pts = o.pts as number[];
        const lx = pts[pts.length - 2] as number;
        const ly = pts[pts.length - 1] as number;
        // Skip points closer than ~1.5 screen px: smaller ops, same look.
        if (Math.hypot(p.x - lx, p.y - ly) * view.current.z > 1.5 && pts.length < 3998)
          pts.push(round(p.x), round(p.y));
      } else if (o.pts) {
        o.pts = [o.pts[0] as number, o.pts[1] as number, round(p.x), round(p.y)];
      } else {
        o.w = round(p.x - (o.x ?? 0));
        o.h = round(p.y - (o.y ?? 0));
      }
    }
    requestAnimationFrame(paint);
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'draw' && d.obj) {
      let o = d.obj;
      // Shapes are stored with a positive size.
      if (o.w !== undefined && o.h !== undefined) {
        const r = bounds(o);
        o = { ...o, x: r.x, y: r.y, w: r.w, h: r.h };
        if (r.w < 2 && r.h < 2) return paint();
      }
      commit({ t: 'put', o: [o] }, { t: 'del', ids: [o.id] });
    } else if (d.kind === 'erase' && d.erased?.length) {
      const ids = d.erased.map((o) => o.id);
      outbox.current.push({ t: 'del', ids });
      history.current.push({ undo: { t: 'put', o: d.erased }, redo: { t: 'del', ids } });
      future.current = [];
      bump((n) => n + 1);
    } else if (d.kind === 'move' && d.obj && d.before && d.obj !== d.before) {
      commit({ t: 'put', o: [d.obj] }, { t: 'put', o: [d.before] });
    }
    paint();
  };

  const zoom = (k: number, at?: { sx: number; sy: number }) => {
    const v = view.current;
    const c = canvas.current as HTMLCanvasElement;
    const sx = at?.sx ?? c.clientWidth / 2;
    const sy = at?.sy ?? c.clientHeight / 2;
    const z = Math.min(4, Math.max(0.25, v.z * k));
    v.x += sx / v.z - sx / z;
    v.y += sy / v.z - sy / z;
    v.z = z;
    paint();
    bump((n) => n + 1);
  };

  const addText = (text: string) => {
    if (typing && text.trim()) {
      const o: Obj = {
        id: newId(),
        k: 'text',
        c: color,
        s: width,
        x: typing.x,
        y: typing.y,
        text: text.slice(0, 500),
      };
      commit({ t: 'put', o: [o] }, { t: 'del', ids: [o.id] });
    }
    setTyping(null);
  };

  const addImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const img = await imageToDataUrl(file);
      const c = canvas.current as HTMLCanvasElement;
      const k = Math.min(1, 480 / Math.max(img.w, img.h));
      const v = view.current;
      const o: Obj = {
        id: newId(),
        k: 'img',
        c: '#000000',
        s: 1,
        src: img.src,
        x: Math.round(v.x + c.clientWidth / 2 / v.z - (img.w * k) / 2),
        y: Math.round(v.y + c.clientHeight / 2 / v.z - (img.h * k) / 2),
        w: Math.round(img.w * k),
        h: Math.round(img.h * k),
      };
      commit({ t: 'put', o: [o] }, { t: 'del', ids: [o.id] });
    } catch {
      setErr('That picture could not be added. Try a smaller JPG or PNG.');
    }
  };

  const removeSelected = () => {
    const o = selected ? board.current[selected] : undefined;
    if (!o) return;
    setSelected(null);
    commit({ t: 'del', ids: [o.id] }, { t: 'put', o: [o] });
  };

  const live = !!subscribe;
  return (
    <div className="wb">
      {live && (canEdit || host) && (
        <div className="wb-tools" role="toolbar" aria-label="Whiteboard tools">
          {canEdit &&
            TOOLS.map(({ t, label, icon: I }) => (
              <button
                key={t}
                type="button"
                className={`wb-btn${tool === t ? ' on' : ''}`}
                aria-pressed={tool === t}
                title={label}
                aria-label={label}
                onClick={() => {
                  setTool(t);
                  if (t !== 'select') setSelected(null);
                }}
              >
                <I />
              </button>
            ))}
          {canEdit && host && (
            <label className="wb-btn" title="Insert a picture" aria-label="Insert a picture">
              <LuImage />
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => {
                  void addImage(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
          )}
          {canEdit && (
            <>
              <span className="wb-sep" />
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`wb-swatch${color === c ? ' on' : ''}`}
                  style={{ background: c }}
                  aria-label={`Colour ${c}`}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                />
              ))}
              <label className="wb-width" title="Pen thickness">
                <span className="sr-only">Pen thickness</span>
                <input
                  type="range"
                  min={1}
                  max={24}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                />
              </label>
              <span className="wb-sep" />
              <button
                type="button"
                className="wb-btn"
                title="Undo"
                aria-label="Undo"
                disabled={!history.current.length}
                onClick={() => replay(history, future, 'undo')}
              >
                <LuUndo2 />
              </button>
              <button
                type="button"
                className="wb-btn"
                title="Redo"
                aria-label="Redo"
                disabled={!future.current.length}
                onClick={() => replay(future, history, 'redo')}
              >
                <LuRedo2 />
              </button>
              {selected && (
                <button
                  type="button"
                  className="wb-btn"
                  title="Delete selected"
                  aria-label="Delete selected"
                  onClick={removeSelected}
                >
                  <LuTrash2 />
                </button>
              )}
            </>
          )}
          {host && (
            <button
              type="button"
              className="wb-btn danger"
              title="Clear the board"
              aria-label="Clear the board"
              onClick={() => {
                const all = Object.values(board.current);
                if (all.length) commit({ t: 'clear' }, { t: 'put', o: all });
              }}
            >
              Clear
            </button>
          )}
        </div>
      )}
      <div
        className={`wb-canvas tool-${canEdit ? tool : 'hand'}`}
        ref={wrap}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) {
            view.current.x += e.deltaX / view.current.z;
            view.current.y += e.deltaY / view.current.z;
            paint();
            return;
          }
          const r = (canvas.current as HTMLCanvasElement).getBoundingClientRect();
          zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, { sx: e.clientX - r.left, sy: e.clientY - r.top });
        }}
      >
        <canvas
          ref={canvas}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={(e) => {
            if ((e.key === 'Delete' || e.key === 'Backspace') && selected) removeSelected();
          }}
          tabIndex={0}
          aria-label={`Whiteboard: ${title}`}
        />
        {typing && (
          <textarea
            className="wb-text"
            style={{
              left: typing.sx,
              top: typing.sy,
              color,
              fontSize: (12 + width * 2) * view.current.z,
            }}
            // biome-ignore lint/a11y/noAutofocus: the person just clicked here to type
            autoFocus
            aria-label="Text to add"
            maxLength={500}
            onBlur={(e) => addText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setTyping(null);
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                addText(e.currentTarget.value);
              }
            }}
          />
        )}
        <div className="wb-corner">
          <button
            type="button"
            className="wb-btn"
            title="Zoom out"
            aria-label="Zoom out"
            onClick={() => zoom(1 / 1.25)}
          >
            <LuZoomOut />
          </button>
          <span className="wb-zoom">{Math.round(view.current.z * 100)}%</span>
          <button
            type="button"
            className="wb-btn"
            title="Zoom in"
            aria-label="Zoom in"
            onClick={() => zoom(1.25)}
          >
            <LuZoomIn />
          </button>
          <button
            type="button"
            className="wb-btn"
            title={`Background: ${bg}`}
            aria-label="Change the background"
            onClick={() =>
              setBg(
                BACKGROUNDS[
                  (BACKGROUNDS.indexOf(bg) + 1) % BACKGROUNDS.length
                ] as (typeof BACKGROUNDS)[number],
              )
            }
          >
            <LuGrid3X3 />
          </button>
          <button
            type="button"
            className="wb-btn"
            title="Download as PNG"
            onClick={() => void exportBoard(board.current, 'png', title)}
          >
            <LuDownload /> PNG
          </button>
          <button
            type="button"
            className="wb-btn"
            title="Download as PDF"
            onClick={() => void exportBoard(board.current, 'pdf', title)}
          >
            <LuDownload /> PDF
          </button>
        </div>
      </div>
      {err && (
        <p role="alert" className="alert wb-err">
          {err}{' '}
          <button type="button" className="btn small ghost" onClick={() => setErr(null)}>
            Dismiss
          </button>
        </p>
      )}
    </div>
  );
}
