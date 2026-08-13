/**
 * Derives walls, doors and windows from a solved layout.
 *
 * The solver works in centrelines: room rectangles tile the site exactly and
 * meet edge to edge. This module turns those seams into physical elements —
 * thickened wall bodies, doorways cut where rooms actually connect, and glazing
 * on whatever perimeter faces outside.
 *
 * Doors follow the spanning tree of the circulation graph rather than the
 * program's wish list, so every room that is reachable gets exactly the doors
 * it needs to be reachable, and nothing is drawn onto a wall that isn't there.
 */

import {
  DOOR_WIDTH,
  EXTERIOR_WALL_THICKNESS,
  INTERIOR_WALL_THICKNESS,
  MAX_WINDOW_WIDTH,
  MIN_DOOR_WALL,
  OPENING_CORNER_MARGIN,
  WINDOW_AREA_RATIO,
} from '../types';
import type {
  Axis,
  Boundary,
  Door,
  Point,
  ProgramSpec,
  Segment,
  Wall,
  WindowOpening,
} from '../types';
import { EPS, edgesOf, right, sharedEdge, top } from '../geom/rect';
import {
  complementIntervals,
  exteriorOverlapIntervals,
  mergeIntervals,
} from '../geom/rectilinear';
import type { RoomPlacement } from '../solver/circulation';
import type { Evaluation } from '../solver/cost';
import { usableArea } from '../solver/cost';

export interface PlanElements {
  walls: Wall[];
  doors: Door[];
  windows: WindowOpening[];
}

/** Assumed head height of a window, used to convert glazing area to width. */
const WINDOW_HEIGHT = 1.2;
/** Widest single opening for an "open plan" connection. */
const MAX_OPEN_WIDTH = 3.2;

interface Run {
  axis: Axis;
  at: number;
  from: number;
  to: number;
}

// ---------------------------------------------------------------------------
// Walls
// ---------------------------------------------------------------------------

function thicken(run: Run, thickness: number): Point[] {
  const h = thickness / 2;
  if (run.axis === 'v') {
    return [
      { x: run.at - h, y: run.from },
      { x: run.at + h, y: run.from },
      { x: run.at + h, y: run.to },
      { x: run.at - h, y: run.to },
    ];
  }
  return [
    { x: run.from, y: run.at - h },
    { x: run.from, y: run.at + h },
    { x: run.to, y: run.at + h },
    { x: run.to, y: run.at - h },
  ];
}

function runToSegment(run: Run): Segment {
  return run.axis === 'v'
    ? { x1: run.at, y1: run.from, x2: run.at, y2: run.to }
    : { x1: run.from, y1: run.at, x2: run.to, y2: run.at };
}

/**
 * Collect every seam in the layout, merge collinear pieces into maximal runs,
 * then split each run where it crosses between exterior and interior — a single
 * straight wall can be envelope for part of its length and a party wall for the
 * rest, and the two are different thicknesses.
 */
export function buildWalls(placements: RoomPlacement[], boundary: Boundary): Wall[] {
  const vertical = new Map<number, Array<{ from: number; to: number }>>();
  const horizontal = new Map<number, Array<{ from: number; to: number }>>();

  // Coordinates come from proportional splits, so bucket on a rounded key to
  // keep two faces of the same seam in the same group.
  const key = (v: number) => Math.round(v * 1e6) / 1e6;

  const add = (
    into: Map<number, Array<{ from: number; to: number }>>,
    at: number,
    from: number,
    to: number,
  ) => {
    if (to - from <= EPS) return;
    const k = key(at);
    const list = into.get(k);
    if (list) list.push({ from, to });
    else into.set(k, [{ from, to }]);
  };

  for (const p of placements) {
    const r = p.rect;
    add(vertical, r.x, r.y, top(r));
    add(vertical, right(r), r.y, top(r));
    add(horizontal, r.y, r.x, right(r));
    add(horizontal, top(r), r.x, right(r));
  }

  const walls: Wall[] = [];

  const emit = (axis: Axis, at: number, spans: Array<{ from: number; to: number }>) => {
    for (const span of mergeIntervals(spans)) {
      const run: Run = { axis, at, from: span.from, to: span.to };
      const outside = exteriorOverlapIntervals(runToSegment(run), boundary);
      const inside = complementIntervals(span.from, span.to, outside);

      for (const piece of outside) {
        const r: Run = { axis, at, from: piece.from, to: piece.to };
        walls.push({
          seg: runToSegment(r),
          thickness: EXTERIOR_WALL_THICKNESS,
          exterior: true,
          polygon: thicken(r, EXTERIOR_WALL_THICKNESS),
        });
      }

      for (const piece of inside) {
        const r: Run = { axis, at, from: piece.from, to: piece.to };
        walls.push({
          seg: runToSegment(r),
          thickness: INTERIOR_WALL_THICKNESS,
          exterior: false,
          polygon: thicken(r, INTERIOR_WALL_THICKNESS),
        });
      }
    }
  };

  for (const [at, spans] of vertical) emit('v', at, spans);
  for (const [at, spans] of horizontal) emit('h', at, spans);

  return walls;
}

// ---------------------------------------------------------------------------
// Doors
// ---------------------------------------------------------------------------

/**
 * Breadth-first spanning tree of the circulation graph. Its edges are exactly
 * the doors the plan needs in order for every reachable room to be reachable.
 */
function spanningTreeEdges(
  graph: Map<string, Set<string>>,
  start: string,
): Array<[string, string]> {
  const edges: Array<[string, string]> = [];
  const seen = new Set<string>([start]);
  const queue = [start];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    // Sorted so the tree — and therefore the door set — is reproducible.
    for (const nb of [...(graph.get(cur) ?? [])].sort()) {
      if (seen.has(nb)) continue;
      seen.add(nb);
      edges.push([cur, nb]);
      queue.push(nb);
    }
  }

  return edges;
}

