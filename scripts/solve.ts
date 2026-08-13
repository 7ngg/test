#!/usr/bin/env tsx
/**
 * Headless solver harness.
 *
 * This is the fastest iteration loop in the project: no browser, no API key, no
 * network. Run a brief, get an SVG on disk, look at it, adjust cost weights,
 * run again. Cost-weight tuning happens here, not in the app.
 *
 *   npm run solve -- --brief "3 bed 2 bath 120m2 open kitchen" --w 12 --h 10
 *   npm run solve -- --brief "4br ensuite study" --shape l --seeds 12 --sheet
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { parseBriefFallback } from '../lib/parse/fallbackParser';
import { buildProgram } from '../lib/parse/buildProgram';
import { boundaryArea, boundaryFromRect, normalizeBoundary } from '../lib/geom/rectilinear';
import { generatePlans } from '../lib/solver/generate';
import { renderContactSheet, renderPlanSvg } from '../lib/render/svg';
import type { Boundary, Plan } from '../lib/types';

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

interface Args {
  brief: string;
  w: number;
  h: number;
  shape: 'rect' | 'l' | 'u' | 't';
  seed: number;
  seeds: number;
  keep: number;
  out: string;
  sheet: boolean;
  quiet: boolean;
}

function parseArgs(argv: string[]): Args {
  const map = new Map<string, string>();
  const flags = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags.add(key);
    } else {
      map.set(key, next);
      i++;
    }
  }

  const num = (key: string, fallback: number) => {
    const raw = map.get(key);
    if (raw === undefined) return fallback;
    const v = Number(raw);
    if (!Number.isFinite(v)) throw new Error(`--${key} must be a number, got "${raw}"`);
    return v;
  };

  const shape = (map.get('shape') ?? 'rect').toLowerCase();
  if (!['rect', 'l', 'u', 't'].includes(shape)) {
    throw new Error(`--shape must be one of rect|l|u|t, got "${shape}"`);
  }

  return {
    brief: map.get('brief') ?? '3 bedrooms, 2 bathrooms, 120 m2, open plan kitchen',
    w: num('w', 12),
    h: num('h', 10),
    shape: shape as Args['shape'],
    seed: num('seed', 1),
    seeds: num('seeds', 1),
    keep: num('keep', 6),
    out: map.get('out') ?? 'scratch/plan.svg',
    sheet: flags.has('sheet'),
    quiet: flags.has('quiet'),
  };
}

// ---------------------------------------------------------------------------
// Site shapes
// ---------------------------------------------------------------------------

function makeBoundary(shape: Args['shape'], w: number, h: number): Boundary {
  switch (shape) {
    case 'rect':
      return boundaryFromRect({ x: 0, y: 0, w, h });

    case 'l': {
      // Bite out of the top-right quadrant.
      const cx = w * 0.6;
      const cy = h * 0.6;
      return normalizeBoundary({
        points: [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: cy },
          { x: cx, y: cy },
          { x: cx, y: h },
          { x: 0, y: h },
        ],
      });
    }

    case 'u': {
      // Notch down from the top middle.
      const x0 = w * 0.3;
      const x1 = w * 0.7;
      const cy = h * 0.45;
      return normalizeBoundary({
        points: [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: h },
          { x: x1, y: h },
          { x: x1, y: cy },
          { x: x0, y: cy },
          { x: x0, y: h },
          { x: 0, y: h },
        ],
      });
    }

    case 't': {
      const x0 = w * 0.3;
      const x1 = w * 0.7;
      const cy = h * 0.45;
      return normalizeBoundary({
        points: [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: cy },
          { x: x1, y: cy },
          { x: x1, y: h },
          { x: x0, y: h },
          { x: x0, y: cy },
          { x: 0, y: cy },
        ],
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function summarise(plan: Plan): string {
  const lines: string[] = [];
  const s = plan.score;

  lines.push(
    `  seed ${String(plan.seed).padStart(3)}  ` +
      `score ${String(s.overall).padStart(3)}  ` +
      `(area ${s.area} · adj ${s.adjacency} · circ ${s.circulation} · ` +
      `geom ${s.geometry} · light ${s.daylight})  ` +
      `cost ${plan.cost.toFixed(3)}  ` +
      `${plan.report.failCount} fail / ${plan.report.warnCount} warn`,
  );

  return lines.join('\n');
}

function reportDetail(plan: Plan): string {
  const lines: string[] = [];
  const icon = { pass: '  ok ', warn: '  ~~ ', fail: '  XX ' } as const;

  for (const f of plan.report.findings) {
    if (f.status === 'pass') continue; // only the interesting ones
    lines.push(`${icon[f.status]}${f.requirement} — ${f.detail}`);
  }

  if (lines.length === 0) lines.push('  every stated requirement satisfied');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  const args = parseArgs(process.argv.slice(2));

  const boundary = makeBoundary(args.shape, args.w, args.h);
  const siteArea = boundaryArea(boundary);

  const extraction = parseBriefFallback(args.brief);
  const program = buildProgram(extraction, { siteArea });

  const seeds =
    args.seeds > 1
      ? Array.from({ length: args.seeds }, (_, i) => args.seed + i)
      : [args.seed];

  const started = process.hrtime.bigint();
  const plans = generatePlans(program, boundary, { seeds, keep: args.keep });
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;

  if (plans.length === 0) {
    console.error('No plans produced — check the brief and site dimensions.');
    process.exitCode = 1;
    return;
  }

  if (!args.quiet) {
    console.log(`\nbrief   "${args.brief}"`);
    console.log(
      `site    ${args.shape} ${args.w}x${args.h} m  ·  ${siteArea.toFixed(1)} m² interior`,
    );
    console.log(
      `program ${program.rooms.length} rooms: ` +
        program.rooms.map((r) => `${r.name} ${r.targetArea.toFixed(1)}`).join(', '),
    );
    console.log(
      `search  ${seeds.length} seed(s) in ${elapsedMs.toFixed(0)} ms ` +
        `(${(elapsedMs / seeds.length).toFixed(0)} ms each), ${plans.length} distinct\n`,
    );

    for (const plan of plans) console.log(summarise(plan));

    console.log(`\nbest plan (seed ${plans[0].seed}) findings:`);
    console.log(reportDetail(plans[0]));
  }

  const outPath = resolve(process.cwd(), args.out);
  mkdirSync(dirname(outPath), { recursive: true });

  if (args.sheet && plans.length > 1) {
    writeFileSync(outPath, renderContactSheet(plans), 'utf8');
  } else {
    writeFileSync(
      outPath,
      renderPlanSvg(plans[0], {
        title: `${args.brief} — seed ${plans[0].seed}, score ${plans[0].score.overall}`,
      }),
      'utf8',
    );
  }

  if (!args.quiet) console.log(`\nwrote ${outPath}\n`);
}

main();
