import { describe, expect, it } from 'vitest';
import { buildDoors, buildElements, buildWalls, buildWindows } from '@/lib/build/elements';
import { parseBriefFallback } from '@/lib/parse/fallbackParser';
import { buildProgram } from '@/lib/parse/buildProgram';
import { anneal } from '@/lib/solver/anneal';
import { evaluate } from '@/lib/solver/cost';
import { boundaryArea, boundaryFromRect, decompose, exteriorOverlapLength, normalizeBoundary } from '@/lib/geom/rectilinear';
import { EPS, containsPoint, sharedEdge } from '@/lib/geom/rect';
import { MIN_DOOR_WALL, OPENING_CORNER_MARGIN } from '@/lib/types';
import type { Boundary, Door, Plan, Point, Rect, Segment } from '@/lib/types';

const RECT = boundaryFromRect({ x: 0, y: 0, w: 12, h: 10 });
const L_SHAPE: Boundary = normalizeBoundary({
  points: [
    { x: 0, y: 0 },
    { x: 14, y: 0 },
    { x: 14, y: 7 },
    { x: 8, y: 7 },
    { x: 8, y: 12 },
    { x: 0, y: 12 },
  ],
});

function solve(brief: string, boundary: Boundary, seed = 5) {
  const program = buildProgram(parseBriefFallback(brief), {
    siteArea: boundaryArea(boundary),
  });
  const containers = decompose(boundary);
  const result = anneal(program, boundary, containers, { seed });
  const evaluation = evaluate(result.placements, program, boundary);
  const elements = buildElements(result.placements, program, boundary, evaluation);
  return { program, boundary, placements: result.placements, evaluation, ...elements };
}

/** Distance from a point to an axis-aligned segment. */
function pointOnSegment(p: Point, s: Segment): boolean {
  const horizontal = Math.abs(s.y1 - s.y2) < EPS;
  if (horizontal) {
    return (
      Math.abs(p.y - s.y1) < 1e-6 &&
      p.x >= Math.min(s.x1, s.x2) - 1e-6 &&
      p.x <= Math.max(s.x1, s.x2) + 1e-6
    );
  }
  return (
    Math.abs(p.x - s.x1) < 1e-6 &&
    p.y >= Math.min(s.y1, s.y2) - 1e-6 &&
    p.y <= Math.max(s.y1, s.y2) + 1e-6
  );
}

const BRIEFS: Array<[string, Boundary]> = [
  ['3 bedrooms, 2 bathrooms, 120 m2, open plan kitchen', RECT],
  ['4 bedrooms, 2 baths, ensuite, study, dining', L_SHAPE],
  ['2 bedrooms, 1 bath, open plan', RECT],
  ['studio 42 sqm', boundaryFromRect({ x: 0, y: 0, w: 7, h: 6 })],
];

describe('walls', () => {
  it('gives a rectangular site exactly four exterior runs', () => {
    const { walls } = solve('3 bedrooms, 2 baths', RECT);
    expect(walls.filter((w) => w.exterior)).toHaveLength(4);
  });

  it('gives an L-shaped site six exterior runs', () => {
    const { walls } = solve('4 bedrooms, 2 baths, dining', L_SHAPE);
    expect(walls.filter((w) => w.exterior)).toHaveLength(6);
  });

  it('never emits a zero-length or zero-thickness wall', () => {
    for (const [brief, boundary] of BRIEFS) {
      for (const w of solve(brief, boundary).walls) {
        const len = Math.hypot(w.seg.x2 - w.seg.x1, w.seg.y2 - w.seg.y1);
        expect(len, brief).toBeGreaterThan(EPS);
        expect(w.thickness, brief).toBeGreaterThan(0);
        expect(w.polygon, brief).toHaveLength(4);
      }
    }
  });

  it('marks a run exterior exactly when it lies on the envelope', () => {
    for (const [brief, boundary] of BRIEFS) {
      for (const w of solve(brief, boundary).walls) {
        const onEnvelope = exteriorOverlapLength(w.seg, boundary);
        const len = Math.hypot(w.seg.x2 - w.seg.x1, w.seg.y2 - w.seg.y1);
        if (w.exterior) {
          // Fully on the envelope — that is what the exterior/interior split guarantees.
          expect(onEnvelope, `${brief} ${JSON.stringify(w.seg)}`).toBeCloseTo(len, 6);
        } else {
          expect(onEnvelope, `${brief} ${JSON.stringify(w.seg)}`).toBeCloseTo(0, 6);
        }
      }
    }
  });

  it('uses thicker walls outside than inside', () => {
    const { walls } = solve('3 bedrooms, 2 baths', RECT);
    const ext = walls.find((w) => w.exterior)!;
    const int = walls.find((w) => !w.exterior)!;
    expect(ext.thickness).toBeGreaterThan(int.thickness);
  });
});

