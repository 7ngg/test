/**
 * Rectilinear polygon handling: cleanup, area, point tests, and decomposition
 * into disjoint rectangles.
 *
 * The decomposition is what lets the slicing-tree solver work on non-rectangular
 * sites. A plain rectangle yields one rect, an L yields two, a U or T yields
 * three — and the union of the output is exactly the input polygon, which is
 * the property the tests pin down.
 */

import type { Boundary, Point, Rect, Segment } from '../types';
import { EPS, eq, right, snap, top } from './rect';

interface HEdge {
  y: number;
  x0: number;
  x1: number;
}

interface VEdge {
  x: number;
  y0: number;
  y1: number;
}

// ---------------------------------------------------------------------------
// Basic properties
// ---------------------------------------------------------------------------

/** Signed area via the shoelace formula. Positive means counter-clockwise. */
export function signedArea(b: Boundary): number {
  const p = b.points;
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const c = p[(i + 1) % p.length];
    sum += a.x * c.y - c.x * a.y;
  }
  return sum / 2;
}

export function boundaryArea(b: Boundary): number {
  return Math.abs(signedArea(b));
}

export function boundaryBBox(b: Boundary): Rect {
  const p = b.points;
  if (p.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of p) {
    if (q.x < minX) minX = q.x;
    if (q.y < minY) minY = q.y;
    if (q.x > maxX) maxX = q.x;
    if (q.y > maxY) maxY = q.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Every edge must be axis-aligned, and the polygon must have real extent. */
export function isRectilinear(b: Boundary): boolean {
  const p = b.points;
  if (p.length < 4) return false;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const c = p[(i + 1) % p.length];
    const horizontal = eq(a.y, c.y);
    const vertical = eq(a.x, c.x);
    // Exactly one must hold: axis-aligned, and not a zero-length edge.
    if (horizontal === vertical) return false;
  }
  return true;
}

export function edges(b: Boundary): Segment[] {
  const p = b.points;
  const out: Segment[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const c = p[(i + 1) % p.length];
    out.push({ x1: a.x, y1: a.y, x2: c.x, y2: c.y });
  }
  return out;
}

function horizontalEdges(b: Boundary): HEdge[] {
  const out: HEdge[] = [];
  for (const s of edges(b)) {
    if (eq(s.y1, s.y2)) {
      out.push({ y: s.y1, x0: Math.min(s.x1, s.x2), x1: Math.max(s.x1, s.x2) });
    }
  }
  return out;
}

function verticalEdges(b: Boundary): VEdge[] {
  const out: VEdge[] = [];
  for (const s of edges(b)) {
    if (eq(s.x1, s.x2)) {
      out.push({ x: s.x1, y0: Math.min(s.y1, s.y2), y1: Math.max(s.y1, s.y2) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

/**
 * Snap to the drawing grid, drop duplicate and collinear vertices, and force
 * counter-clockwise winding. Everything downstream assumes normalized input.
 */
export function normalizeBoundary(b: Boundary, grid = 0.1): Boundary {
  let pts = b.points.map((p) => ({ x: snap(p.x, grid), y: snap(p.y, grid) }));

  // Drop consecutive duplicates (including first/last wrap-around).
  pts = pts.filter((p, i) => {
    const prev = pts[(i - 1 + pts.length) % pts.length];
    return !(eq(p.x, prev.x) && eq(p.y, prev.y));
  });

  // Drop vertices that sit in the middle of a straight run.
  const kept: Point[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i - 1 + pts.length) % pts.length];
    const cur = pts[i];
    const next = pts[(i + 1) % pts.length];
    const collinear =
      (eq(prev.x, cur.x) && eq(cur.x, next.x)) || (eq(prev.y, cur.y) && eq(cur.y, next.y));
    if (!collinear) kept.push(cur);
  }

  const result: Boundary = { points: kept.length >= 4 ? kept : pts };
  if (signedArea(result) < 0) result.points.reverse();
  return result;
}

export function boundaryFromRect(r: Rect): Boundary {
  return {
    points: [
      { x: r.x, y: r.y },
      { x: right(r), y: r.y },
      { x: right(r), y: top(r) },
      { x: r.x, y: top(r) },
    ],
  };
}

// ---------------------------------------------------------------------------
// Point containment
// ---------------------------------------------------------------------------

/**
 * Even-odd ray cast to the right. Points exactly on the edge are reported as
 * inside — a room corner sitting on the envelope is not "outside the site".
 */
export function pointInBoundary(b: Boundary, p: Point): boolean {
  for (const s of edges(b)) {
    if (pointOnSegment(p, s)) return true;
  }

  let inside = false;
  const pts = b.points;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const c = pts[j];
    const straddles = a.y > p.y !== c.y > p.y;
    if (!straddles) continue;
    const xCross = ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x;
    if (p.x < xCross) inside = !inside;
  }
  return inside;
}

export function pointOnSegment(p: Point, s: Segment): boolean {
  const minX = Math.min(s.x1, s.x2);
  const maxX = Math.max(s.x1, s.x2);
  const minY = Math.min(s.y1, s.y2);
  const maxY = Math.max(s.y1, s.y2);
  if (p.x < minX - EPS || p.x > maxX + EPS) return false;
  if (p.y < minY - EPS || p.y > maxY + EPS) return false;
  // Axis-aligned, so one coordinate must match exactly.
  return eq(s.x1, s.x2) ? eq(p.x, s.x1) : eq(p.y, s.y1);
}

// ---------------------------------------------------------------------------
// Exterior detection
// ---------------------------------------------------------------------------

/**
 * Total length of `seg` that lies on the building envelope.
 *
 * A room wall can be partly exterior — the north face of a room in the notch of
 * an L may be half on the envelope and half against another room — so this
 * returns a length rather than a boolean.
 */
/**
 * The sub-intervals of `seg` that lie on the envelope, as positions along the
 * segment's own axis. Walls need the intervals, not just the total, because a
 * single run of wall can be exterior at one end and interior at the other.
 */
export function exteriorOverlapIntervals(
  seg: Segment,
  b: Boundary,
): Array<{ from: number; to: number }> {
  const horizontal = eq(seg.y1, seg.y2);
  const s0 = horizontal ? Math.min(seg.x1, seg.x2) : Math.min(seg.y1, seg.y2);
  const s1 = horizontal ? Math.max(seg.x1, seg.x2) : Math.max(seg.y1, seg.y2);

  const raw: Array<{ from: number; to: number }> = [];

  if (horizontal) {
    for (const h of horizontalEdges(b)) {
      if (!eq(h.y, seg.y1)) continue;
      const from = Math.max(s0, h.x0);
      const to = Math.min(s1, h.x1);
      if (to - from > EPS) raw.push({ from, to });
    }
  } else {
    for (const v of verticalEdges(b)) {
      if (!eq(v.x, seg.x1)) continue;
      const from = Math.max(s0, v.y0);
      const to = Math.min(s1, v.y1);
      if (to - from > EPS) raw.push({ from, to });
    }
  }

  return mergeIntervals(raw);
}

/** Merge overlapping or touching intervals into maximal runs. */
export function mergeIntervals(
  intervals: Array<{ from: number; to: number }>,
): Array<{ from: number; to: number }> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.from - b.from);
  const out = [{ ...sorted[0] }];

  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    const cur = sorted[i];
    if (cur.from <= last.to + EPS) {
      last.to = Math.max(last.to, cur.to);
    } else {
      out.push({ ...cur });
    }
  }

  return out;
}

