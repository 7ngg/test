'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { BoundaryEditor, makePreset } from '@/components/BoundaryEditor';
import { BriefInput } from '@/components/BriefInput';
import { ConstraintReport } from '@/components/ConstraintReport';
import { PlanView } from '@/components/PlanView';
import { ProgramTable } from '@/components/ProgramTable';
import { VariantGallery } from '@/components/VariantGallery';
import { useSolver } from '@/components/useSolver';

import { boundaryArea } from '@/lib/geom/rectilinear';
import { buildProgram } from '@/lib/parse/buildProgram';
import { parseBriefFallback } from '@/lib/parse/fallbackParser';
import type { BriefExtraction } from '@/lib/parse/schema';
import type { Boundary, Plan, ProgramSpec } from '@/lib/types';

const DEFAULT_BRIEF =
  '3 bedrooms, 2 bathrooms, open plan kitchen and living, master ensuite, entrance from the south';

export default function Page() {
  const [brief, setBrief] = useState(DEFAULT_BRIEF);
  const [boundary, setBoundary] = useState<Boundary>(() => makePreset('rect', 12, 10));

  const [extraction, setExtraction] = useState<BriefExtraction>(() =>
    parseBriefFallback(DEFAULT_BRIEF),
  );
  const [usedModel, setUsedModel] = useState<boolean | null>(null);
  const [parsing, setParsing] = useState(false);

  /** Set once the user edits the schedule by hand, so re-fitting cannot stomp it. */
  const [edited, setEdited] = useState<ProgramSpec | null>(null);

  const [selectedSeed, setSelectedSeed] = useState<number | null>(null);
  const { plans, solving, progress, elapsedMs, error, solve } = useSolver();

  const siteArea = useMemo(() => boundaryArea(boundary), [boundary]);

  // Derived from the brief and the site — until the user overrides it.
  const derived = useMemo(
    () => buildProgram(extraction, { siteArea }),
    [extraction, siteArea],
  );
  const program = edited ?? derived;

  // --- brief parsing -------------------------------------------------------

  const parseSeq = useRef(0);

  useEffect(() => {
    const text = brief.trim();
    if (text.length === 0) return;

    const seq = ++parseSeq.current;
    const timer = setTimeout(async () => {
      setParsing(true);
      try {
        const response = await fetch('/api/parse-brief', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ brief: text }),
        });
        if (!response.ok) throw new Error(`parse failed (${response.status})`);
        const data = (await response.json()) as {
          extraction: BriefExtraction;
          usedModel: boolean;
        };
        if (seq !== parseSeq.current) return; // a newer keystroke won
        setExtraction(data.extraction);
        setUsedModel(data.usedModel);
        setEdited(null);
      } catch {
        // The endpoint already falls back internally; this catches the network
        // itself being unavailable, where the local parser is the whole answer.
        if (seq !== parseSeq.current) return;
        setExtraction(parseBriefFallback(text));
        setUsedModel(false);
        setEdited(null);
      } finally {
        if (seq === parseSeq.current) setParsing(false);
      }
    }, 700);

    return () => clearTimeout(timer);
  }, [brief]);

  // --- generation ----------------------------------------------------------

  const handleGenerate = useCallback(() => {
    if (program.rooms.length === 0) return;
    setSelectedSeed(null);
    solve(program, boundary, 12, 6);
  }, [program, boundary, solve]);

  useEffect(() => {
    if (plans.length > 0 && selectedSeed === null) setSelectedSeed(plans[0].seed);
  }, [plans, selectedSeed]);

  const selected: Plan | null =
    plans.find((p) => p.seed === selectedSeed) ?? plans[0] ?? null;

  const tooSmall = program.rooms.reduce((a, r) => a + r.minArea, 0) > siteArea;

  return (
    <div className="app">
      <header className="masthead">
        <h1>Floor Plan Generator</h1>
        <p>Describe a home, set the site, and generate scored plans.</p>
      </header>

      <main className="workspace">
        <div className="column">
          <BriefInput
            value={brief}
            onChange={setBrief}
            parsing={parsing}
            usedModel={usedModel}
          />

          <BoundaryEditor boundary={boundary} onChange={setBoundary} />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="button primary"
              onClick={handleGenerate}
              disabled={solving || program.rooms.length === 0}
            >
              {solving ? 'Generating…' : 'Generate plans'}
            </button>

            {solving && progress && (
              <div className="progress" aria-label="Search progress">
                <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
              </div>
            )}

            {!solving && elapsedMs !== null && plans.length > 0 && (
              <p className="panel-note" style={{ margin: 0, textAlign: 'center' }}>
                {plans.length} layouts in {(elapsedMs / 1000).toFixed(1)}s
              </p>
            )}

            {error && <div className="banner error">{error}</div>}

            {tooSmall && (
              <div className="banner error">
                These rooms need more space than the site provides, even at their
                minimum sizes. Enlarge the site or remove a room.
              </div>
            )}
          </div>

          <ProgramTable program={program} onChange={setEdited} />
        </div>

        <div className="column">
          <PlanView plan={selected} />
          <VariantGallery
            plans={plans}
            selectedSeed={selected?.seed ?? null}
            onSelect={(plan) => setSelectedSeed(plan.seed)}
          />
          <ConstraintReport plan={selected} />
        </div>
      </main>
    </div>
  );
}
