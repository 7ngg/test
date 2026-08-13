/**
 * Room fills, shared by the CLI harness and the in-app SVG renderer so a plan
 * looks the same wherever it is drawn.
 *
 * Hues group by function rather than by name: living spaces warm, sleeping
 * spaces muted, wet rooms cool, circulation near-neutral. Fills are kept light
 * so black wall lines and labels stay legible on top.
 */

import type { RoomType } from '../types';

export const ROOM_FILL: Record<RoomType, string> = {
  living: '#f6e6cf',
  dining: '#f3ddc2',
  kitchen: '#e8dcc0',

  master_bedroom: '#e2e0ee',
  bedroom: '#e8e6f2',
  office: '#dfe6ea',

  bathroom: '#d8e8ea',
  ensuite: '#e0eef0',
  wc: '#d2e2e5',
  laundry: '#dde9e4',

  hall: '#efeeea',
  corridor: '#eceae6',
  entry: '#e9e7e1',

  storage: '#e4e2dd',
  garage: '#dcdcda',
};

export const WALL_STROKE = '#1c1c1c';
export const ROOM_STROKE = '#8c8880';
export const LABEL_COLOR = '#2a2a2a';
export const SUBLABEL_COLOR = '#6a6a6a';
export const BACKGROUND = '#ffffff';

export function fillFor(type: RoomType): string {
  return ROOM_FILL[type] ?? '#eeeeee';
}
