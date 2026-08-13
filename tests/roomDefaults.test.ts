import { describe, expect, it } from 'vitest';
import { ROOM_DEFAULTS, fitToTotalArea, makeRoom } from '@/lib/roomDefaults';
import type { RoomType } from '@/lib/types';

describe('makeRoom', () => {
  it('fills every field from the defaults table', () => {
    const r = makeRoom('b1', 'bedroom');
    expect(r.id).toBe('b1');
    expect(r.type).toBe('bedroom');
    expect(r.name).toBe('Bedroom');
    expect(r.targetArea).toBe(ROOM_DEFAULTS.bedroom.targetArea);
    expect(r.minWidth).toBe(ROOM_DEFAULTS.bedroom.minWidth);
    expect(r.isPrivate).toBe(true);
  });

  it('widens the area envelope to admit an explicit target', () => {
    // Default bedroom ceiling is 20 m²; asking for 30 must not be clamped away.
    const r = makeRoom('b1', 'bedroom', { targetArea: 30 });
    expect(r.targetArea).toBe(30);
    expect(r.maxArea).toBeGreaterThanOrEqual(30);
  });

  it('widens the floor to admit a small explicit target', () => {
    const r = makeRoom('b1', 'bedroom', { targetArea: 7 });
    expect(r.minArea).toBeLessThanOrEqual(7);
  });

  it('leaves corridors exempt from the aspect penalty', () => {
    expect(makeRoom('c1', 'corridor').maxAspect).toBe(Infinity);
    expect(makeRoom('h1', 'hall').maxAspect).toBe(Infinity);
  });
});

describe('ROOM_DEFAULTS', () => {
  it('has a coherent area envelope for every type', () => {
    for (const [type, d] of Object.entries(ROOM_DEFAULTS)) {
      expect(d.minArea, type).toBeGreaterThan(0);
      expect(d.minArea, type).toBeLessThanOrEqual(d.targetArea);
      expect(d.targetArea, type).toBeLessThanOrEqual(d.maxArea);
      expect(d.minWidth, type).toBeGreaterThan(0);
      // A room must be able to reach its minimum area without going below its
      // minimum width in both directions.
      expect(d.minWidth * d.minWidth, type).toBeLessThanOrEqual(d.maxArea);
    }
  });

  it('covers every RoomType in the union', () => {
    const types: RoomType[] = [
      'living', 'kitchen', 'dining', 'bedroom', 'master_bedroom',
      'bathroom', 'ensuite', 'wc', 'hall', 'corridor', 'entry',
      'storage', 'office', 'laundry', 'garage',
    ];
    for (const t of types) expect(ROOM_DEFAULTS[t], t).toBeDefined();
  });
});

describe('fitToTotalArea', () => {
  it('scales targets toward the requested total', () => {
    const rooms = [
      makeRoom('l', 'living'),
      makeRoom('k', 'kitchen'),
      makeRoom('b1', 'bedroom'),
    ];
    const fitted = fitToTotalArea(rooms, 60);
    const sum = fitted.reduce((a, r) => a + r.targetArea, 0);
    expect(sum).toBeCloseTo(60, 1);
  });

  it('never pushes a room outside its own area limits', () => {
    const rooms = [makeRoom('wc', 'wc'), makeRoom('l', 'living')];
    // Absurdly large total — clamping must hold.
    const fitted = fitToTotalArea(rooms, 500);
    for (const r of fitted) {
      expect(r.targetArea).toBeGreaterThanOrEqual(r.minArea);
      expect(r.targetArea).toBeLessThanOrEqual(r.maxArea);
    }
  });

  it('is a no-op on degenerate input', () => {
    const rooms = [makeRoom('l', 'living')];
    expect(fitToTotalArea(rooms, 0)).toEqual(rooms);
    expect(fitToTotalArea([], 100)).toEqual([]);
  });
});
