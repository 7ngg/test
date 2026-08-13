'use client';

/**
 * Site outline editor.
 *
 * Two ways in, because they suit different users: preset shapes with numeric
 * dimensions for "I know it's 12 by 10", and freehand tracing for "it looks
 * like this". Traced edges are forced orthogonal and snapped to the grid, so
 * whatever comes out is always a valid rectilinear polygon — the solver never
 * has to defend against a diagonal.
 */

import { useMemo, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { Boundary, Point } from '@/lib/types';
import { boundaryArea, boundaryFromRect, isRectilinear, normalizeBoundary } from '@/lib/geom/rectilinear';

export type PresetShape = 'rect' | 'l' | 'u' | 't';

const WORLD_W = 26;
const WORLD_H = 20;
const PX_PER_M = 22;
const SNAP = 0.5;

interface Props {
  boundary: Boundary;
  onChange: (boundary: Boundary) => void;
}

export function makePreset(shape: PresetShape, w: number, h: number): Boundary {
  switch (shape) {
    case 'rect':
      return boundaryFromRect({ x: 0, y: 0, w, h });
    case 'l':
      return normalizeBoundary({
        points: [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: h * 0.6 },
          { x: w * 0.6, y: h * 0.6 },
          { x: w * 0.6, y: h },
          { x: 0, y: h },
        ],
      });
    case 'u':
      return normalizeBoundary({
        points: [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: h },
          { x: w * 0.7, y: h },
          { x: w * 0.7, y: h * 0.45 },
          { x: w * 0.3, y: h * 0.45 },
          { x: w * 0.3, y: h },
          { x: 0, y: h },
        ],
      });
    case 't':
      return normalizeBoundary({
        points: [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: h * 0.45 },
          { x: w * 0.7, y: h * 0.45 },
          { x: w * 0.7, y: h },
          { x: w * 0.3, y: h },
          { x: w * 0.3, y: h * 0.45 },
          { x: 0, y: h * 0.45 },
        ],
      });
  }
}

const snap = (v: number) => Math.round(v / SNAP) * SNAP;

