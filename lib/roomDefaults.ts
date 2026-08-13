/**
 * Per-room-type defaults.
 *
 * These are the numbers the LLM is deliberately NOT asked to invent. The model
 * extracts what the user actually said ("3 bedrooms", "master ensuite"); every
 * dimensional floor below is applied server-side afterwards.
 *
 * Values are conventional residential minimums in metres / m². They are not a
 * substitute for a local building code — the constraint report states what the
 * plan achieved so a designer can check it against whichever code applies.
 */

import type { RoomSpec, RoomType } from './types';

export interface RoomDefaults {
  label: string;
  targetArea: number;
  minArea: number;
  maxArea: number;
  minWidth: number;
  maxAspect: number;
  needsExteriorWall: boolean;
  isWet: boolean;
  isPrivate: boolean;
}

export const ROOM_DEFAULTS: Record<RoomType, RoomDefaults> = {
  living: {
    label: 'Living',
    targetArea: 24,
    minArea: 12,
    maxArea: 45,
    minWidth: 3.0,
    maxAspect: 2.0,
    needsExteriorWall: true,
    isWet: false,
    isPrivate: false,
  },
  kitchen: {
    label: 'Kitchen',
    targetArea: 12,
    minArea: 7,
    maxArea: 22,
    minWidth: 2.4,
    maxAspect: 2.5,
    needsExteriorWall: true,
    isWet: true,
    isPrivate: false,
  },
  dining: {
    label: 'Dining',
    targetArea: 12,
    minArea: 8,
    maxArea: 24,
    minWidth: 2.6,
    maxAspect: 2.2,
    needsExteriorWall: true,
    isWet: false,
    isPrivate: false,
  },
  master_bedroom: {
    label: 'Master Bedroom',
    targetArea: 16,
    minArea: 11,
    maxArea: 28,
    minWidth: 2.8,
    maxAspect: 1.8,
    needsExteriorWall: true,
    isWet: false,
    isPrivate: true,
  },
  bedroom: {
    label: 'Bedroom',
    targetArea: 12,
    minArea: 9,
    maxArea: 20,
    minWidth: 2.4,
    maxAspect: 1.9,
    needsExteriorWall: true,
    isWet: false,
    isPrivate: true,
  },
  bathroom: {
    label: 'Bathroom',
    targetArea: 5.5,
    minArea: 4.0,
    maxArea: 10,
    minWidth: 1.7,
    maxAspect: 2.2,
    needsExteriorWall: false,
    isWet: true,
    isPrivate: true,
  },
  ensuite: {
    label: 'Ensuite',
    targetArea: 4.5,
    minArea: 3.2,
    maxArea: 8,
    minWidth: 1.5,
    maxAspect: 2.4,
    needsExteriorWall: false,
    isWet: true,
    isPrivate: true,
  },
  wc: {
    label: 'WC',
    targetArea: 2.0,
    minArea: 1.6,
    maxArea: 3.5,
    minWidth: 0.9,
    maxAspect: 2.5,
    needsExteriorWall: false,
    isWet: true,
    isPrivate: true,
  },
  hall: {
    label: 'Hall',
    targetArea: 8,
    minArea: 3,
    maxArea: 20,
    minWidth: 1.1,
    // Circulation is meant to be long and thin — no aspect penalty.
    maxAspect: Infinity,
    needsExteriorWall: false,
    isWet: false,
    isPrivate: false,
  },
  corridor: {
    label: 'Corridor',
    targetArea: 6,
    minArea: 2,
    maxArea: 16,
    minWidth: 1.1,
    maxAspect: Infinity,
    needsExteriorWall: false,
    isWet: false,
    isPrivate: false,
  },
  entry: {
    label: 'Entry',
    targetArea: 4,
    minArea: 2.5,
    maxArea: 10,
    minWidth: 1.4,
    maxAspect: 2.5,
    needsExteriorWall: true,
    isWet: false,
    isPrivate: false,
  },
  storage: {
    label: 'Storage',
    targetArea: 2,
    minArea: 1.0,
    maxArea: 6,
    minWidth: 0.8,
    maxAspect: 3.0,
    needsExteriorWall: false,
    isWet: false,
    isPrivate: false,
  },
  office: {
    label: 'Office',
    targetArea: 9,
    minArea: 6,
    maxArea: 18,
    minWidth: 2.2,
    maxAspect: 2.0,
    needsExteriorWall: true,
    isWet: false,
    isPrivate: true,
  },
  laundry: {
    label: 'Laundry',
    targetArea: 4,
    minArea: 3,
    maxArea: 8,
    minWidth: 1.5,
    maxAspect: 2.5,
    needsExteriorWall: false,
    isWet: true,
    isPrivate: false,
  },
  garage: {
    label: 'Garage',
    targetArea: 18,
    minArea: 15,
    maxArea: 40,
    minWidth: 3.0,
    maxAspect: 2.0,
    needsExteriorWall: true,
    isWet: false,
    isPrivate: false,
  },
};

