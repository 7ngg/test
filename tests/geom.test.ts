import { describe, expect, it } from 'vitest';
import {
  aspect,
  area,
  bbox,
  containsPoint,
  edgesOf,
  inset,
  overlapArea,
  overlaps,
  sharedEdge,
  sharedEdgeLength,
} from '@/lib/geom/rect';
import {
  boundaryArea,
  boundaryFromRect,
  decompose,
  exteriorOverlapLength,
  isRectilinear,
  normalizeBoundary,
  pointInBoundary,
  signedArea,
} from '@/lib/geom/rectilinear';
import type { Boundary, Rect } from '@/lib/types';

// --- fixtures --------------------------------------------------------------

const RECT: Boundary = boundaryFromRect({ x: 0, y: 0, w: 12, h: 10 });

/** L-shape: 12x10 with a 5x4 bite out of the top-right. */
const L_SHAPE: Boundary = {
  points: [
    { x: 0, y: 0 },
    { x: 12, y: 0 },
    { x: 12, y: 6 },
    { x: 7, y: 6 },
    { x: 7, y: 10 },
    { x: 0, y: 10 },
  ],
};

/** U-shape: 12x10 with a 6x6 notch cut down from the top middle. */
const U_SHAPE: Boundary = {
  points: [
    { x: 0, y: 0 },
    { x: 12, y: 0 },
    { x: 12, y: 10 },
    { x: 9, y: 10 },
    { x: 9, y: 4 },
    { x: 3, y: 4 },
    { x: 3, y: 10 },
    { x: 0, y: 10 },
  ],
};

/** T-shape: wide bar along the bottom, stem rising from the middle. */
const T_SHAPE: Boundary = {
  points: [
    { x: 0, y: 0 },
    { x: 12, y: 0 },
    { x: 12, y: 4 },
    { x: 8, y: 4 },
    { x: 8, y: 10 },
    { x: 4, y: 10 },
    { x: 4, y: 4 },
    { x: 0, y: 4 },
  ],
};

/** Total area of a rect list, and a pairwise-overlap check. */
function sumArea(rects: Rect[]): number {
  return rects.reduce((a, r) => a + area(r), 0);
}

function anyOverlap(rects: Rect[]): boolean {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (overlaps(rects[i], rects[j])) return true;
    }
  }
  return false;
}

// --- rect ------------------------------------------------------------------

