/**
 * Plan → SVG string.
 *
 * Pure TypeScript with no DOM, so the CLI harness can write a file and the app
 * can serve the same drawing. Model coordinates are metres with Y pointing up;
 * SVG has Y pointing down, so Y is flipped per-shape rather than with a group
 * transform — a mirrored group would mirror the text too.
 */

import type { Axis, Door, Plan, Point, Rect } from '../types';
import { boundaryBBox } from '../geom/rectilinear';
import {
  BACKGROUND,
  LABEL_COLOR,
  ROOM_STROKE,
  SUBLABEL_COLOR,
  WALL_STROKE,
  fillFor,
} from './palette';

export interface SvgOptions {
  /** Pixels per metre for the rendered width/height attributes. */
  pixelsPerMetre?: number;
  /** Blank border around the plan, in metres. */
  margin?: number;
  showDimensions?: boolean;
  showAreas?: boolean;
  title?: string;
}

const fmt = (v: number) => (Math.round(v * 1000) / 1000).toString();

function escapeText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The rectangle an opening carves out of a wall body, in model coordinates. */
function openingRect(
  centre: Point,
  axis: Axis,
  width: number,
  thickness: number,
): Rect {
  return axis === 'v'
    ? {
        x: centre.x - thickness / 2,
        y: centre.y - width / 2,
        w: thickness,
        h: width,
      }
    : {
        x: centre.x - width / 2,
        y: centre.y - thickness / 2,
        w: width,
        h: thickness,
      };
}

/**
 * The conventional door symbol: a leaf swung 90° open, plus the arc it sweeps.
 *
 * The arc is emitted as a short polyline computed in model space rather than an
 * SVG `A` command — the Y-flip inverts arc sweep flags, and getting that wrong
 * silently draws the arc on the wrong side.
 */
function swingPath(
  door: Door,
  intoRect: Rect | undefined,
  site: Rect,
  sx: (x: number) => number,
  sy: (y: number) => number,
): string | null {
  const radius = door.width;
  if (radius <= 0) return null;

  // Which way the leaf opens: toward the room it serves. For the front door
  // there is no exterior rectangle, so fall back to opening inward.
  let sign: number;
  if (intoRect) {
    const roomCentre =
      door.axis === 'v' ? intoRect.x + intoRect.w / 2 : intoRect.y + intoRect.h / 2;
    const doorCoord = door.axis === 'v' ? door.center.x : door.center.y;
    sign = roomCentre >= doorCoord ? 1 : -1;
  } else {
    const siteCentre = door.axis === 'v' ? site.x + site.w / 2 : site.y + site.h / 2;
    const doorCoord = door.axis === 'v' ? door.center.x : door.center.y;
    sign = siteCentre >= doorCoord ? 1 : -1;
  }

  // Hinge at one end of the opening, closed leaf reaching the other end.
  const along = door.width / 2;
  const hinge: Point =
    door.axis === 'v'
      ? { x: door.center.x, y: door.center.y - along }
      : { x: door.center.x - along, y: door.center.y };
  const closed: Point =
    door.axis === 'v'
      ? { x: door.center.x, y: door.center.y + along }
      : { x: door.center.x + along, y: door.center.y };
  const open: Point =
    door.axis === 'v'
      ? { x: hinge.x + sign * radius, y: hinge.y }
      : { x: hinge.x, y: hinge.y + sign * radius };

  const a0 = Math.atan2(open.y - hinge.y, open.x - hinge.x);
  let a1 = Math.atan2(closed.y - hinge.y, closed.x - hinge.x);
  // Always sweep the short way, so the arc hugs the doorway.
  while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
  while (a0 - a1 > Math.PI) a1 += 2 * Math.PI;

  const steps = 10;
  const points: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    points.push(`L${fmt(sx(hinge.x + radius * Math.cos(a)))},${fmt(sy(hinge.y + radius * Math.sin(a)))}`);
  }

  return (
    `M${fmt(sx(hinge.x))},${fmt(sy(hinge.y))} ` +
    `L${fmt(sx(open.x))},${fmt(sy(open.y))} ` +
    `M${fmt(sx(hinge.x + radius * Math.cos(a0)))},${fmt(sy(hinge.y + radius * Math.sin(a0)))} ` +
    points.join(' ')
  );
}

