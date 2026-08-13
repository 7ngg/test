/**
 * Slicing floorplans as normalized Polish expressions (Wong & Liu, 1986).
 *
 * A layout is a postfix expression over room ids with `H` and `V` cut
 * operators. Sizing is a top-down proportional split, which means the leaves
 * always tile the container exactly — rooms cannot overlap and cannot leave a
 * gap no matter how bad the search result is. That validity-by-construction
 * property is the whole reason for using this representation instead of
 * free-form rectangle placement.
 *
 * The trade-off is that slicing trees can only express guillotine-cuttable
 * layouts, so some adjacency graphs are unreachable. Adjacency is therefore a
 * scored soft constraint, and the constraint report names what it could not
 * satisfy rather than pretending it did.
 */

import type { Rect } from '../types';
import type { Rng } from './rng';
import { shuffle } from './rng';

export type CutOp = 'H' | 'V';

export type Token = { t: 'room'; id: string } | { t: 'op'; op: CutOp };

/** A postfix (Polish) expression. Length is always 2n-1 for n rooms. */
export type Polish = Token[];

export const isRoom = (tk: Token): tk is { t: 'room'; id: string } => tk.t === 'room';
export const isOp = (tk: Token): tk is { t: 'op'; op: CutOp } => tk.t === 'op';

// ---------------------------------------------------------------------------
// Validity
// ---------------------------------------------------------------------------

/**
 * A Polish expression is a valid *normalized* slicing tree when:
 *  1. it has n operands and n-1 operators,
 *  2. every prefix has more operands than operators (the balloting property),
 *  3. no two adjacent operators are the same.
 *
 * (3) is what makes the mapping from expression to layout one-to-one; without
 * it the search wanders between spellings of the same floorplan.
 */
export function isValidPolish(expr: Polish): boolean {
  if (expr.length === 0 || expr.length % 2 === 0) return false;

  let operands = 0;
  let operators = 0;

  for (let i = 0; i < expr.length; i++) {
    const tk = expr[i];
    if (isRoom(tk)) {
      operands++;
    } else {
      operators++;
      if (operators >= operands) return false; // balloting property
      const prev = expr[i - 1];
      if (prev && isOp(prev) && prev.op === tk.op) return false; // not normalized
    }
  }

  return operators === operands - 1;
}