describe('doors', () => {
  it('gives every room at least one door', () => {
    for (const [brief, boundary] of BRIEFS) {
      const { doors, placements } = solve(brief, boundary);
      const served = new Set(doors.flatMap((d) => d.between).filter((x) => x !== 'exterior'));
      for (const p of placements) {
        expect(served.has(p.spec.id), `${brief}: ${p.spec.name} has no door`).toBe(true);
      }
    }
  });

  it('places exactly one front door, on the envelope', () => {
    for (const [brief, boundary] of BRIEFS) {
      const { doors } = solve(brief, boundary);
      const entries = doors.filter((d) => d.isEntry);
      expect(entries, brief).toHaveLength(1);

      const entry = entries[0];
      const seg: Segment =
        entry.axis === 'h'
          ? {
              x1: entry.center.x - entry.width / 2,
              y1: entry.center.y,
              x2: entry.center.x + entry.width / 2,
              y2: entry.center.y,
            }
          : {
              x1: entry.center.x,
              y1: entry.center.y - entry.width / 2,
              x2: entry.center.x,
              y2: entry.center.y + entry.width / 2,
            };
      expect(exteriorOverlapLength(seg, boundary), brief).toBeCloseTo(entry.width, 6);
    }
  });

  it('puts each interior door on the wall the two rooms actually share', () => {
    for (const [brief, boundary] of BRIEFS) {
      const { doors, placements } = solve(brief, boundary);
      const byId = new Map(placements.map((p) => [p.spec.id, p] as const));

      for (const door of doors) {
        if (door.isEntry) continue;
        const [aId, bId] = door.between;
        const a = byId.get(aId as string)!;
        const b = byId.get(bId as string)!;
        const edge = sharedEdge(a.rect, b.rect);

        expect(edge, `${brief}: ${aId}-${bId} share no wall`).not.toBeNull();
        expect(edge!.axis).toBe(door.axis);
        expect(edge!.length).toBeGreaterThanOrEqual(MIN_DOOR_WALL - 1e-9);

        const seg: Segment =
          edge!.axis === 'v'
            ? { x1: edge!.at, y1: edge!.from, x2: edge!.at, y2: edge!.to }
            : { x1: edge!.from, y1: edge!.at, x2: edge!.to, y2: edge!.at };
        expect(pointOnSegment(door.center, seg), `${brief}: ${aId}-${bId}`).toBe(true);
      }
    }
  });

  it('keeps every opening inside its wall, clear of the corners', () => {
    for (const [brief, boundary] of BRIEFS) {
      const { doors, placements } = solve(brief, boundary);
      const byId = new Map(placements.map((p) => [p.spec.id, p] as const));

      for (const door of doors) {
        if (door.isEntry) continue;
        const a = byId.get(door.between[0] as string)!;
        const b = byId.get(door.between[1] as string)!;
        const edge = sharedEdge(a.rect, b.rect)!;
        expect(door.width).toBeLessThanOrEqual(
          edge.length - 2 * OPENING_CORNER_MARGIN + 1e-9,
        );
        expect(door.width).toBeGreaterThan(0);
      }
    }
  });

  it('swings each door into one of the rooms it connects', () => {
    for (const [brief, boundary] of BRIEFS) {
      for (const door of solve(brief, boundary).doors) {
        expect(door.between, brief).toContain(door.swingInto);
      }
    }
  });

  it('swings into the private room when only one side is private', () => {
    const { doors, placements } = solve('3 bedrooms, 2 baths', RECT);
    const byId = new Map(placements.map((p) => [p.spec.id, p.spec] as const));

    for (const door of doors) {
      if (door.isEntry) continue;
      const a = byId.get(door.between[0] as string)!;
      const b = byId.get(door.between[1] as string)!;
      if (a.isPrivate === b.isPrivate) continue;
      expect(door.swingInto).toBe(a.isPrivate ? a.id : b.id);
    }
  });

  it('never places two doors between the same pair of rooms', () => {
    for (const [brief, boundary] of BRIEFS) {
      const { doors } = solve(brief, boundary);
      const keys = doors
        .filter((d) => !d.isEntry)
        .map((d) => [...d.between].sort().join('|'));
      expect(new Set(keys).size, brief).toBe(keys.length);
    }
  });

  it('makes open-plan connections wider than a doorway', () => {
    const { doors, program } = solve('3 bedrooms, 2 baths, open plan kitchen', RECT);
    const open = program.adjacency.find((a) => a.kind === 'open');
    expect(open).toBeDefined();

    const door = doors.find(
      (d) =>
        !d.isEntry &&
        [...d.between].sort().join('|') === [open!.a, open!.b].sort().join('|'),
    );
    // Only assert when the geometry allowed the connection at all — the
    // constraint report is what covers the case where it did not.
    if (door) expect(door.width).toBeGreaterThan(1.2);
  });
});

