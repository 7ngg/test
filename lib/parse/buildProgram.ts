/**
 * Turn a thin `BriefExtraction` into a complete `ProgramSpec`.
 *
 * Both the Gemini path and the offline keyword parser funnel through here, so
 * there is exactly one place where dimensional defaults, circulation, and
 * conventional adjacencies get applied — and one place to test them.
 */

import { CIRCULATION_TYPES, fitToTotalArea, makeRoom } from '../roomDefaults';
import type {
  Adjacency,
  AdjacencyKind,
  EntrySpec,
  ProgramSpec,
  RoomSpec,
  RoomType,
  Separation,
} from '../types';
import type { BriefExtraction } from './schema';

export const DEFAULT_CIRCULATION_RATIO = 0.12;

/**
 * Fraction of the gross site area that ends up inside walls rather than inside
 * rooms. Targets are fitted to the remainder, so "18 m² bedroom" means 18 m² of
 * floor you can stand on rather than 18 m² of centreline rectangle.
 *
 * It is an estimate — the true figure depends on how many interior walls the
 * chosen layout needs — and the residual is absorbed by the area term in
 * `cost.ts`, which rescales targets to the area actually achieved.
 */
export const WALL_AREA_ALLOWANCE = 0.1;

/** A studio with no bedroom still needs somewhere to cook and wash. */
const MINIMAL_PROGRAM: Array<{ id: string; type: RoomType }> = [
  { id: 'living', type: 'living' },
  { id: 'kitchen', type: 'kitchen' },
  { id: 'bed1', type: 'master_bedroom' },
  { id: 'bath1', type: 'bathroom' },
];

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

interface BuildOptions {
  /** Interior area of the drawn site in m². Targets are fitted to this. */
  siteArea: number;
  circulationRatio?: number;
}

export function buildProgram(
  extraction: BriefExtraction,
  { siteArea, circulationRatio = DEFAULT_CIRCULATION_RATIO }: BuildOptions,
): ProgramSpec {
  const seed = extraction.rooms.length > 0 ? extraction.rooms : MINIMAL_PROGRAM;

  // --- rooms ---------------------------------------------------------------
  const seen = new Set<string>();
  const rooms: RoomSpec[] = [];
  for (const r of seed) {
    let id = r.id?.trim() || r.type;
    // Ids come from a language model; collisions are cheap to fix and
    // expensive to debug downstream, where everything is keyed by id.
    let n = 2;
    while (seen.has(id)) id = `${r.id || r.type}${n++}`;
    seen.add(id);

    const extra = r as Partial<BriefExtraction['rooms'][number]>;
    rooms.push(
      makeRoom(id, r.type, {
        name: extra.name,
        targetArea: extra.targetArea,
        preferredOrientation: extra.orientation,
      }),
    );
  }

  // --- circulation ---------------------------------------------------------
  const hasCirculation = rooms.some((r) => CIRCULATION_TYPES.has(r.type));
  const privateCount = rooms.filter((r) => r.isPrivate).length;

  // Two or more private rooms means at least one of them would otherwise become
  // a pass-through. That, not raw room count, is what forces a hall.
  if (!hasCirculation && (privateCount >= 2 || rooms.length >= 5)) {
    rooms.push(
      makeRoom('hall', 'hall', {
        targetArea: Math.max(4, siteArea * circulationRatio),
      }),
    );
  }

  const byId = new Map(rooms.map((r) => [r.id, r] as const));
  const first = (type: RoomType) => rooms.find((r) => r.type === type);
  const all = (type: RoomType) => rooms.filter((r) => r.type === type);
  const circulation = rooms.find((r) => CIRCULATION_TYPES.has(r.type));

  // --- adjacency -----------------------------------------------------------
  const adjacency: Adjacency[] = [];
  const adjSeen = new Set<string>();

  const addAdjacency = (a: string, b: string, kind: AdjacencyKind, weight: number) => {
    if (a === b || !byId.has(a) || !byId.has(b)) return;
    const key = pairKey(a, b);
    if (adjSeen.has(key)) return; // first writer wins — stated beats conventional
    adjSeen.add(key);
    adjacency.push({ a, b, kind, weight });
  };

  // Whatever the brief actually asked for takes precedence.
  for (const rel of extraction.adjacency) {
    addAdjacency(rel.a, rel.b, rel.kind, 1);
  }

  // Conventional relationships, added only where the brief was silent.
  const living = first('living');
  const kitchen = first('kitchen');
  const dining = first('dining');

  if (kitchen && dining) addAdjacency(kitchen.id, dining.id, 'near', 0.6);
  if (living && dining) addAdjacency(living.id, dining.id, 'near', 0.6);
  if (living && kitchen) addAdjacency(living.id, kitchen.id, 'near', 0.4);

  // An ensuite is defined by what it opens off — attach it to the master, or to
  // the first bedroom when the brief never named a master.
  const master = first('master_bedroom') ?? first('bedroom');
  for (const ensuite of all('ensuite')) {
    if (master) addAdjacency(ensuite.id, master.id, 'door', 1);
  }

  if (circulation) {
    for (const r of rooms) {
      if (r.id === circulation.id) continue;
      if (r.type === 'ensuite') continue; // reached through its bedroom
      const weight = r.isPrivate ? 0.9 : 0.7;
      addAdjacency(circulation.id, r.id, 'door', weight);
    }
  }

  // --- separation ----------------------------------------------------------
  const separation: Separation[] = [];
  const sepSeen = new Set<string>();

  const addSeparation = (a: string, b: string, weight: number) => {
    if (a === b || !byId.has(a) || !byId.has(b)) return;
    const key = pairKey(a, b);
    if (sepSeen.has(key)) return;
    sepSeen.add(key);
    separation.push({ a, b, weight });
  };

  for (const rel of extraction.separation) addSeparation(rel.a, rel.b, 1);

  // A WC opening straight onto the kitchen or dining table is the classic
  // failure of naive layout generators. Penalise it by default.
  const sanitary = [...all('wc'), ...all('bathroom')];
  for (const s of sanitary) {
    if (kitchen) addSeparation(s.id, kitchen.id, 0.7);
    if (dining) addSeparation(s.id, dining.id, 0.5);
  }

  // --- entry ---------------------------------------------------------------
  const entry: EntrySpec = extraction.entry ?? { edge: 'S' };

  // --- areas ---------------------------------------------------------------
  // Fit to the SITE, not to any total stated in the brief: the partition covers
  // the whole boundary, so targets summing to anything else is unachievable.
  // Net of the wall allowance, so targets describe usable floor area.
  const fitted = fitToTotalArea(rooms, siteArea * (1 - WALL_AREA_ALLOWANCE));

  return {
    rooms: fitted,
    adjacency,
    separation,
    entry,
    totalArea: siteArea,
    circulationRatio,
    notes: extraction.notes,
  };
}