/** Room types that count as circulation rather than habitable space. */
export const CIRCULATION_TYPES: ReadonlySet<RoomType> = new Set<RoomType>([
  'hall',
  'corridor',
  'entry',
]);

/**
 * Build a fully-populated RoomSpec from a type plus whatever the brief actually
 * specified. Any field the caller omits falls back to the table above.
 */
export function makeRoom(
  id: string,
  type: RoomType,
  overrides: Partial<Omit<RoomSpec, 'id' | 'type'>> = {},
): RoomSpec {
  const d = ROOM_DEFAULTS[type];

  // A stated target area should widen the min/max envelope rather than fight
  // it — the user asking for a 30 m² bedroom shouldn't be clamped to the
  // default 20 m² ceiling.
  const targetArea = overrides.targetArea ?? d.targetArea;
  const minArea = overrides.minArea ?? Math.min(d.minArea, targetArea);
  const maxArea = overrides.maxArea ?? Math.max(d.maxArea, targetArea);

  return {
    id,
    type,
    name: overrides.name ?? d.label,
    targetArea,
    minArea,
    maxArea,
    minWidth: overrides.minWidth ?? d.minWidth,
    maxAspect: overrides.maxAspect ?? d.maxAspect,
    needsExteriorWall: overrides.needsExteriorWall ?? d.needsExteriorWall,
    preferredOrientation: overrides.preferredOrientation,
    isWet: overrides.isWet ?? d.isWet,
    isPrivate: overrides.isPrivate ?? d.isPrivate,
  };
}

/**
 * Scale every room's target area so the program sums to `totalArea`.
 *
 * This matters more than it looks: the slicing tree partitions the WHOLE site,
 * so if the targets don't sum to the site area the area cost is unsatisfiable
 * by construction and the solver chases an impossible optimum.
 *
 * Rooms are clamped to their own [minArea, maxArea] and the surplus or deficit
 * from clamping is redistributed across the rooms that still have headroom.
 * If every room saturates, the leftover is simply left over — better than
 * forcing a bathroom to 30 m².
 */
export function fitToTotalArea(rooms: RoomSpec[], totalArea: number): RoomSpec[] {
  if (rooms.length === 0 || totalArea <= 0) return rooms;

  const base = rooms.map((r) => r.targetArea);
  const baseSum = base.reduce((a, b) => a + b, 0);
  if (baseSum <= 0) return rooms;

  const sumMin = rooms.reduce((a, r) => a + r.minArea, 0);
  const sumMax = rooms.reduce((a, r) => a + r.maxArea, 0);

  // Over-programmed site: the requested rooms cannot physically fit. Put every
  // room at its floor and let the constraint report say the site is too small —
  // squeezing rooms below their minimum would produce a plan that looks fine
  // and is unbuildable.
  if (totalArea <= sumMin) {
    return rooms.map((r) => ({ ...r, targetArea: r.minArea }));
  }

  // Site larger than the program needs: every room at its ceiling. The slicing
  // tree allocates proportionally, so the leftover simply makes every room
  // uniformly generous, and the area cost reports the overshoot honestly.
  if (totalArea >= sumMax) {
    return rooms.map((r) => ({ ...r, targetArea: r.maxArea }));
  }

  // In-band: find the scale factor λ where Σ clamp(base_i·λ, min_i, max_i)
  // equals the target. The sum is non-decreasing in λ, so bisection converges.
  const totalFor = (lambda: number) =>
    rooms.reduce((acc, r, i) => acc + clamp(base[i] * lambda, r.minArea, r.maxArea), 0);

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < rooms.length; i++) {
    hi = Math.max(hi, rooms[i].maxArea / Math.max(base[i], 1e-9));
  }

  for (let iter = 0; iter < 80; iter++) {
    const mid = (lo + hi) / 2;
    if (totalFor(mid) < totalArea) lo = mid;
    else hi = mid;
  }

  const lambda = (lo + hi) / 2;
  return rooms.map((r, i) => ({
    ...r,
    targetArea: clamp(base[i] * lambda, r.minArea, r.maxArea),
  }));
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
