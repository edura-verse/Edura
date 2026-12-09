import { z } from 'zod';

/**
 * The whiteboard is a set of objects keyed by a client-made id, drawn in insertion order. Changes
 * travel as small ops (whole objects, never the canvas): `put` adds or replaces objects, `del`
 * removes them, `clear` empties the board. The server gives every op a sequence number and all
 * clients apply ops in that order, so concurrent edits settle the same way everywhere: the later
 * op wins for that object (objects are independent, so nothing else is affected).
 */
const n = z.number().finite().min(-100_000).max(100_000);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const base = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  c: color,
  /** Stroke width. */
  s: z.number().min(1).max(80),
};
const box = { x: n, y: n, w: n, h: n };
// A data URL of a raster image the browser resized (never SVG, which can carry script).
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
// Fits the API's 256 KB JSON body limit with room for the rest of the batch.
export const MAX_IMAGE_CHARS = 200_000;

export const objectSchema = z.discriminatedUnion('k', [
  z.object({ ...base, k: z.enum(['pen', 'hl']), pts: z.array(n).min(2).max(4000) }),
  z.object({ ...base, k: z.enum(['line', 'arrow']), pts: z.array(n).length(4) }),
  z.object({ ...base, k: z.enum(['rect', 'ellipse', 'tri']), ...box }),
  z.object({ ...base, k: z.literal('text'), x: n, y: n, text: z.string().min(1).max(500) }),
  z.object({
    ...base,
    k: z.literal('img'),
    ...box,
    src: z.string().max(MAX_IMAGE_CHARS).regex(IMAGE),
  }),
]);
export type BoardObject = z.infer<typeof objectSchema> & { by?: string };

export const opSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('put'), o: z.array(objectSchema).min(1).max(50) }),
  z.object({ t: z.literal('del'), ids: z.array(base.id).min(1).max(500) }),
  z.object({ t: z.literal('clear') }),
]);
export type BoardOp = z.infer<typeof opSchema>;

export type Board = Record<string, BoardObject>;

/** Applies one op in place. `by` on put objects is set by the server, never taken from the client. */
export function applyOp(board: Board, op: BoardOp): void {
  if (op.t === 'clear') for (const k of Object.keys(board)) delete board[k];
  else if (op.t === 'del') for (const id of op.ids) delete board[id];
  else for (const o of op.o) board[o.id] = o;
}

/**
 * Whether this person may make this change. The host may do anything. A student may only when the
 * host turned on collaborative mode, and then only add or change their own objects (no images, no
 * clearing the board).
 */
export function allowed(
  board: Board,
  op: BoardOp,
  who: { userId: string; host: boolean; canDraw: boolean },
): boolean {
  if (who.host) return true;
  if (!who.canDraw || op.t === 'clear') return false;
  const own = (id: string) => {
    const o = board[id];
    return !o || o.by === who.userId;
  };
  if (op.t === 'del') return op.ids.every((id) => board[id]?.by === who.userId);
  return op.o.every((o) => o.k !== 'img' && own(o.id));
}

/** Stamps the author on objects new to the board; a changed object keeps its first author. */
export function stamp(board: Board, op: BoardOp, userId: string): BoardOp {
  if (op.t !== 'put') return op;
  return { t: 'put', o: op.o.map((o) => ({ ...o, by: board[o.id]?.by ?? userId })) };
}
