/**
 * Circulation analysis — the part that separates a real plan from a pretty
 * tiling.
 *
 * Two things are checked against the ACTUAL geometry rather than assumed from
 * the program:
 *
 *  1. Reachability — can you get from the front door to every room at all?
 *  2. Privacy — do you have to walk through someone's bedroom to get there?
 *
 * Both are computed on the room adjacency graph derived from shared walls long
 * enough to hold a door, so a layout that satisfies the adjacency list on paper
 * but walls a room off in practice still fails here.
 */

import { MIN_DOOR_WALL } from '../types';
import type { Boundary, ProgramSpec, Rect, RoomSpec } from '../types';
import { eq, right, sharedEdgeLength, top } from '../geom/rect';
import { boundaryBBox } from '../geom/rectilinear';
import { CIRCULATION_TYPES } from '../roomDefaults';

export interface RoomPlacement {
  spec: RoomSpec;
  rect: Rect;
}

export interface CirculationAnalysis {
  entryRoomId: string | null;
  /** True when some room actually reaches the requested entry edge. */
  entryOnRequestedEdge: boolean;
  graph: Map<string, Set<string>>;
  reachable: Set<string>;
  unreachable: string[];
  /** Private rooms you are forced to walk through to reach somewhere else. */
  passThrough: string[];
}

/** Rooms connected by a wall long enough to take a door. */
export function buildAdjacencyGraph(placements: RoomPlacement[]): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const p of placements) graph.set(p.spec.id, new Set());

  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i];
      const b = placements[j];
      if (sharedEdgeLength(a.rect, b.rect) >= MIN_DOOR_WALL) {
        graph.get(a.spec.id)!.add(b.spec.id);
        graph.get(b.spec.id)!.add(a.spec.id);
      }
    }
  }

  return graph;
}

function touchesEdge(rect: Rect, site: Rect, edge: 'N' | 'S' | 'E' | 'W'): boolean {
  switch (edge) {
    case 'S':
      return eq(rect.y, site.y);
    case 'N':
      return eq(top(rect), top(site));
    case 'W':
      return eq(rect.x, site.x);
    case 'E':
      return eq(right(rect), right(site));
  }
}

/**
 * Which room the front door opens into.
 *
 * Preference order: a circulation room on the requested edge, then any room on
 * that edge, then any circulation room anywhere. Walking straight into a
 * bedroom is legal but bad, and the ranking says so.
 */
function chooseEntryRoom(
  placements: RoomPlacement[],
  program: ProgramSpec,
  site: Rect,
): { id: string | null; onRequestedEdge: boolean } {
  const onEdge = placements.filter((p) => touchesEdge(p.rect, site, program.entry.edge));

  if (onEdge.length > 0) {
    const circulation = onEdge.filter((p) => CIRCULATION_TYPES.has(p.spec.type));
    const pool = circulation.length > 0 ? circulation : onEdge;

    // With a stated position, take the room nearest to it along the edge.
    const pos = program.entry.position;
    if (pos !== undefined) {
      const horizontal = program.entry.edge === 'N' || program.entry.edge === 'S';
      const targetCoord = horizontal ? site.x + pos * site.w : site.y + pos * site.h;
      let best = pool[0];
      let bestDist = Infinity;
      for (const p of pool) {
        const c = horizontal ? p.rect.x + p.rect.w / 2 : p.rect.y + p.rect.h / 2;
        const d = Math.abs(c - targetCoord);
        if (d < bestDist) {
          bestDist = d;
          best = p;
        }
      }
      return { id: best.spec.id, onRequestedEdge: true };
    }

    // Otherwise the largest candidate — a hall beats a cupboard.
    let best = pool[0];
    for (const p of pool) {
      if (p.rect.w * p.rect.h > best.rect.w * best.rect.h) best = p;
    }
    return { id: best.spec.id, onRequestedEdge: true };
  }

  const anyCirculation = placements.find((p) => CIRCULATION_TYPES.has(p.spec.type));
  const fallback = anyCirculation ?? placements[0];
  return { id: fallback?.spec.id ?? null, onRequestedEdge: false };
}

function bfs(graph: Map<string, Set<string>>, start: string, blocked?: string): Set<string> {
  const seen = new Set<string>();
  if (blocked === start) return seen;

  const queue = [start];
  seen.add(start);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nb of graph.get(cur) ?? []) {
      if (nb === blocked || seen.has(nb)) continue;
      seen.add(nb);
      queue.push(nb);
    }
  }

  return seen;
}

/**
 * Rooms whose only intended connection is to `hostId` — an ensuite off a master
 * bedroom, for instance. Losing access to those when the host is removed is
 * correct, not a privacy violation.
 */
function dependentsOf(hostId: string, program: ProgramSpec): Set<string> {
  const out = new Set<string>();

  for (const room of program.rooms) {
    if (room.id === hostId) continue;
    const links = program.adjacency.filter(
      (a) => (a.kind === 'door' || a.kind === 'open') && (a.a === room.id || a.b === room.id),
    );
    if (links.length === 0) continue;
    const partners = new Set(links.map((a) => (a.a === room.id ? a.b : a.a)));
    if (partners.size === 1 && partners.has(hostId)) out.add(room.id);
  }

  return out;
}

export function analyseCirculation(
  placements: RoomPlacement[],
  program: ProgramSpec,
  boundary: Boundary,
): CirculationAnalysis {
  const graph = buildAdjacencyGraph(placements);
  const site = boundaryBBox(boundary);
  const { id: entryRoomId, onRequestedEdge } = chooseEntryRoom(placements, program, site);

  if (!entryRoomId) {
    return {
      entryRoomId: null,
      entryOnRequestedEdge: false,
      graph,
      reachable: new Set(),
      unreachable: placements.map((p) => p.spec.id),
      passThrough: [],
    };
  }

  const reachable = bfs(graph, entryRoomId);
  const unreachable = placements.map((p) => p.spec.id).filter((id) => !reachable.has(id));

  // A private room is a pass-through when removing it strands some other room
  // that is not legitimately dependent on it.
  const passThrough: string[] = [];
  for (const p of placements) {
    if (!p.spec.isPrivate) continue;
    if (p.spec.id === entryRoomId) continue;
    if (!reachable.has(p.spec.id)) continue;

    const without = bfs(graph, entryRoomId, p.spec.id);
    const allowed = dependentsOf(p.spec.id, program);

    const stranded = placements.some(
      (q) =>
        q.spec.id !== p.spec.id &&
        reachable.has(q.spec.id) &&
        !without.has(q.spec.id) &&
        !allowed.has(q.spec.id),
    );

    if (stranded) passThrough.push(p.spec.id);
  }

  return {
    entryRoomId,
    entryOnRequestedEdge: onRequestedEdge,
    graph,
    reachable,
    unreachable,
    passThrough,
  };
}
