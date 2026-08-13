'use client';

/**
 * Every stated requirement, with what the plan actually achieved.
 *
 * Failures and warnings come first and are shown by default; passes are folded
 * away. A generator that silently returns its least-bad attempt is useless — the
 * point of this panel is that "master bedroom is 11.2 m², 2.8 m² under target"
 * is visible without measuring the drawing.
 */

import { useState } from 'react';
import type { ConstraintStatus, Plan } from '@/lib/types';

const ORDER: Record<ConstraintStatus, number> = { fail: 0, warn: 1, pass: 2 };

interface Props {
  plan: Plan | null;
}

export function ConstraintReport({ plan }: Props) {
  const [showPasses, setShowPasses] = useState(false);

  if (!plan) return null;

  const { findings, passCount, warnCount, failCount } = plan.report;
  const sorted = [...findings].sort(
    (a, b) => ORDER[a.status] - ORDER[b.status] || a.id.localeCompare(b.id),
  );
  const visible = showPasses ? sorted : sorted.filter((f) => f.status !== 'pass');

  return (
    <section className="panel">
      <header>
        <h2>Requirements</h2>
        <div className="tally">
          <span>
            <b>{passCount}</b> met
          </span>
          <span>
            <b>{warnCount}</b> close
          </span>
          <span>
            <b>{failCount}</b> unmet
          </span>
          <button
            type="button"
            className="button small"
            onClick={() => setShowPasses((v) => !v)}
          >
            {showPasses ? 'Hide met' : 'Show all'}
          </button>
        </div>
      </header>

      {visible.length === 0 ? (
        <p className="empty">Every stated requirement is satisfied.</p>
      ) : (
        <ul className="findings">
          {visible.map((finding) => (
            <li key={finding.id}>
              <span className={`dot ${finding.status}`} aria-label={finding.status} />
              <div>
                <div className="requirement">{finding.requirement}</div>
                <div className="detail">{finding.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
