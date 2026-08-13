/**
 * Axis-aligned rectangle primitives.
 *
 * Every comparison here is epsilon-tolerant. Room rectangles come out of
 * proportional splits, so exact float equality is never safe — two rooms that
 * "share a wall" will have coordinates that differ in the last few bits.
 */

import type { Axis, Point, Rect, Segment } from '../types';

export const EPS = 1e-7;

export function eq(a: number, b: number): boolean {
  return Math.abs(a - b) < EPS;
}

export function snap(v: number, grid: number): number {
  return Math.round(v / grid) * grid;
}

export const right = (r: Rect): number => r.x + r.w;
export const top = (r: Rect): number => r.y + r.h;
export const area = (r: Rect): number => r.w * r.h;
export const centre = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export const shortSide = (r: Rect): number => Math.min(r.w, r.h);
export const longSide = (r: Rect): number => Math.max(r.w, r.h);

/** Long/short ratio. A square is 1. Degenerate rects report Infinity. */
export function aspect(r: Rect): number {
  const s = shortSide(r);
  return s < EPS ? Infinity : longSide(r) / s;
}

export function containsPoint(r: Rect, p: Point): boolean {
  return (
    p.x >= r.x - EPS && p.x <= right(r) + EPS && p.y >= r.y - EPS && p.y <= top(r) + EPS
  );
}

/** True when the rects overlap in area (touching edges do not count). */
export function overlaps(a: Rect, b: Rect): boolean {
  return overlapArea(a, b) > EPS;
}

export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
  const h = Math.min(top(a), top(b)) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Overlap of two 1-D intervals, or null when they only touch or miss. */
function intervalOverlap(
  a0: number,
  a1: number,
  b0: number,
  b1: number,
): { from: number; to: number } | null {
  const from = Math.max(a0, b0);
  const to = Math.min(a1, b1);
  return to - from > EPS ? { from, to } : null;
}

export interface SharedEdge {
  /** `v` — rects side by side, wall runs along Y. `h` — stacked, wall runs along X. */
  axis: Axis;
  /** x for a vertical wall, y for a horizontal one. */
  at: number;
  from: number;
  to: number;
  length: number;
}

/**
 * The wall two rects have in common, or null if they do not touch.
 *
 * Only face-to-face contact counts — rects meeting at a single corner share no
 * wall, and cannot take a door.
 */
export function sharedEdge(a: Rect, b: Rect): SharedEdge | null {
  // Vertical contact: a's right face against b's left face, or vice versa.
  if (eq(right(a), b.x) || eq(right(b), a.x)) {
    const span = intervalOverlap(a.y, top(a), b.y, top(b));
    if (span) {
      const at = eq(right(a), b.x) ? right(a) : right(b);
      return { axis: 'v', at, from: span.from, to: span.to, length: span.to - span.from };
    }
  }

  // Horizontal contact: a's top face against b's bottom face, or vice versa.
  if (eq(top(a), b.y) || eq(top(b), a.y)) {
    const span = intervalOverlap(a.x, right(a), b.x, right(b));
    if (span) {
      const at = eq(top(a), b.y) ? top(a) : top(b);
      return { axis: 'h', at, from: span.from, to: span.to, length: span.to - span.from };
    }
  }

  return null;
}

export function sharedEdgeLength(a: Rect, b: Rect): number {
  return sharedEdge(a, b)?.length ?? 0;
}

/** The four edges of a rect, as segments, in N/S/E/W order. */
export function edgesOf(r: Rect): Record<'N' | 'S' | 'E' | 'W', Segment> {
  return {
    S: { x1: r.x, y1: r.y, x2: right(r), y2: r.y },
    N: { x1: r.x, y1: top(r), x2: right(r), y2: top(r) },
    W: { x1: r.x, y1: r.y, x2: r.x, y2: top(r) },
    E: { x1: right(r), y1: r.y, x2: right(r), y2: top(r) },
  };
}

export function segmentLength(s: Segment): number {
  return Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
}

export function segmentAxis(s: Segment): Axis {
  return eq(s.y1, s.y2) ? 'h' : 'v';
}

/**
 * Shrink a rect inward by a possibly different amount on each side. Used to
 * turn a centreline rect into the usable floor area once walls are drawn.
 */
export function inset(
  r: Rect,
  left: number,
  rightAmt: number,
  bottom: number,
  topAmt: number,
): Rect {
  return {
    x: r.x + left,
    y: r.y + bottom,
    w: Math.max(0, r.w - left - rightAmt),
    h: Math.max(0, r.h - bottom - topAmt),
  };
}

export function rectsEqual(a: Rect, b: Rect): boolean {
  return eq(a.x, b.x) && eq(a.y, b.y) && eq(a.w, b.w) && eq(a.h, b.h);
}

/** Smallest rect containing all of `rects`. */
export function bbox(rects: Rect[]): Rect {
  if (rects.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (right(r) > maxX) maxX = right(r);
    if (top(r) > maxY) maxY = top(r);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