/** Everything in [from, to] that the given intervals do not cover. */
export function complementIntervals(
  from: number,
  to: number,
  covered: Array<{ from: number; to: number }>,
): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  let cursor = from;

  for (const c of mergeIntervals(covered)) {
    if (c.from > cursor + EPS) out.push({ from: cursor, to: Math.min(c.from, to) });
    cursor = Math.max(cursor, c.to);
    if (cursor >= to - EPS) break;
  }

  if (cursor < to - EPS) out.push({ from: cursor, to });
  return out.filter((i) => i.to - i.from > EPS);
}

export function exteriorOverlapLength(seg: Segment, b: Boundary): number {
  const horizontal = eq(seg.y1, seg.y2);
  let total = 0;

  if (horizontal) {
    const y = seg.y1;
    const s0 = Math.min(seg.x1, seg.x2);
    const s1 = Math.max(seg.x1, seg.x2);
    for (const h of horizontalEdges(b)) {
      if (!eq(h.y, y)) continue;
      const from = Math.max(s0, h.x0);
      const to = Math.min(s1, h.x1);
      if (to - from > EPS) total += to - from;
    }
  } else {
    const x = seg.x1;
    const s0 = Math.min(seg.y1, seg.y2);
    const s1 = Math.max(seg.y1, seg.y2);
    for (const v of verticalEdges(b)) {
      if (!eq(v.x, x)) continue;
      const from = Math.max(s0, v.y0);
      const to = Math.min(s1, v.y1);
      if (to - from > EPS) total += to - from;
    }
  }

  return total;
}

