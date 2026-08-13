/**
 * The objective the annealer minimises.
 *
 * Every term is normalised to roughly 0..1 before weighting, so the weights
 * below read as relative priorities rather than as unit conversions. They are
 * starting values tuned against the CLI harness, not laws of nature — see
 * `scripts/solve.ts`.
 */

import {
  EXTERIOR_WALL_THICKNESS,
  INTERIOR_WALL_THICKNESS,
  MIN_DOOR_WALL,
} from '../types';
import type { Boundary, ProgramSpec, Rect } from '../types';
import {
  EPS,
  aspect,
  area as rectArea,
  centre,
  edgesOf,
  eq,
  inset,
  right,
  sharedEdgeLength,
  shortSide,
  top,
} from '../geom/rect';
import { boundaryBBox, exteriorOverlapLength } from '../geom/rectilinear';
import { analyseCirculation } from './circulation';
import type { CirculationAnalysis, RoomPlacement } from './circulation';

/** An "open" connection needs a genuine opening, not a doorway. */
export const OPEN_MIN_WALL = 1.8;
/** Shortest exterior run that can still hold a usable window. */
export const MIN_WINDOW_WALL = 0.9;

export interface CostWeights {
  area: number;
  minWidth: number;
  aspect: number;
  adjacency: number;
  separation: number;
  exterior: number;
  orientation: number;
  circulation: number;
}

export const DEFAULT_WEIGHTS: CostWeights = {
  area: 3,
  // Deliberately the second-heaviest: a room narrower than its minimum is not
  // a worse plan, it is an unbuildable one.
  minWidth: 8,
  aspect: 2,
  adjacency: 4,
  separation: 2,
  exterior: 3,
  orientation: 1,
  // Heaviest by a wide margin. An unreachable room is a broken plan.
  circulation: 10,
};

export type CostTerms = Record<keyof CostWeights, number>;

export interface Evaluation {
  cost: number;
  terms: CostTerms;
  circulation: CirculationAnalysis;
  /** Floor area net of wall thickness, keyed by room id. */
  usable: Map<string, number>;
}

/**
 * Shrink a centreline rect to the floor area actually enclosed by its walls.
 * Exterior walls are thicker, so a room on the envelope loses more.
 */
export function usableRect(rect: Rect, boundary: Boundary): Rect {
  const e = edgesOf(rect);
  const half = (seg: { x1: number; y1: number; x2: number; y2: number }) =>
    (exteriorOverlapLength(seg, boundary) > EPS
      ? EXTERIOR_WALL_THICKNESS
      : INTERIOR_WALL_THICKNESS) / 2;

  return inset(rect, half(e.W), half(e.E), half(e.S), half(e.N));
}

export function usableArea(rect: Rect, boundary: Boundary): number {
  return rectArea(usableRect(rect, boundary));
}

/** Total length of a room's perimeter that sits on the building envelope. */
export function exteriorWallLength(rect: Rect, boundary: Boundary): number {
  const e = edgesOf(rect);
  return (
    exteriorOverlapLength(e.N, boundary) +
    exteriorOverlapLength(e.S, boundary) +
    exteriorOverlapLength(e.E, boundary) +
    exteriorOverlapLength(e.W, boundary)
  );
}

