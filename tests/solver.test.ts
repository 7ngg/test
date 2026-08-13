import { describe, expect, it } from 'vitest';
import { makeRng, shuffle } from '@/lib/solver/rng';
import {
  buildTree,
  initialPolish,
  isValidPolish,
  layout,
  moveComplementChain,
  moveSwapOperandOperator,
  moveSwapOperands,
  mutate,
  roomIdsOf,
} from '@/lib/solver/slicingTree';
import type { Polish } from '@/lib/solver/slicingTree';
import { anneal, assignRoomsToContainers, initialState, placementsOf } from '@/lib/solver/anneal';
import { analyseCirculation, buildAdjacencyGraph } from '@/lib/solver/circulation';
import { evaluate } from '@/lib/solver/cost';
import { generatePlans, layoutSignature } from '@/lib/solver/generate';
import { area, overlaps } from '@/lib/geom/rect';
import { boundaryArea, boundaryFromRect, decompose, normalizeBoundary } from '@/lib/geom/rectilinear';
import { buildProgram } from '@/lib/parse/buildProgram';
import { parseBriefFallback } from '@/lib/parse/fallbackParser';
import { makeRoom } from '@/lib/roomDefaults';
import type { Boundary, ProgramSpec, Rect } from '@/lib/types';

const SITE: Rect = { x: 0, y: 0, w: 12, h: 10 };
const RECT_BOUNDARY = boundaryFromRect(SITE);

const L_BOUNDARY: Boundary = normalizeBoundary({
  points: [
    { x: 0, y: 0 },
    { x: 12, y: 0 },
    { x: 12, y: 6 },
    { x: 7, y: 6 },
    { x: 7, y: 10 },
    { x: 0, y: 10 },
  ],
});

function programFor(brief: string, boundary: Boundary): ProgramSpec {
  return buildProgram(parseBriefFallback(brief), { siteArea: boundaryArea(boundary) });
}

