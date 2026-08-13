/**
 * Simulated annealing over slicing-tree layouts.
 *
 * The search state is one Polish expression per container rectangle (a plain
 * site has exactly one; an L has two) plus a mutable per-room target area. Both
 * are perturbed: the structural moves reshuffle which room goes where, and the
 * area move trades floor area between rooms inside their own limits.
 *
 * Nothing here reads the clock or calls Math.random — the whole run is a pure
 * function of `(program, boundary, seed)`.
 */

import type { Boundary, ProgramSpec, Rect, RoomSpec } from '../types';
import { area as rectArea } from '../geom/rect';
import type { CostWeights, Evaluation } from './cost';
import { DEFAULT_WEIGHTS, evaluate } from './cost';
import type { RoomPlacement } from './circulation';
import type { Rng } from './rng';
import { makeRng } from './rng';
import type { Polish } from './slicingTree';
import { corridorPolish, initialPolish, layout, mutate, roomIdsOf } from './slicingTree';
import { CIRCULATION_TYPES } from '../roomDefaults';

export interface LayoutGroup {
  container: Rect;
  expr: Polish;
}

export interface SolverState {
  groups: LayoutGroup[];
  /** Working target areas, keyed by room id. Drives the proportional splits. */
  areas: Map<string, number>;
}

export interface AnnealOptions {
  seed: number;
  weights?: CostWeights;
  coolingRate?: number;
  movesPerTemp?: number;
  maxTemperatures?: number;
  /** Stop after this many temperature steps with no new best. */
  stallLimit?: number;
  /** Uphill acceptance probability used to calibrate the starting temperature. */
  targetAcceptance?: number;
  /** Overrides the seed-parity choice of starting layout family. */
  style?: SeedStyle;
}

