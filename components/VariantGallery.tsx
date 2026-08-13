'use client';

import { useMemo } from 'react';
import type { Plan } from '@/lib/types';
import { renderPlanSvg } from '@/lib/render/svg';

interface Props {
  plans: Plan[];
  selectedSeed: number | null;
  onSelect: (plan: Plan) => void;
}

export function VariantGallery({ plans, selectedSeed, onSelect }: Props) {
  const thumbnails = useMemo(
    () =>
      plans.map((plan) => ({
        plan,
        svg: renderPlanSvg(plan, {
          margin: 0.5,
          showDimensions: false,
          showAreas: false,
          pixelsPerMetre: 14,
        }),
      })),
    [plans],
  );

  if (plans.length === 0) return null;

  return (
    <section className="panel">
      <header>
        <h2>Variants</h2>
        <span className="panel-note">{plans.length} distinct layouts</span>
      </header>

      <div className="gallery">
        {thumbnails.map(({ plan, svg }) => (
          <button
            key={plan.seed}
            type="button"
            className="variant"
            aria-pressed={plan.seed === selectedSeed}
            onClick={() => onSelect(plan)}
          >
            <div dangerouslySetInnerHTML={{ __html: svg }} />
            <footer>
              <span>score {plan.score.overall}</span>
              <span>
                {plan.report.failCount > 0
                  ? `${plan.report.failCount} unmet`
                  : plan.report.warnCount > 0
                    ? `${plan.report.warnCount} warn`
                    : 'all met'}
              </span>
            </footer>
          </button>
        ))}
      </div>
    </section>
  );
}