function anyOverlap(rects: Rect[]): boolean {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (overlaps(rects[i], rects[j])) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------

describe('rng', () => {
  it('is deterministic for a given seed', () => {
    const a = makeRng(42);
    const b = makeRng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('produces different streams for different seeds', () => {
    const a = Array.from({ length: 20 }, () => makeRng(1).next());
    const b = Array.from({ length: 20 }, () => makeRng(2).next());
    expect(a[0]).not.toBe(b[0]);
  });

  it('stays in range', () => {
    const rng = makeRng(7);
    for (let i = 0; i < 500; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      expect(rng.int(5)).toBeLessThan(5);
    }
  });

  it('survives a zero seed', () => {
    const rng = makeRng(0);
    const values = new Set(Array.from({ length: 10 }, () => rng.next()));
    expect(values.size).toBeGreaterThan(1);
  });

  it('shuffles deterministically and keeps every element', () => {
    const base = ['a', 'b', 'c', 'd', 'e'];
    const x = shuffle([...base], makeRng(3));
    const y = shuffle([...base], makeRng(3));
    expect(x).toEqual(y);
    expect([...x].sort()).toEqual([...base].sort());
  });
});

// ---------------------------------------------------------------------------

describe('slicing tree', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];

  it('builds a valid normalized expression', () => {
    for (let n = 1; n <= 8; n++) {
      const expr = initialPolish(ids.slice(0, n).concat(Array.from({ length: Math.max(0, n - ids.length) }, (_, i) => `x${i}`)).slice(0, n));
      expect(isValidPolish(expr), `n=${n}`).toBe(true);
      expect(roomIdsOf(expr)).toHaveLength(n);
    }
  });

  it('rejects expressions that break the balloting property', () => {
    const bad: Polish = [
      { t: 'room', id: 'a' },
      { t: 'op', op: 'V' },
      { t: 'room', id: 'b' },
    ];
    expect(isValidPolish(bad)).toBe(false);
  });

  it('rejects two adjacent identical operators', () => {
    const bad: Polish = [
      { t: 'room', id: 'a' },
      { t: 'room', id: 'b' },
      { t: 'room', id: 'c' },
      { t: 'op', op: 'V' },
      { t: 'op', op: 'V' },
    ];
    expect(isValidPolish(bad)).toBe(false);
  });

  it('tiles the container exactly — no gaps, no overlaps', () => {
    const rng = makeRng(11);
    for (let trial = 0; trial < 60; trial++) {
      const n = 2 + rng.int(7);
      const roomIds = Array.from({ length: n }, (_, i) => `r${i}`);
      let expr = initialPolish(roomIds, rng);

      // Wander through the move space so the invariant is checked on many
      // different tree shapes, not just the staircase.
      for (let k = 0; k < 25; k++) {
        const next = mutate(expr, rng);
        if (next) expr = next;
      }

      const areas = new Map(roomIds.map((id) => [id, 1 + rng.next() * 20] as const));
      const rects = [...layout(expr, SITE, (id) => areas.get(id)!).values()];

      expect(rects).toHaveLength(n);
      expect(rects.reduce((a, r) => a + area(r), 0)).toBeCloseTo(area(SITE), 9);
      expect(anyOverlap(rects)).toBe(false);
      for (const r of rects) {
        expect(r.w).toBeGreaterThan(0);
        expect(r.h).toBeGreaterThan(0);
      }
    }
  });

  it('splits areas in proportion to targets', () => {
    const expr: Polish = [
      { t: 'room', id: 'a' },
      { t: 'room', id: 'b' },
      { t: 'op', op: 'V' },
    ];
    const rects = layout(expr, SITE, (id) => (id === 'a' ? 3 : 1));
    expect(area(rects.get('a')!)).toBeCloseTo(90);
    expect(area(rects.get('b')!)).toBeCloseTo(30);
    // 'a' is the left child of a vertical cut.
    expect(rects.get('a')!.x).toBe(0);
    expect(rects.get('b')!.x).toBeCloseTo(9);
  });

  it('places H cuts bottom-then-top', () => {
    const expr: Polish = [
      { t: 'room', id: 'a' },
      { t: 'room', id: 'b' },
      { t: 'op', op: 'H' },
    ];
    const rects = layout(expr, SITE, () => 1);
    expect(rects.get('a')!.y).toBe(0);
    expect(rects.get('b')!.y).toBeCloseTo(5);
  });

  it('keeps every move inside the valid set', () => {
    const rng = makeRng(5);
    let expr = initialPolish(['a', 'b', 'c', 'd', 'e', 'f'], rng);

    for (const move of [moveSwapOperands, moveComplementChain, moveSwapOperandOperator]) {
      for (let k = 0; k < 50; k++) {
        const next = move(expr, rng);
        if (!next) continue;
        expect(isValidPolish(next), move.name).toBe(true);
        expect(roomIdsOf(next).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
        expr = next;
      }
    }
  });

  it('rejects a malformed expression at tree build time', () => {
    expect(() =>
      buildTree([{ t: 'op', op: 'V' }] as Polish, () => 1),
    ).toThrow(/malformed/);
  });
});

// ---------------------------------------------------------------------------

describe('circulation', () => {
  const spec = (id: string, type: Parameters<typeof makeRoom>[1]) => makeRoom(id, type);

  it('links rooms sharing a wall wide enough for a door', () => {
    const placements = [
      { spec: spec('a', 'living'), rect: { x: 0, y: 0, w: 6, h: 10 } },
      { spec: spec('b', 'kitchen'), rect: { x: 6, y: 0, w: 6, h: 10 } },
    ];
    const graph = buildAdjacencyGraph(placements);
    expect(graph.get('a')!.has('b')).toBe(true);
  });

  it('does not link rooms sharing only a sliver of wall', () => {
    const placements = [
      { spec: spec('a', 'living'), rect: { x: 0, y: 0, w: 6, h: 0.5 } },
      { spec: spec('b', 'kitchen'), rect: { x: 6, y: 0, w: 6, h: 0.5 } },
    ];
    expect(buildAdjacencyGraph(placements).get('a')!.size).toBe(0);
  });

  it('flags a room with no route from the entrance', () => {
    // 'far' touches only the top-right corner of 'mid' — no door-width wall.
    const placements = [
      { spec: spec('hall', 'hall'), rect: { x: 0, y: 0, w: 6, h: 4 } },
      { spec: spec('mid', 'living'), rect: { x: 0, y: 4, w: 6, h: 6 } },
      { spec: spec('far', 'bedroom'), rect: { x: 6, y: 0, w: 6, h: 10 } },
    ];
    const program: ProgramSpec = {
      rooms: placements.map((p) => p.spec),
      adjacency: [],
      separation: [],
      entry: { edge: 'S' },
      totalArea: 120,
      circulationRatio: 0.12,
    };
    // Break the hall/far contact by shrinking the hall away from x=6.
    placements[0].rect = { x: 0, y: 0, w: 5.9, h: 4 };
    placements[1].rect = { x: 0, y: 4, w: 5.9, h: 6 };
    placements[2].rect = { x: 6, y: 0, w: 6, h: 10 };

    const result = analyseCirculation(placements, program, RECT_BOUNDARY);
    expect(result.unreachable).toContain('far');
  });

  it('flags a bedroom you must walk through to reach another room', () => {
    // hall | bedroom | store  — the store is only reachable via the bedroom.
    const placements = [
      { spec: spec('hall', 'hall'), rect: { x: 0, y: 0, w: 4, h: 10 } },
      { spec: spec('bed1', 'bedroom'), rect: { x: 4, y: 0, w: 4, h: 10 } },
      { spec: spec('store', 'storage'), rect: { x: 8, y: 0, w: 4, h: 10 } },
    ];
    const program: ProgramSpec = {
      rooms: placements.map((p) => p.spec),
      adjacency: [
        { a: 'hall', b: 'bed1', kind: 'door', weight: 1 },
        { a: 'hall', b: 'store', kind: 'door', weight: 1 },
      ],
      separation: [],
      entry: { edge: 'S' },
      totalArea: 120,
      circulationRatio: 0.12,
    };

    const result = analyseCirculation(placements, program, RECT_BOUNDARY);
    expect(result.unreachable).toHaveLength(0);
    expect(result.passThrough).toContain('bed1');
  });

  it('does not flag a bedroom whose only dependent is its own ensuite', () => {
    const placements = [
      { spec: spec('hall', 'hall'), rect: { x: 0, y: 0, w: 4, h: 10 } },
      { spec: spec('bed1', 'master_bedroom'), rect: { x: 4, y: 0, w: 4, h: 10 } },
      { spec: spec('ens', 'ensuite'), rect: { x: 8, y: 0, w: 4, h: 10 } },
    ];
    const program: ProgramSpec = {
      rooms: placements.map((p) => p.spec),
      adjacency: [
        { a: 'hall', b: 'bed1', kind: 'door', weight: 1 },
        { a: 'ens', b: 'bed1', kind: 'door', weight: 1 },
      ],
      separation: [],
      entry: { edge: 'S' },
      totalArea: 120,
      circulationRatio: 0.12,
    };

    expect(analyseCirculation(placements, program, RECT_BOUNDARY).passThrough).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe('container assignment', () => {
  it('gives every container at least one room', () => {
    const rooms = [makeRoom('a', 'living'), makeRoom('b', 'kitchen'), makeRoom('c', 'bedroom')];
    const containers: Rect[] = [
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 10, y: 0, w: 1, h: 1 },
    ];
    const buckets = assignRoomsToContainers(rooms, containers);
    expect(buckets[0].length).toBeGreaterThan(0);
    expect(buckets[1].length).toBeGreaterThan(0);
    expect(buckets.flat().sort()).toEqual(['a', 'b', 'c']);
  });

  it('assigns each room exactly once', () => {
    const program = programFor('4 bedrooms, 2 baths, study', L_BOUNDARY);
    const buckets = assignRoomsToContainers(program.rooms, decompose(L_BOUNDARY));
    expect(buckets.flat().sort()).toEqual(program.rooms.map((r) => r.id).sort());
  });
});

// ---------------------------------------------------------------------------

describe('anneal', () => {
  it('is deterministic for a given seed', () => {
    const program = programFor('3 bedrooms, 2 baths, 120 m2', RECT_BOUNDARY);
    const containers = decompose(RECT_BOUNDARY);

    const a = anneal(program, RECT_BOUNDARY, containers, { seed: 7 });
    const b = anneal(program, RECT_BOUNDARY, containers, { seed: 7 });

    expect(a.evaluation.cost).toBe(b.evaluation.cost);
    expect(a.placements.map((p) => p.rect)).toEqual(b.placements.map((p) => p.rect));
  });

  it('produces different layouts for different seeds', () => {
    const program = programFor('3 bedrooms, 2 baths, 120 m2', RECT_BOUNDARY);
    const containers = decompose(RECT_BOUNDARY);
    const a = anneal(program, RECT_BOUNDARY, containers, { seed: 1 });
    const b = anneal(program, RECT_BOUNDARY, containers, { seed: 2 });
    expect(layoutSignature(a.placements)).not.toBe(layoutSignature(b.placements));
  });

  it('improves on its starting point', () => {
    const program = programFor('4 bedrooms, 2 baths, study, dining', RECT_BOUNDARY);
    const containers = decompose(RECT_BOUNDARY);
    const rng = makeRng(3);
    const start = initialState(program, containers, rng);
    const startCost = evaluate(placementsOf(start, program), program, RECT_BOUNDARY).cost;

    const result = anneal(program, RECT_BOUNDARY, containers, { seed: 3 });
    expect(result.evaluation.cost).toBeLessThan(startCost);
  });

  it('tiles the site exactly, on every shape', () => {
    for (const boundary of [RECT_BOUNDARY, L_BOUNDARY]) {
      const program = programFor('3 bedrooms, 2 baths, dining', boundary);
      const containers = decompose(boundary);
      const result = anneal(program, boundary, containers, { seed: 4 });

      const rects = result.placements.map((p) => p.rect);
      expect(rects.reduce((a, r) => a + area(r), 0)).toBeCloseTo(boundaryArea(boundary), 6);
      expect(anyOverlap(rects)).toBe(false);
      expect(result.placements).toHaveLength(program.rooms.length);
    }
  });
});

// ---------------------------------------------------------------------------

describe('generatePlans', () => {
  it('returns ranked, distinct plans', () => {
    const program = programFor('3 bedrooms, 2 baths, 120 m2, open plan kitchen', RECT_BOUNDARY);
    const plans = generatePlans(program, RECT_BOUNDARY, { variants: 6, keep: 4 });

    expect(plans.length).toBeGreaterThan(0);
    expect(plans.length).toBeLessThanOrEqual(4);

    for (let i = 1; i < plans.length; i++) {
      expect(plans[i - 1].score.overall).toBeGreaterThanOrEqual(plans[i].score.overall);
    }

    const signatures = plans.map((p) =>
      layoutSignature(p.rooms.map((r) => ({ spec: r.spec, rect: r.rect }))),
    );
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it('is reproducible end to end', () => {
    const program = programFor('3 bedrooms, 2 baths', RECT_BOUNDARY);
    const a = generatePlans(program, RECT_BOUNDARY, { seeds: [1, 2, 3] });
    const b = generatePlans(program, RECT_BOUNDARY, { seeds: [1, 2, 3] });
    expect(JSON.stringify(a.map((p) => p.rooms.map((r) => r.rect)))).toBe(
      JSON.stringify(b.map((p) => p.rooms.map((r) => r.rect))),
    );
  });

  it('reports progress once per seed', () => {
    const program = programFor('2 bedrooms', RECT_BOUNDARY);
    const calls: Array<[number, number]> = [];
    generatePlans(program, RECT_BOUNDARY, {
      seeds: [1, 2, 3],
      onProgress: (done, total) => calls.push([done, total]),
    });
    expect(calls).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('produces every room on an L-shaped site', () => {
    const program = programFor('3 bedrooms, 2 baths, dining', L_BOUNDARY);
    const plans = generatePlans(program, L_BOUNDARY, { seeds: [1, 2] });
    for (const plan of plans) {
      expect(plan.rooms).toHaveLength(program.rooms.length);
      const total = plan.rooms.reduce((a, r) => a + area(r.rect), 0);
      expect(total).toBeCloseTo(boundaryArea(L_BOUNDARY), 6);
    }
  });

  it('returns nothing when there is nothing to place', () => {
    const empty: ProgramSpec = {
      rooms: [],
      adjacency: [],
      separation: [],
      entry: { edge: 'S' },
      totalArea: 0,
      circulationRatio: 0.12,
    };
    expect(generatePlans(empty, RECT_BOUNDARY)).toEqual([]);
  });
});