export function renderPlanSvg(plan: Plan, options: SvgOptions = {}): string {
  const {
    pixelsPerMetre = 42,
    margin = 1.2,
    showDimensions = true,
    showAreas = true,
    title,
  } = options;

  const site = boundaryBBox(plan.boundary);
  const width = site.w + margin * 2;
  const height = site.h + margin * 2 + (title ? 1.2 : 0);
  const titleOffset = title ? 1.2 : 0;

  // Model (Y up) → SVG (Y down).
  const sx = (x: number) => x - site.x + margin;
  const sy = (y: number) => site.h - (y - site.y) + margin + titleOffset;

  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(width)} ${fmt(height)}" ` +
      `width="${Math.round(width * pixelsPerMetre)}" ` +
      `height="${Math.round(height * pixelsPerMetre)}" ` +
      `font-family="Inter, Segoe UI, system-ui, sans-serif">`,
  );
  parts.push(`<rect width="100%" height="100%" fill="${BACKGROUND}"/>`);

  if (title) {
    parts.push(
      `<text x="${fmt(margin)}" y="${fmt(margin * 0.7)}" font-size="0.5" ` +
        `fill="${LABEL_COLOR}" font-weight="600">${escapeText(title)}</text>`,
    );
  }

  // --- rooms ---------------------------------------------------------------
  parts.push('<g id="rooms">');
  for (const room of plan.rooms) {
    const r: Rect = room.rect;
    parts.push(
      `<rect x="${fmt(sx(r.x))}" y="${fmt(sy(r.y + r.h))}" ` +
        `width="${fmt(r.w)}" height="${fmt(r.h)}" ` +
        `fill="${fillFor(room.spec.type)}" stroke="${ROOM_STROKE}" stroke-width="0.03"/>`,
    );
  }
  parts.push('</g>');

  // --- walls ---------------------------------------------------------------
  if (plan.walls.length > 0) {
    parts.push('<g id="walls">');
    for (const wall of plan.walls) {
      const d = wall.polygon
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(sx(p.x))},${fmt(sy(p.y))}`)
        .join(' ');
      parts.push(`<path d="${d} Z" fill="${WALL_STROKE}"/>`);
    }
    parts.push('</g>');

    // Openings are cut out of the drawn wall bodies rather than the walls being
    // built around them — far simpler than splitting every wall run, and the
    // result is identical once rendered.
    parts.push('<g id="openings">');

    for (const door of plan.doors) {
      const t = (door.isEntry ? 0.3 : 0.1) + 0.04;
      const r = openingRect(door.center, door.axis, door.width, t);
      parts.push(
        `<rect x="${fmt(sx(r.x))}" y="${fmt(sy(r.y + r.h))}" ` +
          `width="${fmt(r.w)}" height="${fmt(r.h)}" fill="${BACKGROUND}"/>`,
      );
    }

    for (const win of plan.windows) {
      const r = openingRect(win.center, win.axis, win.width, 0.34);
      parts.push(
        `<rect x="${fmt(sx(r.x))}" y="${fmt(sy(r.y + r.h))}" ` +
          `width="${fmt(r.w)}" height="${fmt(r.h)}" fill="${BACKGROUND}"/>`,
      );
      // Glass line down the middle of the opening.
      const a =
        win.axis === 'v'
          ? { x1: win.center.x, y1: win.center.y - win.width / 2, x2: win.center.x, y2: win.center.y + win.width / 2 }
          : { x1: win.center.x - win.width / 2, y1: win.center.y, x2: win.center.x + win.width / 2, y2: win.center.y };
      parts.push(
        `<line x1="${fmt(sx(a.x1))}" y1="${fmt(sy(a.y1))}" ` +
          `x2="${fmt(sx(a.x2))}" y2="${fmt(sy(a.y2))}" ` +
          `stroke="${WALL_STROKE}" stroke-width="0.045"/>`,
      );
    }

    parts.push('</g>');

    // --- door swings -------------------------------------------------------
    const roomRect = new Map(plan.rooms.map((r) => [r.spec.id, r.rect] as const));
    parts.push(
      `<g id="swings" fill="none" stroke="${ROOM_STROKE}" stroke-width="0.035">`,
    );
    for (const door of plan.doors) {
      const path = swingPath(door, roomRect.get(door.swingInto), site, sx, sy);
      if (path) parts.push(`<path d="${path}"/>`);
    }
    parts.push('</g>');
  }

  // --- labels --------------------------------------------------------------
  parts.push('<g id="labels" text-anchor="middle">');
  for (const room of plan.rooms) {
    const r = room.rect;
    const cx = sx(r.x + r.w / 2);
    const cy = sy(r.y + r.h / 2);

    // Skip the label when the room is too small to hold it legibly.
    if (r.w < 1.2 || r.h < 0.8) continue;

    const nameSize = Math.min(0.38, r.w / 6, r.h / 2.4);
    parts.push(
      `<text x="${fmt(cx)}" y="${fmt(cy)}" font-size="${fmt(nameSize)}" ` +
        `fill="${LABEL_COLOR}" font-weight="600">${escapeText(room.spec.name)}</text>`,
    );

    if (showAreas && r.h > 1.4) {
      parts.push(
        `<text x="${fmt(cx)}" y="${fmt(cy + nameSize * 1.25)}" ` +
          `font-size="${fmt(nameSize * 0.82)}" fill="${SUBLABEL_COLOR}">` +
          `${room.usableArea.toFixed(1)} m²</text>`,
      );
    }
  }
  parts.push('</g>');

  // --- envelope ------------------------------------------------------------
  // Only when there are no walls to draw it for us — otherwise the outline
  // would run straight across the front door.
  if (plan.walls.length === 0) {
    const outline = plan.boundary.points
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(sx(p.x))},${fmt(sy(p.y))}`)
      .join(' ');
    parts.push(
      `<path d="${outline} Z" fill="none" stroke="${WALL_STROKE}" stroke-width="0.08"/>`,
    );
  }

  // --- dimensions ----------------------------------------------------------
  if (showDimensions) {
    const y = sy(site.y) + 0.55;
    parts.push(
      `<text x="${fmt(sx(site.x + site.w / 2))}" y="${fmt(y)}" font-size="0.32" ` +
        `text-anchor="middle" fill="${SUBLABEL_COLOR}">${site.w.toFixed(1)} m</text>`,
    );
    const x = sx(site.x) - 0.35;
    parts.push(
      `<text x="${fmt(x)}" y="${fmt(sy(site.y + site.h / 2))}" font-size="0.32" ` +
        `text-anchor="middle" fill="${SUBLABEL_COLOR}" ` +
        `transform="rotate(-90 ${fmt(x)} ${fmt(sy(site.y + site.h / 2))})">` +
        `${site.h.toFixed(1)} m</text>`,
    );
  }

  parts.push('</svg>');
  return parts.join('\n');
}