// ---------------------------------------------------------------------------
// Decomposition
// ---------------------------------------------------------------------------

interface Interval {
  y0: number;
  y1: number;
}

function uniqueSorted(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || !eq(out[out.length - 1], v)) out.push(v);
  }
  return out;
}

function sameIntervals(a: Interval[], b: Interval[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!eq(a[i].y0, b[i].y0) || !eq(a[i].y1, b[i].y1)) return false;
  }
  return true;
}

/**
 * Split the polygon into disjoint rectangles by vertical slab sweep.
 *
 * For each slab between consecutive vertex x-coordinates, a vertical ray at the
 * slab midpoint crosses only horizontal edges; sorted crossings pair up into
 * inside-intervals. Adjacent slabs with identical interval lists are merged so
 * a plain rectangle comes back as one rect rather than a stack of slivers.
 */
export function decompose(b: Boundary): Rect[] {
  const boundary = normalizeBoundary(b);
  if (!isRectilinear(boundary)) {
    throw new Error('decompose(): boundary is not rectilinear');
  }

  const xs = uniqueSorted(boundary.points.map((p) => p.x));
  if (xs.length < 2) return [];

  const horizontals = horizontalEdges(boundary);
  const slabs: { x0: number; x1: number; intervals: Interval[] }[] = [];

  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    if (x1 - x0 < EPS) continue;

    const xm = (x0 + x1) / 2;
    const crossings: number[] = [];
    for (const h of horizontals) {
      // Strict containment — an edge that merely ends at xm is not a crossing.
      if (xm > h.x0 + EPS && xm < h.x1 - EPS) crossings.push(h.y);
    }
    crossings.sort((a, c) => a - c);

    const intervals: Interval[] = [];
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const y0 = crossings[k];
      const y1 = crossings[k + 1];
      if (y1 - y0 > EPS) intervals.push({ y0, y1 });
    }
    if (intervals.length > 0) slabs.push({ x0, x1, intervals });
  }

  // Merge horizontally adjacent slabs that have the same vertical structure.
  const out: Rect[] = [];
  let runStart = 0;
  for (let i = 0; i < slabs.length; i++) {
    const isLast = i === slabs.length - 1;
    const breaksRun =
      isLast ||
      !eq(slabs[i].x1, slabs[i + 1].x0) ||
      !sameIntervals(slabs[i].intervals, slabs[i + 1].intervals);

    if (breaksRun) {
      const x0 = slabs[runStart].x0;
      const x1 = slabs[i].x1;
      for (const iv of slabs[runStart].intervals) {
        out.push({ x: x0, y: iv.y0, w: x1 - x0, h: iv.y1 - iv.y0 });
      }
      runStart = i + 1;
    }
  }

  return out;
}
