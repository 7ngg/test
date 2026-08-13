'use client';

/**
 * React binding for the solver worker.
 *
 * Requests are tagged with an incrementing id and stale replies are dropped, so
 * clicking Generate while a previous batch is still running never lets the old
 * results land on top of the new ones.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Boundary, Plan, ProgramSpec } from '@/lib/types';
import type { WorkerResponse } from '@/lib/worker/protocol';
import { generatePlans } from '@/lib/solver/generate';

export interface SolverState {
  plans: Plan[];
  solving: boolean;
  progress: { done: number; total: number } | null;
  elapsedMs: number | null;
  error: string | null;
}

export function useSolver() {
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);

  const [state, setState] = useState<SolverState>({
    plans: [],
    solving: false,
    progress: null,
    elapsedMs: null,
    error: null,
  });

  useEffect(() => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/solver.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      // No module-worker support, or the bundler could not resolve the entry.
      // `solve` falls back to running on this thread; see below.
      return;
    }
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;
      // Ignore anything from a superseded request.
      if (message.requestId !== requestIdRef.current) return;

      switch (message.type) {
        case 'progress':
          setState((s) => ({ ...s, progress: { done: message.done, total: message.total } }));
          break;
        case 'result':
          setState({
            plans: message.plans,
            solving: false,
            progress: null,
            elapsedMs: message.elapsedMs,
            error: null,
          });
          break;
        case 'error':
          setState((s) => ({ ...s, solving: false, progress: null, error: message.message }));
          break;
      }
    };

    worker.onerror = () => {
      // Drop back to the main thread rather than leaving the button dead.
      worker.terminate();
      workerRef.current = null;
      setState((s) => ({ ...s, solving: false, progress: null }));
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const solve = useCallback(
    (program: ProgramSpec, boundary: Boundary, variants = 12, keep = 6) => {
      const requestId = ++requestIdRef.current;
      setState((s) => ({
        ...s,
        solving: true,
        error: null,
        progress: { done: 0, total: variants },
      }));

      const worker = workerRef.current;

      if (!worker) {
        // Main-thread fallback. This blocks the page for a few seconds, which is
        // why the worker is the normal path — but a briefly unresponsive tab
        // beats a Generate button that does nothing.
        setTimeout(() => {
          const startedAt = performance.now();
          try {
            const plans = generatePlans(program, boundary, { variants, keep });
            if (requestId !== requestIdRef.current) return;
            setState({
              plans,
              solving: false,
              progress: null,
              elapsedMs: Math.round(performance.now() - startedAt),
              error: null,
            });
          } catch (error) {
            if (requestId !== requestIdRef.current) return;
            setState((s) => ({
              ...s,
              solving: false,
              progress: null,
              error: error instanceof Error ? error.message : String(error),
            }));
          }
        }, 0);
        return;
      }

      worker.postMessage({
        type: 'solve',
        requestId,
        program,
        boundary,
        variants,
        keep,
      });
    },
    [],
  );

  return { ...state, solve };
}