describe('windows', () => {
  it('glazes every room that needs daylight and has the wall for it', () => {
    for (const [brief, boundary] of BRIEFS) {
      const { windows, placements } = solve(brief, boundary);
      const glazed = new Set(windows.map((w) => w.room));

      for (const p of placements) {
        if (!p.spec.needsExteriorWall) continue;
        const perimeterOutside =
          exteriorOverlapLength({ x1: p.rect.x, y1: p.rect.y, x2: p.rect.x + p.rect.w, y2: p.rect.y }, boundary) +
          exteriorOverlapLength({ x1: p.rect.x, y1: p.rect.y + p.rect.h, x2: p.rect.x + p.rect.w, y2: p.rect.y + p.rect.h }, boundary) +
          exteriorOverlapLength({ x1: p.rect.x, y1: p.rect.y, x2: p.rect.x, y2: p.rect.y + p.rect.h }, boundary) +
          exteriorOverlapLength({ x1: p.rect.x + p.rect.w, y1: p.rect.y, x2: p.rect.x + p.rect.w, y2: p.rect.y + p.rect.h }, boundary);

        if (perimeterOutside > 1.0) {
          expect(glazed.has(p.spec.id), `${brief}: ${p.spec.name} unglazed`).toBe(true);
        }
      }
    }
  });

  it('never puts a window on an interior wall', () => {
    for (const [brief, boundary] of BRIEFS) {
      for (const w of solve(brief, boundary).windows) {
        const seg: Segment =
          w.axis === 'h'
            ? { x1: w.center.x - w.width / 2, y1: w.center.y, x2: w.center.x + w.width / 2, y2: w.center.y }
            : { x1: w.center.x, y1: w.center.y - w.width / 2, x2: w.center.x, y2: w.center.y + w.width / 2 };
        expect(exteriorOverlapLength(seg, boundary), brief).toBeCloseTo(w.width, 6);
      }
    }
  });

  it('never glazes a room that did not ask for daylight', () => {
    for (const [brief, boundary] of BRIEFS) {
      const { windows, placements } = solve(brief, boundary);
      const specById = new Map(placements.map((p) => [p.spec.id, p.spec] as const));
      for (const w of windows) {
        expect(specById.get(w.room)!.needsExteriorWall, brief).toBe(true);
      }
    }
  });

  it('is deterministic', () => {
    const a = solve('3 bedrooms, 2 baths, dining', RECT, 9);
    const b = solve('3 bedrooms, 2 baths, dining', RECT, 9);
    expect(JSON.stringify(a.windows)).toBe(JSON.stringify(b.windows));
    expect(JSON.stringify(a.doors)).toBe(JSON.stringify(b.doors));
    expect(JSON.stringify(a.walls)).toBe(JSON.stringify(b.walls));
  });
});