describe('rect primitives', () => {
  it('computes area and aspect', () => {
    expect(area({ x: 0, y: 0, w: 3, h: 4 })).toBe(12);
    expect(aspect({ x: 0, y: 0, w: 4, h: 2 })).toBe(2);
    expect(aspect({ x: 0, y: 0, w: 3, h: 3 })).toBe(1);
  });

  it('detects overlap but not mere contact', () => {
    const a = { x: 0, y: 0, w: 4, h: 4 };
    const b = { x: 4, y: 0, w: 4, h: 4 }; // touching
    const c = { x: 2, y: 2, w: 4, h: 4 }; // overlapping
    expect(overlaps(a, b)).toBe(false);
    expect(overlaps(a, c)).toBe(true);
    expect(overlapArea(a, c)).toBe(4);
  });

  it('finds the shared wall between side-by-side rects', () => {
    const a = { x: 0, y: 0, w: 4, h: 6 };
    const b = { x: 4, y: 2, w: 3, h: 6 };
    const e = sharedEdge(a, b);
    expect(e).not.toBeNull();
    expect(e!.axis).toBe('v');
    expect(e!.at).toBe(4);
    expect(e!.from).toBe(2);
    expect(e!.to).toBe(6);
    expect(e!.length).toBe(4);
  });

  it('finds the shared wall between stacked rects', () => {
    const a = { x: 0, y: 0, w: 6, h: 3 };
    const b = { x: 2, y: 3, w: 6, h: 3 };
    const e = sharedEdge(a, b);
    expect(e!.axis).toBe('h');
    expect(e!.at).toBe(3);
    expect(e!.length).toBe(4);
  });

  it('reports no shared wall for corner-only contact', () => {
    const a = { x: 0, y: 0, w: 4, h: 4 };
    const b = { x: 4, y: 4, w: 4, h: 4 };
    expect(sharedEdge(a, b)).toBeNull();
    expect(sharedEdgeLength(a, b)).toBe(0);
  });

  it('reports no shared wall for separated rects', () => {
    expect(sharedEdgeLength({ x: 0, y: 0, w: 2, h: 2 }, { x: 5, y: 0, w: 2, h: 2 })).toBe(0);
  });

  it('tolerates float drift from proportional splits', () => {
    // 10 split 1/3 : 2/3 — the seam lands on a non-representable value.
    const w = 10 / 3;
    const a = { x: 0, y: 0, w, h: 5 };
    const b = { x: w, y: 0, w: 10 - w, h: 5 };
    expect(sharedEdgeLength(a, b)).toBeCloseTo(5, 9);
  });

  it('insets a rect for wall thickness', () => {
    const r = inset({ x: 0, y: 0, w: 4, h: 4 }, 0.15, 0.05, 0.15, 0.05);
    expect(r.x).toBeCloseTo(0.15);
    expect(r.w).toBeCloseTo(3.8);
    expect(r.h).toBeCloseTo(3.8);
  });

  it('never insets a rect to a negative size', () => {
    const r = inset({ x: 0, y: 0, w: 0.2, h: 0.2 }, 1, 1, 1, 1);
    expect(r.w).toBe(0);
    expect(r.h).toBe(0);
  });

  it('reports rect edges and containment', () => {
    const r = { x: 1, y: 2, w: 4, h: 3 };
    expect(edgesOf(r).N.y1).toBe(5);
    expect(edgesOf(r).E.x1).toBe(5);
    expect(containsPoint(r, { x: 2, y: 3 })).toBe(true);
    expect(containsPoint(r, { x: 0, y: 3 })).toBe(false);
  });

  it('computes a bounding box', () => {
    expect(bbox([{ x: 0, y: 0, w: 2, h: 2 }, { x: 4, y: 1, w: 2, h: 6 }])).toEqual({
      x: 0,
      y: 0,
      w: 6,
      h: 7,
    });
  });
});

// --- boundary --------------------------------------------------------------