export interface AnnealResult {
  state: SolverState;
  placements: RoomPlacement[];
  evaluation: Evaluation;
  temperatures: number;
  moves: number;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/**
 * Spread rooms across container rectangles so each container gets roughly its
 * area share of the program.
 *
 * Largest room first into the emptiest container — a plain greedy bin-fill.
 * Containers are guaranteed at least one room, because an empty container would
 * be a literal hole in the plan.
 */
export function assignRoomsToContainers(
  rooms: RoomSpec[],
  containers: Rect[],
): string[][] {
  const buckets: string[][] = containers.map(() => []);
  if (containers.length === 0 || rooms.length === 0) return buckets;

  const capacity = containers.map(rectArea);
  const used = containers.map(() => 0);

  const order = [...rooms].sort((a, b) => b.targetArea - a.targetArea);
  for (const room of order) {
    let best = 0;
    let bestSlack = -Infinity;
    for (let i = 0; i < containers.length; i++) {
      const slack = capacity[i] - used[i];
      if (slack > bestSlack) {
        bestSlack = slack;
        best = i;
      }
    }
    buckets[best].push(room.id);
    used[best] += room.targetArea;
  }

  // Rebalance any container that ended up empty by taking the smallest room
  // from the most crowded one.
  for (let i = 0; i < buckets.length; i++) {
    if (buckets[i].length > 0) continue;

    let donor = -1;
    for (let j = 0; j < buckets.length; j++) {
      if (buckets[j].length > 1 && (donor < 0 || buckets[j].length > buckets[donor].length)) {
        donor = j;
      }
    }
    if (donor < 0) break; // fewer rooms than containers — nothing to move

    const byArea = new Map(rooms.map((r) => [r.id, r.targetArea] as const));
    let smallest = buckets[donor][0];
    for (const id of buckets[donor]) {
      if ((byArea.get(id) ?? 0) < (byArea.get(smallest) ?? 0)) smallest = id;
    }
    buckets[donor] = buckets[donor].filter((id) => id !== smallest);
    buckets[i].push(smallest);
  }

  return buckets;
}

export type SeedStyle = 'corridor' | 'staircase';

export function initialState(
  program: ProgramSpec,
  containers: Rect[],
  rng: Rng,
  style: SeedStyle = 'staircase',
): SolverState {
  const buckets = assignRoomsToContainers(program.rooms, containers);
  const groups: LayoutGroup[] = [];

  const circulationIds = new Set(
    program.rooms.filter((r) => CIRCULATION_TYPES.has(r.type)).map((r) => r.id),
  );

  // The caller alternates styles by seed rather than flipping a coin here:
  // corridor and staircase starts sit in genuinely different regions of the
  // search space, and choosing randomly means a batch can miss one entirely.
  const preferCorridor = style === 'corridor';

  for (let i = 0; i < containers.length; i++) {
    const ids = buckets[i];
    if (ids.length === 0) continue;

    const hall = ids.find((id) => circulationIds.has(id));
    const expr =
      preferCorridor && hall && ids.length >= 4
        ? corridorPolish(
            hall,
            ids.filter((id) => id !== hall),
            rng,
          )
        : initialPolish(ids, rng);

    groups.push({ container: containers[i], expr });
  }

  const areas = new Map<string, number>();
  for (const r of program.rooms) areas.set(r.id, r.targetArea);

  return { groups, areas };
}

export function placementsOf(state: SolverState, program: ProgramSpec): RoomPlacement[] {
  const specById = new Map(program.rooms.map((r) => [r.id, r] as const));
  const areaOf = (id: string) => state.areas.get(id) ?? 1;
  const out: RoomPlacement[] = [];

  for (const group of state.groups) {
    const rects = layout(group.expr, group.container, areaOf);
    for (const [id, rect] of rects) {
      const spec = specById.get(id);
      if (spec) out.push({ spec, rect });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

function proposeStructural(state: SolverState, rng: Rng): SolverState | null {
  const candidates = state.groups
    .map((g, i) => [g, i] as const)
    .filter(([g]) => roomIdsOf(g.expr).length > 1);
  if (candidates.length === 0) return null;

  const [group, index] = rng.pick(candidates);
  const expr = mutate(group.expr, rng);
  if (!expr) return null;

  const groups = state.groups.slice();
  groups[index] = { container: group.container, expr };
  return { groups, areas: state.areas };
}

/**
 * Nudge one room's working area within its own limits. This is what lets the
 * search fix "right arrangement, wrong proportions" without restructuring.
 */
function proposeArea(
  state: SolverState,
  program: ProgramSpec,
  rng: Rng,
): SolverState | null {
  if (program.rooms.length === 0) return null;

  const room = rng.pick(program.rooms);
  const current = state.areas.get(room.id) ?? room.targetArea;
  const span = Math.max(room.maxArea - room.minArea, 1e-6);
  const delta = rng.range(-0.15, 0.15) * span;
  const next = Math.min(room.maxArea, Math.max(room.minArea, current + delta));
  if (Math.abs(next - current) < 1e-9) return null;

  const areas = new Map(state.areas);
  areas.set(room.id, next);
  return { groups: state.groups, areas };
}

function propose(state: SolverState, program: ProgramSpec, rng: Rng): SolverState | null {
  // Structure matters more than proportion, so it gets sampled more often.
  return rng.next() < 0.7
    ? proposeStructural(state, rng)
    : proposeArea(state, program, rng);
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

/**
 * Calibrate the starting temperature so that roughly `targetAcceptance` of
 * uphill moves are accepted at the start — a fixed T0 is meaningless because
 * cost scale changes with room count and site size.
 */
function calibrateTemperature(
  state: SolverState,
  program: ProgramSpec,
  boundary: Boundary,
  weights: CostWeights,
  rng: Rng,
  baseCost: number,
  targetAcceptance: number,
): number {
  const uphill: number[] = [];

  for (let i = 0; i < 60; i++) {
    const next = propose(state, program, rng);
    if (!next) continue;
    const delta = evaluate(placementsOf(next, program), program, boundary, weights).cost - baseCost;
    if (delta > 0) uphill.push(delta);
  }

  if (uphill.length === 0) return 0.1;
  const mean = uphill.reduce((a, b) => a + b, 0) / uphill.length;
  return mean / Math.log(1 / targetAcceptance);
}

export function anneal(
  program: ProgramSpec,
  boundary: Boundary,
  containers: Rect[],
  options: AnnealOptions,
): AnnealResult {
  const {
    seed,
    weights = DEFAULT_WEIGHTS,
    coolingRate = 0.95,
    maxTemperatures = 400,
    stallLimit = 14,
    targetAcceptance = 0.8,
  } = options;

  const rng = makeRng(seed);
  const movesPerTemp = options.movesPerTemp ?? Math.max(60, 20 * program.rooms.length);
  // Even seeds explore corridor layouts, odd seeds staircases. A batch of
  // variants therefore always covers both, deterministically.
  const style: SeedStyle = options.style ?? (seed % 2 === 0 ? 'corridor' : 'staircase');

  let current = initialState(program, containers, rng, style);
  let currentEval = evaluate(placementsOf(current, program), program, boundary, weights);

  let best = current;
  let bestEval = currentEval;

  const t0 = calibrateTemperature(
    current,
    program,
    boundary,
    weights,
    rng,
    currentEval.cost,
    targetAcceptance,
  );

  let temperature = t0;
  const floor = Math.max(t0 * 1e-3, 1e-9);
  let stall = 0;
  let temperatures = 0;
  let moves = 0;

  while (temperatures < maxTemperatures && temperature > floor) {
    let improved = false;

    for (let m = 0; m < movesPerTemp; m++) {
      const candidate = propose(current, program, rng);
      if (!candidate) continue;
      moves++;

      const candidateEval = evaluate(
        placementsOf(candidate, program),
        program,
        boundary,
        weights,
      );
      const delta = candidateEval.cost - currentEval.cost;

      if (delta <= 0 || rng.next() < Math.exp(-delta / temperature)) {
        current = candidate;
        currentEval = candidateEval;

        if (candidateEval.cost < bestEval.cost - 1e-12) {
          best = candidate;
          bestEval = candidateEval;
          improved = true;
        }
      }
    }

    stall = improved ? 0 : stall + 1;
    if (stall >= stallLimit) break;

    temperature *= coolingRate;
    temperatures++;
  }

  return {
    state: best,
    placements: placementsOf(best, program),
    evaluation: bestEval,
    temperatures,
    moves,
  };
}
