/**
 * Typed message protocol between the UI thread and the solver worker.
 *
 * Plain `postMessage` with a discriminated union rather than an RPC library:
 * one fewer dependency, and the message shapes are trivially assertable in
 * tests.
 */

import type { Boundary, Plan, ProgramSpec } from '../types';

export interface SolveRequest {
  type: 'solve';
  requestId: number;
  program: ProgramSpec;
  boundary: Boundary;
  variants: number;
  keep: number;
}

export interface ProgressMessage {
  type: 'progress';
  requestId: number;
  done: number;
  total: number;
}

export interface ResultMessage {
  type: 'result';
  requestId: number;
  plans: Plan[];
  elapsedMs: number;
}

export interface ErrorMessage {
  type: 'error';
  requestId: number;
  message: string;
}

export type WorkerRequest = SolveRequest;
export type WorkerResponse = ProgressMessage | ResultMessage | ErrorMessage;