export function roomIdsOf(expr: Polish): string[] {
  const out: string[] = [];
  for (const tk of expr) if (isRoom(tk)) out.push(tk.id);
  return out;
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

/**
 * A "staircase" expression: `a b V c H d V e H …`.
 *
 * Alternating operators satisfy the normalization rule by construction, and the
 * resulting layout is a reasonable starting point — annealing does the real
 * work from here.
 */
export function initialPolish(roomIds: string[], rng?: Rng): Polish {
  const ids = rng ? shuffle([...roomIds], rng) : [...roomIds];
  if (ids.length === 0) return [];
  if (ids.length === 1) return [{ t: 'room', id: ids[0] }];

  const expr: Polish = [
    { t: 'room', id: ids[0] },
    { t: 'room', id: ids[1] },
    { t: 'op', op: 'V' },
  ];

  for (let i = 2; i < ids.length; i++) {
    expr.push({ t: 'room', id: ids[i] });
    expr.push({ t: 'op', op: i % 2 === 0 ? 'H' : 'V' });
  }

  return expr;
}

/**
 * A double-loaded corridor: a circulation strip with rooms stacked down both
 * sides, i.e. `(left column) V hall V (right column)`.
 *
 * This is the shape real plans use when one hall has to serve many rooms. A
 * guillotine cut cannot make a hall touch nine rooms arbitrarily, but it can
 * make every room in two flanking columns touch a central strip — so seeding
 * some searches here reaches layouts the staircase start never finds.
 */
export function corridorPolish(
  circulationId: string,
  otherIds: string[],
  rng?: Rng,
): Polish {
  if (otherIds.length === 0) return [{ t: 'room', id: circulationId }];

  const ids = rng ? shuffle([...otherIds], rng) : [...otherIds];
  const half = Math.ceil(ids.length / 2);
  const left = ids.slice(0, half);
  const rightSide = ids.slice(half);

  // A vertical stack of rooms: `a b H c H d H …`.
  const stack = (group: string[]): Polish => {
    const out: Polish = [{ t: 'room', id: group[0] }];
    for (let i = 1; i < group.length; i++) {
      out.push({ t: 'room', id: group[i] });
      out.push({ t: 'op', op: 'H' });
    }
    return out;
  };

  const expr: Polish = [
    ...stack(left),
    { t: 'room', id: circulationId },
    { t: 'op', op: 'V' },
  ];

  if (rightSide.length > 0) {
    expr.push(...stack(rightSide), { t: 'op', op: 'V' });
  }

  return expr;
}

// ---------------------------------------------------------------------------
// Tree building and sizing
// ---------------------------------------------------------------------------

export type TreeNode =
  | { kind: 'leaf'; id: string; area: number }
  | { kind: 'cut'; op: CutOp; a: TreeNode; b: TreeNode; area: number };

/**
 * Fold the postfix expression into a tree, carrying the summed target area at
 * every node. That sum is what drives the proportional split during sizing.
 */
export function buildTree(expr: Polish, areaOf: (id: string) => number): TreeNode {
  const stack: TreeNode[] = [];

  for (const tk of expr) {
    if (isRoom(tk)) {
      stack.push({ kind: 'leaf', id: tk.id, area: Math.max(areaOf(tk.id), 1e-6) });
    } else {
      const b = stack.pop();
      const a = stack.pop();
      if (!a || !b) throw new Error('buildTree(): malformed Polish expression');
      stack.push({ kind: 'cut', op: tk.op, a, b, area: a.area + b.area });
    }
  }

  if (stack.length !== 1) throw new Error('buildTree(): malformed Polish expression');
  return stack[0];
}

/**
 * Recursively split `container` between the children in proportion to their
 * subtree areas.
 *
 * `V` puts `a` on the left and `b` on the right; `H` puts `a` at the bottom and
 * `b` on top. The second child takes the remainder rather than its own computed
 * share, so the two pieces always add back up to the parent exactly — that is
 * what keeps the tiling gap-free in floating point.
 */
export function sizeTree(node: TreeNode, container: Rect, into?: Map<string, Rect>): Map<string, Rect> {
  const out = into ?? new Map<string, Rect>();

  if (node.kind === 'leaf') {
    out.set(node.id, container);
    return out;
  }

  const total = node.a.area + node.b.area;
  const fraction = total > 0 ? node.a.area / total : 0.5;

  if (node.op === 'V') {
    const wa = container.w * fraction;
    sizeTree(node.a, { x: container.x, y: container.y, w: wa, h: container.h }, out);
    sizeTree(
      node.b,
      { x: container.x + wa, y: container.y, w: container.w - wa, h: container.h },
      out,
    );
  } else {
    const ha = container.h * fraction;
    sizeTree(node.a, { x: container.x, y: container.y, w: container.w, h: ha }, out);
    sizeTree(
      node.b,
      { x: container.x, y: container.y + ha, w: container.w, h: container.h - ha },
      out,
    );
  }

  return out;
}

/** Convenience: expression + container + areas → placed rectangles. */
export function layout(
  expr: Polish,
  container: Rect,
  areaOf: (id: string) => number,
): Map<string, Rect> {
  return sizeTree(buildTree(expr, areaOf), container);
}

// ---------------------------------------------------------------------------
// Moves (Wong & Liu M1 / M2 / M3)
// ---------------------------------------------------------------------------

function operandPositions(expr: Polish): number[] {
  const out: number[] = [];
  for (let i = 0; i < expr.length; i++) if (isRoom(expr[i])) out.push(i);
  return out;
}

/**
 * M1 — swap two operands that are adjacent in the operand ordering.
 * Always produces a valid expression: the token structure is untouched.
 */
export function moveSwapOperands(expr: Polish, rng: Rng): Polish | null {
  const positions = operandPositions(expr);
  if (positions.length < 2) return null;

  const k = rng.int(positions.length - 1);
  const i = positions[k];
  const j = positions[k + 1];

  const next = [...expr];
  const tmp = next[i];
  next[i] = next[j];
  next[j] = tmp;
  return next;
}

/**
 * M2 — complement a maximal chain of consecutive operators.
 * Chains alternate internally, so flipping every operator preserves both the
 * balloting property and normalization.
 */
export function moveComplementChain(expr: Polish, rng: Rng): Polish | null {
  const chains: Array<[number, number]> = [];
  let start = -1;

  for (let i = 0; i < expr.length; i++) {
    if (isOp(expr[i])) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      chains.push([start, i - 1]);
      start = -1;
    }
  }
  if (start >= 0) chains.push([start, expr.length - 1]);
  if (chains.length === 0) return null;

  const [from, to] = rng.pick(chains);
  const next = [...expr];
  for (let i = from; i <= to; i++) {
    const tk = next[i];
    if (isOp(tk)) next[i] = { t: 'op', op: tk.op === 'H' ? 'V' : 'H' };
  }
  return next;
}

/**
 * M3 — swap an adjacent operand/operator pair.
 *
 * This is the only move that can break validity, so the result is checked and
 * discarded if it is not a legal normalized expression. That check is cheaper
 * than reasoning about the special cases up front.
 */
export function moveSwapOperandOperator(expr: Polish, rng: Rng): Polish | null {
  const candidates: number[] = [];
  for (let i = 0; i < expr.length - 1; i++) {
    if (isRoom(expr[i]) !== isRoom(expr[i + 1])) candidates.push(i);
  }
  if (candidates.length === 0) return null;

  // One shuffle-free sampling pass: try candidates in a random order and take
  // the first that stays valid.
  const order = shuffle([...candidates], rng);
  for (const i of order) {
    const next = [...expr];
    const tmp = next[i];
    next[i] = next[i + 1];
    next[i + 1] = tmp;
    if (isValidPolish(next)) return next;
  }
  return null;
}

export const MOVES = [
  moveSwapOperands,
  moveComplementChain,
  moveSwapOperandOperator,
] as const;

/** Apply one randomly chosen structural move, or return null if none applied. */
export function mutate(expr: Polish, rng: Rng): Polish | null {
  const move = rng.pick(MOVES);
  const next = move(expr, rng);
  if (!next) return null;
  // M1 and M2 are structurally safe, but a cheap guard here means a future move
  // cannot silently corrupt the search.
  return isValidPolish(next) ? next : null;
}
