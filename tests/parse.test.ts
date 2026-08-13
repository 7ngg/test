import { describe, expect, it } from 'vitest';
import { parseBriefFallback } from '@/lib/parse/fallbackParser';
import { WALL_AREA_ALLOWANCE, buildProgram } from '@/lib/parse/buildProgram';
import { briefExtractionJsonSchema, parseExtraction } from '@/lib/parse/schema';
import { CIRCULATION_TYPES } from '@/lib/roomDefaults';
import type { RoomType } from '@/lib/types';

const typesOf = (ids: { type: RoomType }[]) => ids.map((r) => r.type);
const countType = (rooms: { type: RoomType }[], t: RoomType) =>
  rooms.filter((r) => r.type === t).length;

describe('fallback parser', () => {
  it('reads digit bedroom and bathroom counts', () => {
    const x = parseBriefFallback('3 bedrooms, 2 bathrooms, 120 m2');
    expect(countType(x.rooms, 'bedroom') + countType(x.rooms, 'master_bedroom')).toBe(3);
    expect(countType(x.rooms, 'bathroom')).toBe(2);
    expect(x.totalArea).toBe(120);
  });

  it('reads the "3br" shorthand', () => {
    const x = parseBriefFallback('3br 120m2 open kitchen');
    expect(countType(x.rooms, 'bedroom') + countType(x.rooms, 'master_bedroom')).toBe(3);
    expect(x.totalArea).toBe(120);
  });

  it('reads spelled-out numbers', () => {
    const x = parseBriefFallback('three bedrooms and two baths');
    expect(countType(x.rooms, 'bedroom') + countType(x.rooms, 'master_bedroom')).toBe(3);
    expect(countType(x.rooms, 'bathroom')).toBe(2);
  });

  it('accepts several ways of writing the area', () => {
    expect(parseBriefFallback('120m²').totalArea).toBe(120);
    expect(parseBriefFallback('120 sqm').totalArea).toBe(120);
    expect(parseBriefFallback('135 square metres').totalArea).toBe(135);
    expect(parseBriefFallback('98.5 square meters').totalArea).toBe(98.5);
  });

  it('always yields at least a living room and a kitchen', () => {
    const x = parseBriefFallback('');
    expect(typesOf(x.rooms)).toContain('living');
    expect(typesOf(x.rooms)).toContain('kitchen');
  });

  it('defaults to a two-bedroom house when the brief says nothing', () => {
    const x = parseBriefFallback('a nice home');
    expect(countType(x.rooms, 'bedroom') + countType(x.rooms, 'master_bedroom')).toBe(2);
  });

  it('gives a studio no bedrooms', () => {
    const x = parseBriefFallback('a compact studio, 40 m2');
    expect(countType(x.rooms, 'bedroom') + countType(x.rooms, 'master_bedroom')).toBe(0);
  });

  it('makes the first bedroom the master', () => {
    const x = parseBriefFallback('3 bedrooms');
    expect(x.rooms.find((r) => r.id === 'bed1')?.type).toBe('master_bedroom');
    expect(x.rooms.find((r) => r.id === 'bed2')?.type).toBe('bedroom');
  });

  it('detects optional rooms only when mentioned', () => {
    const plain = parseBriefFallback('2 bedrooms');
    expect(typesOf(plain.rooms)).not.toContain('office');
    expect(typesOf(plain.rooms)).not.toContain('garage');
    expect(typesOf(plain.rooms)).not.toContain('dining');

    const rich = parseBriefFallback(
      '3 beds, separate dining, a study, utility room, double garage, powder room, walk-in pantry',
    );
    const types = typesOf(rich.rooms);
    expect(types).toContain('dining');
    expect(types).toContain('office');
    expect(types).toContain('laundry');
    expect(types).toContain('garage');
    expect(types).toContain('wc');
    expect(types).toContain('storage');
  });

  it('adds an ensuite and links it via the program builder', () => {
    const x = parseBriefFallback('3 bedrooms with a master ensuite');
    expect(typesOf(x.rooms)).toContain('ensuite');
  });

  it('turns open-plan language into an open adjacency', () => {
    for (const brief of [
      'open plan kitchen',
      'open-concept living',
      'kitchen open to the living room',
      'open kitchen',
    ]) {
      const x = parseBriefFallback(brief);
      expect(x.adjacency.some((a) => a.kind === 'open'), brief).toBe(true);
    }
  });

  it('leaves adjacency empty when nothing suggests open plan', () => {
    expect(parseBriefFallback('3 bedrooms, 2 baths').adjacency).toHaveLength(0);
  });

  it('reads the entry direction', () => {
    expect(parseBriefFallback('entrance on the north side').entry?.edge).toBe('N');
    expect(parseBriefFallback('front door faces west').entry?.edge).toBe('W');
    expect(parseBriefFallback('3 bedrooms').entry).toBeUndefined();
  });

  it('reads a requested orientation', () => {
    expect(
      parseBriefFallback('south-facing living room').rooms.find((r) => r.id === 'living')
        ?.orientation,
    ).toBe('S');
  });

  it('emits output that satisfies the shared schema', () => {
    const briefs = [
      '',
      '3br 120m2 open kitchen',
      'studio 40 sqm',
      '4 bedrooms, 3 bathrooms, dining, study, garage, ensuite, north entrance',
    ];
    for (const b of briefs) {
      expect(() => parseExtraction(parseBriefFallback(b)), b).not.toThrow();
    }
  });
});

