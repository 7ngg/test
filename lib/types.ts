/**
 * Core data model.
 *
 * Units are METRES throughout, areas in m². The drawing grid is 0.1 m.
 * Nothing in this file may import React or touch the DOM — `lib/` runs in the
 * browser worker, in Node tests, and in the CLI harness from one codebase.
 */

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

/** Axis-aligned rectangle. `x`/`y` is the minimum corner. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** `h` = horizontal (runs along X), `v` = vertical (runs along Y). */
export type Axis = 'h' | 'v';

/**
 * A closed rectilinear polygon. Vertices are in order; the last vertex
 * connects back to the first. Every edge is axis-aligned.
 */
export interface Boundary {
  points: Point[];
}

export type Orientation = 'N' | 'S' | 'E' | 'W';

// ---------------------------------------------------------------------------
// Program (the "what the user asked for" side)
// ---------------------------------------------------------------------------

export type RoomType =
  | 'living'
  | 'kitchen'
  | 'dining'
  | 'bedroom'
  | 'master_bedroom'
  | 'bathroom'
  | 'ensuite'
  | 'wc'
  | 'hall'
  | 'corridor'
  | 'entry'
  | 'storage'
  | 'office'
  | 'laundry'
  | 'garage';

export interface RoomSpec {
  id: string;
  name: string;
  type: RoomType;
  /** Desired area in m². The solver trades this off against everything else. */
  targetArea: number;
  minArea: number;
  maxArea: number;
  /** Minimum short dimension in m — a usability floor, not a preference. */
  minWidth: number;
  /** Max long/short ratio. `Infinity` for corridors, which are meant to be thin. */
  maxAspect: number;
  /** Needs at least one edge on the building envelope, for a window. */
  needsExteriorWall: boolean;
  preferredOrientation?: Orientation;
  /** Plumbing — used to reward grouping wet rooms together. */
  isWet: boolean;
  /** Must not be a pass-through on the route to another room. */
  isPrivate: boolean;
}

export type AdjacencyKind =
  /** No wall between them (open-plan). */
  | 'open'
  /** Connected by a door. */
  | 'door'
  /** Should be close, but a direct connection is not required. */
  | 'near';

export interface Adjacency {
  a: string;
  b: string;
  kind: AdjacencyKind;
  /** Relative importance, 0..1. */
  weight: number;
}

export interface Separation {
  a: string;
  b: string;
  weight: number;
}

export interface EntrySpec {
  edge: Orientation;
  /** Position along that edge, 0..1. Omitted means the solver picks. */
  position?: number;
}

export interface ProgramSpec {
  rooms: RoomSpec[];
  adjacency: Adjacency[];
  separation: Separation[];
  entry: EntrySpec;
  /** Total interior area in m². */
  totalArea: number;
  /** Fraction of total area reserved for halls/corridors, e.g. 0.12. */
  circulationRatio: number;
  /** Anything stated in the brief that did not map onto a field. */
  notes?: string;
}

// ---------------------------------------------------------------------------
// Plan (the "what the solver produced" side)
// ---------------------------------------------------------------------------

export interface PlacedRoom {
  spec: RoomSpec;
  /** Centreline rectangle — walls are drawn straddling its edges. */
  rect: Rect;
  /** Floor area net of wall thickness. This is what gets compared to targets. */
  usableArea: number;
}

export interface Wall {
  seg: Segment;
  thickness: number;
  exterior: boolean;
  /** Thickened outline, for rendering. */
  polygon: Point[];
}

export type DoorSide = string | 'exterior';

export interface Door {
  center: Point;
  /** Orientation of the wall the door sits in. */
  axis: Axis;
  width: number;
  between: [DoorSide, DoorSide];
  isEntry: boolean;
  /** Which room the leaf swings into. */
  swingInto: DoorSide;
}

export interface WindowOpening {
  center: Point;
  axis: Axis;
  width: number;
  room: string;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export type ConstraintStatus = 'pass' | 'warn' | 'fail';

export interface ConstraintFinding {
  id: string;
  /** Human-readable requirement, e.g. "Master bedroom ≥ 14 m²". */
  requirement: string;
  status: ConstraintStatus;
  /** Plain-language explanation including the actual delta. */
  detail: string;
}

export interface PlanScore {
  /** 0..100 overall, weighted from the criteria below. */
  overall: number;
  area: number;
  adjacency: number;
  circulation: number;
  daylight: number;
  geometry: number;
}

export interface ConstraintReport {
  findings: ConstraintFinding[];
  passCount: number;
  warnCount: number;
  failCount: number;
}

export interface Plan {
  seed: number;
  boundary: Boundary;
  rooms: PlacedRoom[];
  walls: Wall[];
  doors: Door[];
  windows: WindowOpening[];
  /** Raw solver cost — lower is better. Not user-facing. */
  cost: number;
  score: PlanScore;
  report: ConstraintReport;
}

// ---------------------------------------------------------------------------
// Shared constants
// ---------------------------------------------------------------------------

export const GRID = 0.1;
export const EXTERIOR_WALL_THICKNESS = 0.3;
export const INTERIOR_WALL_THICKNESS = 0.1;
export const DOOR_WIDTH = 0.85;
/** Shortest shared wall that can still take a door. */
export const MIN_DOOR_WALL = 0.9;
/** Keep door and window openings this far from a corner. */
export const OPENING_CORNER_MARGIN = 0.15;
export const MAX_WINDOW_WIDTH = 2.4;
/** Glazing area as a fraction of floor area, for rooms that need daylight. */
export const WINDOW_AREA_RATIO = 0.1;
