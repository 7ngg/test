/// <reference lib="webworker" />
/**
 * Runs the layout search off the main thread.
 *
 * A dozen annealing runs is several seconds of tight numeric work; on the UI
 * thread that would freeze the page. Progress is reported per variant so the
 * gallery can fill in as results arrive rather than blocking on the whole batch.
 */

import { generatePlans } from '../lib/solver/generate';
import type { WorkerRequest, WorkerResponse } from '../lib/worker/protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

const post = (message: WorkerResponse) => ctx.postMessage(message);

ctx.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request?.type !== 'solve') return;

  const startedAt = performance.now();

  try {
    const plans = generatePlans(request.program, request.boundary, {
      variants: request.variants,
      keep: request.keep,
      onProgress: (done, total) =>
        post({ type: 'progress', requestId: request.requestId, done, total }),
    });

    post({
      type: 'result',
      requestId: request.requestId,
      plans,
      elapsedMs: Math.round(performance.now() - startedAt),
    });
  } catch (error) {
    post({
      type: 'error',
      requestId: request.requestId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
});