describe('boundary', () => {
  it('computes area for all fixtures', () => {
    expect(boundaryArea(RECT)).toBeCloseTo(120);
    expect(boundaryArea(L_SHAPE)).toBeCloseTo(120 - 5 * 4);
    expect(boundaryArea(U_SHAPE)).toBeCloseTo(120 - 6 * 6);
    expect(boundaryArea(T_SHAPE)).toBeCloseTo(12 * 4 + 4 * 6);
  });

  it('recognises rectilinear polygons', () => {
    expect(isRectilinear(RECT)).toBe(true);
    expect(isRectilinear(L_SHAPE)).toBe(true);
    expect(isRectilinear({ points: [{ x: 0, y: 0 }, { x: 4, y: 1 }, { x: 0, y: 4 }] })).toBe(
      false,
    );
  });

  it('normalizes winding to counter-clockwise', () => {
    const cw: Boundary = { points: [...RECT.points].reverse() };
    expect(signedArea(cw)).toBeLessThan(0);
    expect(signedArea(normalizeBoundary(cw))).toBeGreaterThan(0);
  });

  it('drops collinear and duplicate vertices', () => {
    const noisy: Boundary = {
      points: [
        { x: 0, y: 0 },
        { x: 6, y: 0 }, // collinear midpoint of the bottom edge
        { x: 12, y: 0 },
        { x: 12, y: 0 }, // duplicate
        { x: 12, y: 10 },
        { x: 0, y: 10 },
      ],
    };
    expect(normalizeBoundary(noisy).points).toHaveLength(4);
  });

  it('snaps to the drawing grid', () => {
    const off: Boundary = {
      points: [
        { x: 0.03, y: -0.02 },
        { x: 11.97, y: 0.01 },
        { x: 12.02, y: 9.98 },
        { x: -0.01, y: 10.04 },
      ],
    };
    for (const p of normalizeBoundary(off, 0.1).points) {
      expect(Math.abs(p.x * 10 - Math.round(p.x * 10))).toBeLessThan(1e-9);
      expect(Math.abs(p.y * 10 - Math.round(p.y * 10))).toBeLessThan(1e-9);
    }
  });

  it('tests point containment, including the notch of a U', () => {
    expect(pointInBoundary(U_SHAPE, { x: 6, y: 2 })).toBe(true); // in the base
    expect(pointInBoundary(U_SHAPE, { x: 6, y: 7 })).toBe(false); // in the notch
    expect(pointInBoundary(U_SHAPE, { x: 1, y: 7 })).toBe(true); // in the left arm
    expect(pointInBoundary(U_SHAPE, { x: 20, y: 5 })).toBe(false); // outside
    expect(pointInBoundary(RECT, { x: 0, y: 5 })).toBe(true); // on the edge
  });

  it('measures how much of a segment lies on the envelope', () => {
    // Bottom edge of the site, fully exterior.
    expect(exteriorOverlapLength({ x1: 2, y1: 0, x2: 8, y2: 0 }, RECT)).toBeCloseTo(6);
    // Interior horizontal line, not on the envelope at all.
    expect(exteriorOverlapLength({ x1: 2, y1: 5, x2: 8, y2: 5 }, RECT)).toBeCloseTo(0);
    // Left edge, partially covered.
    expect(exteriorOverlapLength({ x1: 0, y1: 2, x2: 0, y2: 7 }, RECT)).toBeCloseTo(5);
    // In the L, the line y=6 is exterior only where x > 7.
    expect(exteriorOverlapLength({ x1: 5, y1: 6, x2: 12, y2: 6 }, L_SHAPE)).toBeCloseTo(5);
  });
});

// --- decomposition ---------------------------------------------------------

describe('decompose', () => {
  const cases: Array<[string, Boundary, number]> = [
    ['rectangle', RECT, 1],
    ['L', L_SHAPE, 2],
    ['U', U_SHAPE, 3],
    ['T', T_SHAPE, 3],
  ];

  for (const [name, shape, expectedCount] of cases) {
    describe(name, () => {
      const rects = decompose(shape);

      it(`yields ${expectedCount} rect(s)`, () => {
        expect(rects).toHaveLength(expectedCount);
      });

      it('covers exactly the polygon area', () => {
        expect(sumArea(rects)).toBeCloseTo(boundaryArea(shape), 9);
      });

      it('produces no overlaps', () => {
        expect(anyOverlap(rects)).toBe(false);
      });

      it('keeps every rect inside the polygon', () => {
        for (const r of rects) {
          const mid = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
          expect(pointInBoundary(shape, mid), JSON.stringify(r)).toBe(true);
        }
      });
    });
  }

  it('returns the whole rectangle as a single rect', () => {
    expect(decompose(RECT)[0]).toEqual({ x: 0, y: 0, w: 12, h: 10 });
  });

  it('splits the L into the tall left block and the short right block', () => {
    const rects = decompose(L_SHAPE).sort((a, b) => a.x - b.x);
    expect(rects[0]).toEqual({ x: 0, y: 0, w: 7, h: 10 });
    expect(rects[1]).toEqual({ x: 7, y: 0, w: 5, h: 6 });
  });

  it('rejects a non-rectilinear polygon', () => {
    expect(() =>
      decompose({ points: [{ x: 0, y: 0 }, { x: 4, y: 1 }, { x: 4, y: 4 }, { x: 0, y: 4 }] }),
    ).toThrow(/rectilinear/);
  });

  it('is unaffected by input winding order', () => {
    const cw: Boundary = { points: [...L_SHAPE.points].reverse() };
    expect(sumArea(decompose(cw))).toBeCloseTo(boundaryArea(L_SHAPE), 9);
  });
});