export function BoundaryEditor({ boundary, onChange }: Props) {
  const [mode, setMode] = useState<'preset' | 'draw'>('preset');
  const [shape, setShape] = useState<PresetShape>('rect');
  const [width, setWidth] = useState(12);
  const [depth, setDepth] = useState(10);

  const [draft, setDraft] = useState<Point[]>([]);
  const [cursor, setCursor] = useState<Point | null>(null);

  const area = useMemo(() => boundaryArea(boundary), [boundary]);

  const applyPreset = (next: Partial<{ shape: PresetShape; w: number; h: number }>) => {
    const s = next.shape ?? shape;
    const w = next.w ?? width;
    const h = next.h ?? depth;
    if (next.shape) setShape(s);
    if (next.w !== undefined) setWidth(w);
    if (next.h !== undefined) setDepth(h);
    if (w > 1 && h > 1) onChange(makePreset(s, w, h));
  };

  // --- drawing -------------------------------------------------------------

  const toWorld = (event: ReactMouseEvent<SVGSVGElement>): Point => {
    const svg = event.currentTarget;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * WORLD_W;
    const y = WORLD_H - ((event.clientY - rect.top) / rect.height) * WORLD_H;
    return { x: snap(x), y: snap(y) };
  };

  /** Force the new edge onto an axis — whichever the pointer moved further along. */
  const orthogonalise = (from: Point, to: Point): Point =>
    Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
      ? { x: to.x, y: from.y }
      : { x: from.x, y: to.y };

  const previewPoint = (raw: Point): Point =>
    draft.length === 0 ? raw : orthogonalise(draft[draft.length - 1], raw);

  const handleMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (mode !== 'draw') return;
    setCursor(previewPoint(toWorld(event)));
  };

  const closeShape = (points: Point[]) => {
    if (points.length < 4) return;
    const candidate = normalizeBoundary({ points });
    if (candidate.points.length < 4 || !isRectilinear(candidate)) return;
    if (boundaryArea(candidate) < 4) return;
    onChange(candidate);
    setDraft([]);
    setCursor(null);
    setMode('preset');
  };

  const handleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (mode !== 'draw') return;
    const point = previewPoint(toWorld(event));

    // Clicking the first vertex closes the outline.
    if (draft.length >= 3) {
      const first = draft[0];
      if (Math.hypot(point.x - first.x, point.y - first.y) < 0.8) {
        // Close the loop orthogonally: the last edge has to line up with the first point.
        const last = draft[draft.length - 1];
        const closing: Point[] =
          Math.abs(last.x - first.x) < 1e-6 || Math.abs(last.y - first.y) < 1e-6
            ? draft
            : [...draft, orthogonalise(last, first)];
        closeShape(closing);
        return;
      }
    }

    setDraft((d) => [...d, point]);
  };

  const preview: Point[] =
    cursor && draft.length > 0 ? [...draft, cursor] : draft;

  // --- rendering -----------------------------------------------------------

  const sx = (x: number) => x * PX_PER_M;
  const sy = (y: number) => (WORLD_H - y) * PX_PER_M;

  const gridLines = [];
  for (let x = 0; x <= WORLD_W; x++) {
    gridLines.push(
      <line
        key={`gx${x}`}
        x1={sx(x)}
        y1={0}
        x2={sx(x)}
        y2={sy(0)}
        stroke={x % 5 === 0 ? '#dcd8cf' : '#eeebe4'}
        strokeWidth={x % 5 === 0 ? 1 : 0.6}
      />,
    );
  }
  for (let y = 0; y <= WORLD_H; y++) {
    gridLines.push(
      <line
        key={`gy${y}`}
        x1={0}
        y1={sy(y)}
        x2={sx(WORLD_W)}
        y2={sy(y)}
        stroke={y % 5 === 0 ? '#dcd8cf' : '#eeebe4'}
        strokeWidth={y % 5 === 0 ? 1 : 0.6}
      />,
    );
  }

  const outline = (points: Point[], close: boolean) =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x)},${sy(p.y)}`).join(' ') +
    (close ? ' Z' : '');

  return (
    <section className="panel">
      <header>
        <h2>Site</h2>
        <span className="panel-note">{area.toFixed(1)} m²</span>
      </header>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="segmented" role="group" aria-label="Site input mode">
          <button
            type="button"
            aria-pressed={mode === 'preset'}
            onClick={() => {
              setMode('preset');
              setDraft([]);
              setCursor(null);
            }}
          >
            Shape &amp; size
          </button>
          <button type="button" aria-pressed={mode === 'draw'} onClick={() => setMode('draw')}>
            Trace outline
          </button>
        </div>

        {mode === 'preset' ? (
          <div className="field-row">
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="shape">Shape</label>
              <select
                id="shape"
                value={shape}
                onChange={(e) => applyPreset({ shape: e.target.value as PresetShape })}
              >
                <option value="rect">Rectangle</option>
                <option value="l">L-shape</option>
                <option value="u">U-shape</option>
                <option value="t">T-shape</option>
              </select>
            </div>
            <div className="field narrow">
              <label htmlFor="w">Width m</label>
              <input
                id="w"
                type="number"
                min={3}
                max={WORLD_W}
                step={0.5}
                value={width}
                onChange={(e) => applyPreset({ w: Number(e.target.value) })}
              />
            </div>
            <div className="field narrow">
              <label htmlFor="d">Depth m</label>
              <input
                id="d"
                type="number"
                min={3}
                max={WORLD_H}
                step={0.5}
                value={depth}
                onChange={(e) => applyPreset({ h: Number(e.target.value) })}
              />
            </div>
          </div>
        ) : (
          <p className="panel-note" style={{ margin: 0 }}>
            Click to place corners — edges snap square to a ½ m grid. Click the first
            corner again to close the outline.
          </p>
        )}

        <div className="canvas-wrap">
          <svg
            viewBox={`0 0 ${WORLD_W * PX_PER_M} ${WORLD_H * PX_PER_M}`}
            onClick={handleClick}
            onMouseMove={handleMove}
            onMouseLeave={() => setCursor(null)}
            style={{ cursor: mode === 'draw' ? 'crosshair' : 'default' }}
          >
            <rect width="100%" height="100%" fill="#fdfcfa" />
            <g>{gridLines}</g>

            {mode === 'preset' && (
              <path
                d={outline(boundary.points, true)}
                fill="rgba(122, 92, 62, 0.10)"
                stroke="#7a5c3e"
                strokeWidth={2}
              />
            )}

            {mode === 'draw' && (
              <>
                {boundary.points.length > 0 && (
                  <path
                    d={outline(boundary.points, true)}
                    fill="none"
                    stroke="#cbc7bd"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                  />
                )}
                {preview.length > 1 && (
                  <path
                    d={outline(preview, false)}
                    fill="rgba(122, 92, 62, 0.08)"
                    stroke="#7a5c3e"
                    strokeWidth={2}
                  />
                )}
                {draft.map((p, i) => (
                  <circle
                    key={i}
                    cx={sx(p.x)}
                    cy={sy(p.y)}
                    r={i === 0 && draft.length >= 3 ? 6 : 4}
                    fill={i === 0 && draft.length >= 3 ? '#7a5c3e' : '#fff'}
                    stroke="#7a5c3e"
                    strokeWidth={2}
                  />
                ))}
              </>
            )}
          </svg>
        </div>

        {mode === 'draw' && (
          <div className="button-row">
            <button
              type="button"
              className="button small"
              disabled={draft.length === 0}
              onClick={() => setDraft((d) => d.slice(0, -1))}
            >
              Undo corner
            </button>
            <button
              type="button"
              className="button small"
              disabled={draft.length === 0}
              onClick={() => setDraft([])}
            >
              Clear
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
