/**
 * Turn a solved layout into a 0-100 score and a plain-language constraint report.
 *
 * The report is the honest half of this app. A generator that quietly returns
 * its least-bad attempt is useless to a designer; one that says "master bedroom
 * is 11.2 m², 2.8 m² under target, and the ensuite has no window" is something
 * you can act on.
 */

import type {
  ConstraintFinding,
  ConstraintReport,
  PlanScore,
  ProgramSpec,
  Boundary,
} from './types';
import { MIN_DOOR_WALL } from './types';
import { sharedEdgeLength, shortSide } from './geom/rect';
import { boundaryArea } from './geom/rectilinear';
import type { Evaluation } from './solver/cost';
import { MIN_WINDOW_WALL, OPEN_MIN_WALL, exteriorWallLength } from './solver/cost';
import type { RoomPlacement } from './solver/circulation';

/** Relative area error at which a room stops being "on target". */
const AREA_PASS = 0.1;
const AREA_WARN = 0.25;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const pct = (v: number) => Math.round(clamp01(v) * 100);
const m2 = (v: number) => `${v.toFixed(1)} m²`;
const m = (v: number) => `${v.toFixed(2)} m`;

export function scorePlan(
  placements: RoomPlacement[],
  program: ProgramSpec,
  boundary: Boundary,
  evaluation: Evaluation,
): { score: PlanScore; report: ConstraintReport } {
  const { terms, circulation, usable } = evaluation;
  const byId = new Map(placements.map((p) => [p.spec.id, p] as const));
  const nameOf = (id: string) => byId.get(id)?.spec.name ?? id;

  const score: PlanScore = {
    area: pct(1 - terms.area),
    adjacency: pct(1 - terms.adjacency),
    circulation: pct(1 - terms.circulation),
    daylight: pct(1 - terms.exterior),
    geometry: pct(1 - (2 * terms.minWidth + terms.aspect) / 3),
    overall: 0,
  };

  score.overall = Math.round(
    0.3 * score.circulation +
      0.25 * score.area +
      0.2 * score.adjacency +
      0.15 * score.geometry +
      0.1 * score.daylight,
  );

  const findings: ConstraintFinding[] = [];

  // --- site capacity -------------------------------------------------------
  const programArea = program.rooms.reduce((a, r) => a + r.targetArea, 0);
  const siteArea = boundaryArea(boundary);
  const minimumArea = program.rooms.reduce((a, r) => a + r.minArea, 0);

  if (minimumArea > siteArea + 1e-6) {
    findings.push({
      id: 'site.capacity',
      requirement: `Site large enough for the requested rooms`,
      status: 'fail',
      detail:
        `The rooms need at least ${m2(minimumArea)} at their minimum sizes, ` +
        `but the site is only ${m2(siteArea)}. Drop a room or enlarge the site.`,
    });
  } else if (programArea > siteArea * 1.02) {
    findings.push({
      id: 'site.capacity',
      requirement: 'Site large enough for the requested rooms',
      status: 'warn',
      detail:
        `Targets total ${m2(programArea)} on a ${m2(siteArea)} site, so rooms ` +
        `are squeezed below their requested sizes.`,
    });
  }

  // --- per-room area -------------------------------------------------------
  // Measured against the achievable target — targets rescaled to the floor area
  // the walls actually leave behind. Otherwise every room reads as short by the
  // same proportion, which tells the reader nothing about this layout. The
  // absolute shortfall is reported once, at site level, above.
  const totalUsable = placements.reduce((a, p) => a + (usable.get(p.spec.id) ?? 0), 0);
  const totalTargetRaw = placements.reduce((a, p) => a + p.spec.targetArea, 0);
  const areaScale = totalTargetRaw > 0 ? totalUsable / totalTargetRaw : 1;

  for (const p of placements) {
    const got = usable.get(p.spec.id) ?? 0;
    const target = p.spec.targetArea * areaScale;
    const delta = got - target;
    const rel = Math.abs(delta) / Math.max(target, 1e-6);
    const status = rel <= AREA_PASS ? 'pass' : rel <= AREA_WARN ? 'warn' : 'fail';
    const direction = delta < 0 ? 'under' : 'over';

    findings.push({
      id: `area.${p.spec.id}`,
      requirement: `${p.spec.name} ≈ ${m2(target)}`,
      status,
      detail:
        status === 'pass'
          ? `${p.spec.name} is ${m2(got)}.`
          : `${p.spec.name} is ${m2(got)}, ${m2(Math.abs(delta))} ${direction} target.`,
    });
  }

  // --- minimum dimensions --------------------------------------------------
  for (const p of placements) {
    const s = shortSide(p.rect);
    if (s < p.spec.minWidth - 1e-6) {
      findings.push({
        id: `width.${p.spec.id}`,
        requirement: `${p.spec.name} at least ${m(p.spec.minWidth)} wide`,
        status: 'fail',
        detail: `${p.spec.name} is only ${m(s)} across its short side.`,
      });
    }
  }

  // --- adjacency -----------------------------------------------------------
  for (const rel of program.adjacency) {
    const a = byId.get(rel.a);
    const b = byId.get(rel.b);
    if (!a || !b) continue;
    if (rel.kind === 'near') continue; // soft preference, not a checkable promise

    const required = rel.kind === 'open' ? OPEN_MIN_WALL : MIN_DOOR_WALL;
    const shared = sharedEdgeLength(a.rect, b.rect);
    const ok = shared >= required;
    const word = rel.kind === 'open' ? 'open to' : 'connected to';

    findings.push({
      id: `adj.${rel.a}.${rel.b}`,
      requirement: `${nameOf(rel.a)} ${word} ${nameOf(rel.b)}`,
      status: ok ? 'pass' : 'fail',
      detail: ok
        ? `They share ${m(shared)} of wall.`
        : shared > 0
          ? `They share only ${m(shared)} of wall — ${m(required)} is needed.`
          : `They do not touch.`,
    });
  }

  // --- separation ----------------------------------------------------------
  for (const rel of program.separation) {
    const a = byId.get(rel.a);
    const b = byId.get(rel.b);
    if (!a || !b) continue;

    const shared = sharedEdgeLength(a.rect, b.rect);
    if (shared > 1e-6) {
      findings.push({
        id: `sep.${rel.a}.${rel.b}`,
        requirement: `${nameOf(rel.a)} kept away from ${nameOf(rel.b)}`,
        status: shared >= MIN_DOOR_WALL ? 'fail' : 'warn',
        detail: `They share ${m(shared)} of wall.`,
      });
    }
  }

  // --- daylight ------------------------------------------------------------
  for (const p of placements) {
    if (!p.spec.needsExteriorWall) continue;
    const ext = exteriorWallLength(p.rect, boundary);
    if (ext < MIN_WINDOW_WALL) {
      findings.push({
        id: `daylight.${p.spec.id}`,
        requirement: `${p.spec.name} has an external wall for a window`,
        status: 'fail',
        detail:
          ext > 0
            ? `Only ${m(ext)} of its perimeter is external — too little for a window.`
            : `${p.spec.name} is landlocked with no external wall.`,
      });
    }
  }

  // --- circulation ---------------------------------------------------------
  for (const id of circulation.unreachable) {
    findings.push({
      id: `reach.${id}`,
      requirement: `${nameOf(id)} reachable from the entrance`,
      status: 'fail',
      detail: `There is no route from the front door to ${nameOf(id)}.`,
    });
  }

  for (const id of circulation.passThrough) {
    findings.push({
      id: `privacy.${id}`,
      requirement: `${nameOf(id)} not used as a corridor`,
      status: 'warn',
      detail: `You have to walk through ${nameOf(id)} to reach another room.`,
    });
  }

  findings.push({
    id: 'entry.edge',
    requirement: `Entrance on the ${program.entry.edge} side`,
    status: circulation.entryOnRequestedEdge ? 'pass' : 'warn',
    detail: circulation.entryOnRequestedEdge
      ? `The front door opens into ${nameOf(circulation.entryRoomId ?? '')}.`
      : `No room reaches the ${program.entry.edge} edge; the entrance was placed elsewhere.`,
  });

  const report: ConstraintReport = {
    findings,
    passCount: findings.filter((f) => f.status === 'pass').length,
    warnCount: findings.filter((f) => f.status === 'warn').length,
    failCount: findings.filter((f) => f.status === 'fail').length,
  };

  return { score, report };
}
