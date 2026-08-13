/**
 * Orchestrates a batch of independent annealing runs and ranks the survivors.
 *
 * Each seed is a separate search from a separate random start, so the variants
 * genuinely differ rather than being neighbours of one local optimum. Near-
 * duplicates are collapsed before scoring so the gallery does not show the same
 * plan six times.
 */

import type { Boundary, Plan, PlacedRoom, ProgramSpec, Rect } from '../types';
import { decompose } from '../geom/rectilinear';
import { scorePlan } from '../score';
import { anneal } from './anneal';
import type { CostWeights } from './cost';
import { DEFAULT_WEIGHTS, usableArea } from './cost';
import type { RoomPlacement } from './circulation';
import { buildElements } from '../build/elements';

export interface GenerateOptions {
  /** Explicit seeds. Defaults to 1..variants. */
  seeds?: number[];
  /** How many searches to run. */
  variants?: number;
  /** How many plans to return after dedupe and ranking. */
  keep?: number;
  weights?: CostWeights;
  /** Called after each variant finishes, for progress reporting. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Quantised fingerprint of a layout. Two plans that agree to the nearest half
 * metre on every room are the same plan for a human looking at a gallery.
 */
export function layoutSignature(placements: RoomPlacement[]): string {
  const q = (v: number) => Math.round(v * 2) / 2;
  return [...placements]
    .sort((a, b) => (a.spec.id < b.spec.id ? -1 : 1))
    .map((p) => `${p.spec.id}:${q(p.rect.x)},${q(p.rect.y)},${q(p.rect.w)},${q(p.rect.h)}`)
    .join('|');
}

function toPlacedRooms(placements: RoomPlacement[], boundary: Boundary): PlacedRoom[] {
  return placements.map((p) => ({
    spec: p.spec,
    rect: p.rect,
    usableArea: usableArea(p.rect, boundary),
  }));
}

export function solveOne(
  program: ProgramSpec,
  boundary: Boundary,
  containers: Rect[],
  seed: number,
  weights: CostWeights,
): Plan {
  const result = anneal(program, boundary, containers, { seed, weights });
  const { score, report } = scorePlan(result.placements, program, boundary, result.evaluation);
  const elements = buildElements(result.placements, program, boundary, result.evaluation);

  return {
    seed,
    boundary,
    rooms: toPlacedRooms(result.placements, boundary),
    walls: elements.walls,
    doors: elements.doors,
    windows: elements.windows,
    cost: result.evaluation.cost,
    score,
    report,
  };
}

export function generatePlans(
  program: ProgramSpec,
  boundary: Boundary,
  options: GenerateOptions = {},
): Plan[] {
  const {
    variants = 12,
    keep = 6,
    weights = DEFAULT_WEIGHTS,
    onProgress,
  } = options;

  const seeds = options.seeds ?? Array.from({ length: variants }, (_, i) => i + 1);
  const containers = decompose(boundary);
  if (containers.length === 0 || program.rooms.length === 0) return [];

  const plans: Plan[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < seeds.length; i++) {
    const plan = solveOne(program, boundary, containers, seeds[i], weights);

    const signature = layoutSignature(
      plan.rooms.map((r) => ({ spec: r.spec, rect: r.rect })),
    );
    if (!seen.has(signature)) {
      seen.add(signature);
      plans.push(plan);
    }

    onProgress?.(i + 1, seeds.length);
  }

  // Rank by score, breaking ties on raw cost so the ordering is total and
  // therefore reproducible.
  plans.sort((a, b) => b.score.overall - a.score.overall || a.cost - b.cost);
  return plans.slice(0, keep);
}
