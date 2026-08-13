'use client';

/**
 * Renders a plan using the same SVG generator the CLI harness writes to disk,
 * so what you see in the browser is byte-for-byte what you would get from
 * `npm run solve`. The markup is generated from our own data and all text is
 * escaped in `renderPlanSvg`.
 */

import { useMemo } from 'react';
import type { Plan } from '@/lib/types';
import { renderPlanSvg } from '@/lib/render/svg';

interface Props {
  plan: Plan | null;
}

export function PlanView({ plan }: Props) {
  const svg = useMemo(
    () => (plan ? renderPlanSvg(plan, { margin: 1.0, showDimensions: true }) : ''),
    [plan],
  );

  if (!plan) {
    return (
      <section className="panel">
        <header>
          <h2>Plan</h2>
        </header>
        <p className="empty">
          Describe the home, set the site, then generate to see plans here.
        </p>
      </section>
    );
  }

  const s = plan.score;

  return (
    <section className="panel">
      <header>
        <h2>Plan</h2>
        <span className="panel-note">
          seed {plan.seed} · score {s.overall}
        </span>
      </header>

      <div className="plan-stage" dangerouslySetInnerHTML={{ __html: svg }} />

      <div className="score-strip">
        <span>
          Area <b>{s.area}</b>
        </span>
        <span>
          Adjacency <b>{s.adjacency}</b>
        </span>
        <span>
          Circulation <b>{s.circulation}</b>
        </span>
        <span>
          Geometry <b>{s.geometry}</b>
        </span>
        <span>
          Daylight <b>{s.daylight}</b>
        </span>
        <span style={{ marginLeft: 'auto' }}>
          {plan.rooms.length} rooms · {plan.doors.length} doors · {plan.windows.length}{' '}
          windows
        </span>
      </div>
    </section>
  );
}