function openingOn(
  edge: { axis: Axis; at: number; from: number; to: number },
  width: number,
): { center: Point; width: number } | null {
  const available = edge.to - edge.from - 2 * OPENING_CORNER_MARGIN;
  if (available <= 0) return null;

  const actual = Math.min(width, available);
  const mid = (edge.from + edge.to) / 2;

  return {
    center: edge.axis === 'v' ? { x: edge.at, y: mid } : { x: mid, y: edge.at },
    width: actual,
  };
}

export function buildDoors(
  placements: RoomPlacement[],
  program: ProgramSpec,
  boundary: Boundary,
  evaluation: Evaluation,
): Door[] {
  const byId = new Map(placements.map((p) => [p.spec.id, p] as const));
  const { circulation } = evaluation;
  const doors: Door[] = [];
  const placed = new Set<string>();

  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  const addDoor = (aId: string, bId: string, kind: 'door' | 'open') => {
    const k = pairKey(aId, bId);
    if (placed.has(k)) return;

    const a = byId.get(aId);
    const b = byId.get(bId);
    if (!a || !b) return;

    const edge = sharedEdge(a.rect, b.rect);
    if (!edge || edge.length < MIN_DOOR_WALL) return;

    const width =
      kind === 'open'
        ? Math.min(MAX_OPEN_WIDTH, edge.length - 2 * OPENING_CORNER_MARGIN)
        : DOOR_WIDTH;
    const opening = openingOn(edge, width);
    if (!opening) return;

    placed.add(k);

    // A door leaf swings into the room it serves, not into the corridor it is
    // reached from — so the private or smaller room takes the swing.
    const aArea = a.rect.w * a.rect.h;
    const bArea = b.rect.w * b.rect.h;
    const swingInto =
      a.spec.isPrivate !== b.spec.isPrivate
        ? a.spec.isPrivate
          ? aId
          : bId
        : aArea <= bArea
          ? aId
          : bId;

    doors.push({
      center: opening.center,
      axis: edge.axis,
      width: opening.width,
      between: [aId, bId],
      isEntry: false,
      swingInto,
    });
  };

  // Every connection the layout must have for the plan to work.
  if (circulation.entryRoomId) {
    for (const [a, b] of spanningTreeEdges(circulation.graph, circulation.entryRoomId)) {
      addDoor(a, b, 'door');
    }
  }

  // Plus anything the brief explicitly asked for, where the geometry allows it.
  for (const rel of program.adjacency) {
    if (rel.kind === 'near') continue;
    addDoor(rel.a, rel.b, rel.kind);
  }

  // The front door, on the requested edge of the entry room.
  const entry = circulation.entryRoomId ? byId.get(circulation.entryRoomId) : undefined;
  if (entry) {
    const e = edgesOf(entry.rect);
    const seg = e[program.entry.edge];
    const outside = exteriorOverlapIntervals(seg, boundary);
    const best = outside.sort((x, y) => y.to - y.from - (x.to - x.from))[0];

    if (best) {
      const axis: Axis =
        program.entry.edge === 'N' || program.entry.edge === 'S' ? 'h' : 'v';
      const at = axis === 'h' ? seg.y1 : seg.x1;
      const opening = openingOn({ axis, at, from: best.from, to: best.to }, DOOR_WIDTH);

      if (opening) {
        doors.push({
          center: opening.center,
          axis,
          width: opening.width,
          between: [entry.spec.id, 'exterior'],
          isEntry: true,
          swingInto: entry.spec.id,
        });
      }
    }
  }

  return doors;
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

export function buildWindows(
  placements: RoomPlacement[],
  boundary: Boundary,
): WindowOpening[] {
  const windows: WindowOpening[] = [];

  for (const p of placements) {
    if (!p.spec.needsExteriorWall) continue;

    const floor = usableArea(p.rect, boundary);
    let remaining = (floor * WINDOW_AREA_RATIO) / WINDOW_HEIGHT;
    if (remaining <= 0) continue;

    const e = edgesOf(p.rect);
    const candidates: Array<{ axis: Axis; at: number; from: number; to: number }> = [];

    for (const [side, seg] of Object.entries(e) as Array<
      ['N' | 'S' | 'E' | 'W', Segment]
    >) {
      const axis: Axis = side === 'N' || side === 'S' ? 'h' : 'v';
      const at = axis === 'h' ? seg.y1 : seg.x1;
      for (const piece of exteriorOverlapIntervals(seg, boundary)) {
        candidates.push({ axis, at, from: piece.from, to: piece.to });
      }
    }

    // Longest exterior run first — one generous window beats several mean ones.
    candidates.sort((a, b) => b.to - b.from - (a.to - a.from));

    for (const run of candidates) {
      if (remaining <= 0.05) break;

      const available = run.to - run.from - 2 * OPENING_CORNER_MARGIN;
      if (available <= 0.3) continue;

      const width = Math.min(remaining, available, MAX_WINDOW_WIDTH);
      const mid = (run.from + run.to) / 2;

      windows.push({
        center: run.axis === 'v' ? { x: run.at, y: mid } : { x: mid, y: run.at },
        axis: run.axis,
        width,
        room: p.spec.id,
      });

      remaining -= width;
    }
  }

  return windows;
}

// ---------------------------------------------------------------------------

export function buildElements(
  placements: RoomPlacement[],
  program: ProgramSpec,
  boundary: Boundary,
  evaluation: Evaluation,
): PlanElements {
  return {
    walls: buildWalls(placements, boundary),
    doors: buildDoors(placements, program, boundary, evaluation),
    windows: buildWindows(placements, boundary),
  };
}