function facesSide(rect: Rect, site: Rect, side: 'N' | 'S' | 'E' | 'W'): boolean {
  switch (side) {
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

export function evaluate(
  placements: RoomPlacement[],
  program: ProgramSpec,
  boundary: Boundary,
  weights: CostWeights = DEFAULT_WEIGHTS,
): Evaluation {
  const n = placements.length;
  const byId = new Map(placements.map((p) => [p.spec.id, p] as const));
  const site = boundaryBBox(boundary);
  const diagonal = Math.hypot(site.w, site.h) || 1;

  const usable = new Map<string, number>();
  for (const p of placements) usable.set(p.spec.id, usableArea(p.rect, boundary));

  // Rooms tile the whole site, so their usable areas always sum to the site
  // area minus whatever the walls consume. Comparing against raw targets would
  // therefore report every room as ~10% short no matter how good the layout is,
  // and the optimiser would chase a bias it cannot remove. Scale the targets to
  // the area actually available; what is left to optimise is the DISTRIBUTION,
  // which is the only thing the layout controls. The absolute shortfall is not
  // swept away — `score.ts` reports it at the site level.
  const totalUsable = [...usable.values()].reduce((a, b) => a + b, 0);
  const totalTargetRaw = placements.reduce((a, p) => a + p.spec.targetArea, 0);
  const areaScale = totalTargetRaw > 0 ? totalUsable / totalTargetRaw : 1;

  const terms: CostTerms = {
    area: 0,
    minWidth: 0,
    aspect: 0,
    adjacency: 0,
    separation: 0,
    exterior: 0,
    orientation: 0,
    circulation: 0,
  };

  if (n === 0) return { cost: 0, terms, circulation: analyseCirculation([], program, boundary), usable };

  // --- area, minWidth, aspect, exterior -----------------------------------
  let absAreaErr = 0;
  let totalTarget = 0;
  let worstAreaErr = 0;
  let widthErr = 0;
  let aspectErr = 0;
  let daylightMisses = 0;
  let daylightWanted = 0;
  let orientationMisses = 0;
  let orientationWanted = 0;

  for (const p of placements) {
    const { spec, rect } = p;

    const got = usable.get(spec.id)!;
    const achievable = spec.targetArea * areaScale;
    const absErr = Math.abs(got - achievable);
    absAreaErr += absErr;
    totalTarget += achievable;
    worstAreaErr = Math.max(worstAreaErr, absErr / Math.max(achievable, 1e-6));

    const s = shortSide(rect);
    if (s < spec.minWidth) {
      // Flat penalty plus a proportional one. A purely proportional (or worse,
      // squared) term makes a 10 cm shortfall almost free, but a bathroom
      // 10 cm too narrow is not a slightly worse plan — it is one you cannot
      // build. Any violation has to cost real money in the objective.
      widthErr += 0.5 + (spec.minWidth - s) / spec.minWidth;
    }

    if (Number.isFinite(spec.maxAspect)) {
      const a = aspect(rect);
      if (a > spec.maxAspect) aspectErr += (a - spec.maxAspect) / spec.maxAspect;
    }

    if (spec.needsExteriorWall) {
      daylightWanted++;
      if (exteriorWallLength(rect, boundary) < MIN_WINDOW_WALL) daylightMisses++;
    }

    if (spec.preferredOrientation) {
      orientationWanted++;
      if (!facesSide(rect, site, spec.preferredOrientation)) orientationMisses++;
    }
  }

  // Two halves, because they fail differently. The first is aggregate
  // misallocation — how much of the house ended up in the wrong room. The
  // second is the worst single room, which a mean would happily hide: eight
  // rooms within 3% and one 36% short reads as "97% accurate" on an average
  // and as a broken living room to anyone looking at the drawing.
  terms.area =
    0.5 * (absAreaErr / Math.max(totalTarget, 1e-6)) + 0.5 * Math.min(1, worstAreaErr);
  terms.minWidth = widthErr / n;
  terms.aspect = aspectErr / n;
  terms.exterior = daylightWanted > 0 ? daylightMisses / daylightWanted : 0;
  terms.orientation = orientationWanted > 0 ? orientationMisses / orientationWanted : 0;

  // --- adjacency -----------------------------------------------------------
  let adjPenalty = 0;
  let adjWeight = 0;

  for (const rel of program.adjacency) {
    const a = byId.get(rel.a);
    const b = byId.get(rel.b);
    if (!a || !b) continue;

    adjWeight += rel.weight;

    if (rel.kind === 'near') {
      // "Should be close" is satisfied outright by sharing a wall. Only when
      // they don't touch does distance matter — otherwise two rooms sitting
      // side by side still accrue a penalty for having centres apart, which no
      // layout can drive to zero.
      if (sharedEdgeLength(a.rect, b.rect) >= MIN_DOOR_WALL) continue;
      const ca = centre(a.rect);
      const cb = centre(b.rect);
      const d = Math.hypot(ca.x - cb.x, ca.y - cb.y) / diagonal;
      adjPenalty += rel.weight * Math.min(1, d);
    } else {
      const required = rel.kind === 'open' ? OPEN_MIN_WALL : MIN_DOOR_WALL;
      const shared = sharedEdgeLength(a.rect, b.rect);
      adjPenalty += rel.weight * (1 - Math.min(1, shared / required));
    }
  }

  terms.adjacency = adjWeight > 0 ? adjPenalty / adjWeight : 0;

  // --- separation ----------------------------------------------------------
  let sepPenalty = 0;
  let sepWeight = 0;

  for (const rel of program.separation) {
    const a = byId.get(rel.a);
    const b = byId.get(rel.b);
    if (!a || !b) continue;

    sepWeight += rel.weight;
    const shared = sharedEdgeLength(a.rect, b.rect);
    // A long shared wall is worse than a corner graze.
    if (shared > EPS) sepPenalty += rel.weight * Math.min(1, shared / 2);
  }

  terms.separation = sepWeight > 0 ? sepPenalty / sepWeight : 0;

  // --- circulation ---------------------------------------------------------
  const circulation = analyseCirculation(placements, program, boundary);
  terms.circulation =
    circulation.unreachable.length / n +
    (0.6 * circulation.passThrough.length) / n +
    (circulation.entryOnRequestedEdge ? 0 : 0.3);

  // --- total ---------------------------------------------------------------
  let cost = 0;
  for (const key of Object.keys(terms) as Array<keyof CostWeights>) {
    cost += weights[key] * terms[key];
  }

  return { cost, terms, circulation, usable };
}