/** Several plans side by side, for eyeballing a whole batch at once. */
export function renderContactSheet(plans: Plan[], columns = 3): string {
  if (plans.length === 0) return '<svg xmlns="http://www.w3.org/2000/svg"/>';

  const site = boundaryBBox(plans[0].boundary);
  const cellW = site.w + 2.4;
  const cellH = site.h + 3.4;
  const rows = Math.ceil(plans.length / columns);
  const width = cellW * Math.min(columns, plans.length);
  const height = cellH * rows;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(width)} ${fmt(height)}" ` +
      `width="${Math.round(width * 30)}" height="${Math.round(height * 30)}" ` +
      `font-family="Inter, Segoe UI, system-ui, sans-serif">`,
    `<rect width="100%" height="100%" fill="${BACKGROUND}"/>`,
  ];

  plans.forEach((plan, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const inner = renderPlanSvg(plan, {
      margin: 1.0,
      showDimensions: false,
      title: `seed ${plan.seed} · score ${plan.score.overall} · ${plan.report.failCount} fail`,
    })
      .replace(/^<svg[^>]*>/, '')
      .replace(/<\/svg>$/, '');
    parts.push(`<g transform="translate(${fmt(col * cellW)} ${fmt(row * cellH)})">${inner}</g>`);
  });

  parts.push('</svg>');
  return parts.join('\n');
}