describe('schema', () => {
  it('derives a JSON Schema with no dialect key', () => {
    const js = briefExtractionJsonSchema();
    expect(js.$schema).toBeUndefined();
    expect(js.type).toBe('object');
    expect(Object.keys(js.properties as object)).toContain('rooms');
  });

  it('rejects a malformed extraction', () => {
    expect(() => parseExtraction({ rooms: [{ id: 'x', type: 'dungeon' }] })).toThrow();
    expect(() => parseExtraction({})).toThrow();
  });
});

describe('buildProgram', () => {
  const build = (brief: string, siteArea = 120) =>
    buildProgram(parseBriefFallback(brief), { siteArea });

  it('fits room targets to the site area, not to the stated total', () => {
    // Brief says 90 m²; the drawn site is 120 m². The partition covers the
    // whole site, so targets must be fitted to the site — less the wall
    // allowance, since targets describe usable floor area.
    const p = build('3 bedrooms 90 m2', 120);
    const sum = p.rooms.reduce((a, r) => a + r.targetArea, 0);
    expect(sum).toBeCloseTo(120 * (1 - WALL_AREA_ALLOWANCE), 0);
    expect(p.totalArea).toBe(120);
  });

  it('inserts circulation once there are two or more private rooms', () => {
    const p = build('3 bedrooms, 2 baths');
    expect(p.rooms.some((r) => CIRCULATION_TYPES.has(r.type))).toBe(true);
  });

  it('leaves a studio without a hall', () => {
    const p = build('studio 40 sqm', 40);
    expect(p.rooms.some((r) => CIRCULATION_TYPES.has(r.type))).toBe(false);
  });

  it('does not add a second hall when the brief already has one', () => {
    const p = buildProgram(
      {
        rooms: [
          { id: 'hall', type: 'hall' },
          { id: 'bed1', type: 'master_bedroom' },
          { id: 'bed2', type: 'bedroom' },
        ],
        adjacency: [],
        separation: [],
      },
      { siteArea: 80 },
    );
    expect(p.rooms.filter((r) => CIRCULATION_TYPES.has(r.type))).toHaveLength(1);
  });

  it('connects every non-ensuite room to circulation', () => {
    const p = build('3 bedrooms, 2 baths, ensuite');
    const hall = p.rooms.find((r) => CIRCULATION_TYPES.has(r.type))!;
    const linked = new Set(
      p.adjacency
        .filter((a) => a.a === hall.id || a.b === hall.id)
        .map((a) => (a.a === hall.id ? a.b : a.a)),
    );
    for (const r of p.rooms) {
      if (r.id === hall.id || r.type === 'ensuite') continue;
      expect(linked.has(r.id), `${r.id} not connected to circulation`).toBe(true);
    }
  });

  it('attaches the ensuite to the master bedroom, not to the hall', () => {
    const p = build('3 bedrooms with ensuite');
    const link = p.adjacency.find(
      (a) =>
        (a.a === 'ensuite1' && a.b === 'bed1') || (a.b === 'ensuite1' && a.a === 'bed1'),
    );
    expect(link).toBeDefined();
    expect(link!.kind).toBe('door');

    const hall = p.rooms.find((r) => CIRCULATION_TYPES.has(r.type))!;
    const ensuiteToHall = p.adjacency.some(
      (a) =>
        (a.a === 'ensuite1' && a.b === hall.id) || (a.b === 'ensuite1' && a.a === hall.id),
    );
    expect(ensuiteToHall).toBe(false);
  });

  it('keeps a stated open adjacency instead of the conventional "near"', () => {
    const p = build('open plan kitchen and living, 2 bedrooms');
    const rel = p.adjacency.find(
      (a) =>
        (a.a === 'kitchen' && a.b === 'living') || (a.b === 'kitchen' && a.a === 'living'),
    );
    expect(rel?.kind).toBe('open');
  });

  it('separates sanitary rooms from the kitchen by default', () => {
    const p = build('2 bedrooms, powder room');
    expect(
      p.separation.some(
        (s) =>
          (s.a === 'wc1' && s.b === 'kitchen') || (s.b === 'wc1' && s.a === 'kitchen'),
      ),
    ).toBe(true);
  });

  it('never emits an adjacency referencing an unknown room', () => {
    const p = buildProgram(
      {
        rooms: [{ id: 'living', type: 'living' }],
        adjacency: [{ a: 'living', b: 'ghost', kind: 'door' }],
        separation: [{ a: 'ghost', b: 'living' }],
      },
      { siteArea: 40 },
    );
    const ids = new Set(p.rooms.map((r) => r.id));
    for (const a of p.adjacency) {
      expect(ids.has(a.a) && ids.has(a.b)).toBe(true);
    }
    for (const s of p.separation) {
      expect(ids.has(s.a) && ids.has(s.b)).toBe(true);
    }
  });

  it('de-duplicates colliding room ids from the model', () => {
    const p = buildProgram(
      {
        rooms: [
          { id: 'bed', type: 'bedroom' },
          { id: 'bed', type: 'bedroom' },
          { id: 'bed', type: 'bedroom' },
        ],
        adjacency: [],
        separation: [],
      },
      { siteArea: 90 },
    );
    expect(new Set(p.rooms.map((r) => r.id)).size).toBe(p.rooms.length);
  });

  it('falls back to a minimal habitable program when given no rooms', () => {
    const p = buildProgram({ rooms: [], adjacency: [], separation: [] }, { siteArea: 60 });
    const types = typesOf(p.rooms);
    expect(types).toContain('living');
    expect(types).toContain('kitchen');
    expect(types).toContain('bathroom');
  });

  it('defaults the entry to the south edge', () => {
    expect(build('2 bedrooms').entry.edge).toBe('S');
    expect(build('2 bedrooms, entrance to the east').entry.edge).toBe('E');
  });

  it('keeps every target area within the room limits', () => {
    for (const siteArea of [40, 80, 120, 250, 400]) {
      const p = build('4 bedrooms, 2 baths, dining, study, garage', siteArea);
      for (const r of p.rooms) {
        expect(r.targetArea, `${r.id} @ ${siteArea}`).toBeGreaterThanOrEqual(r.minArea - 1e-9);
        expect(r.targetArea, `${r.id} @ ${siteArea}`).toBeLessThanOrEqual(r.maxArea + 1e-9);
      }
    }
  });
});
