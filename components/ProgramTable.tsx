'use client';

/**
 * The parsed brief, made editable.
 *
 * A language model will occasionally read "study" as a bedroom or miss a WC.
 * Rather than hiding that behind a regenerate button, the program it produced
 * is shown as a table the user can correct — and the correction is what gets
 * solved.
 */

import type { ProgramSpec, RoomSpec, RoomType } from '@/lib/types';
import { ROOM_DEFAULTS, makeRoom } from '@/lib/roomDefaults';
import { fillFor } from '@/lib/render/palette';

const ROOM_TYPES = Object.keys(ROOM_DEFAULTS) as RoomType[];

interface Props {
  program: ProgramSpec | null;
  onChange: (program: ProgramSpec) => void;
}

export function ProgramTable({ program, onChange }: Props) {
  if (!program) {
    return (
      <section className="panel">
        <header>
          <h2>Rooms</h2>
        </header>
        <p className="empty">Describe the home above to see the room schedule.</p>
      </section>
    );
  }

  const totalTarget = program.rooms.reduce((a, r) => a + r.targetArea, 0);

  const update = (rooms: RoomSpec[]) => onChange({ ...program, rooms });

  const patch = (id: string, changes: Partial<RoomSpec>) =>
    update(program.rooms.map((r) => (r.id === id ? { ...r, ...changes } : r)));

  const changeType = (id: string, type: RoomType) => {
    const existing = program.rooms.find((r) => r.id === id);
    if (!existing) return;
    // Rebuild from the defaults for the new type so min widths and daylight
    // requirements follow the change, but keep the user's chosen area.
    update(
      program.rooms.map((r) =>
        r.id === id ? makeRoom(r.id, type, { targetArea: existing.targetArea }) : r,
      ),
    );
  };

  const remove = (id: string) => {
    update(program.rooms.filter((r) => r.id !== id));
    onChange({
      ...program,
      rooms: program.rooms.filter((r) => r.id !== id),
      adjacency: program.adjacency.filter((a) => a.a !== id && a.b !== id),
      separation: program.separation.filter((s) => s.a !== id && s.b !== id),
    });
  };

  const add = () => {
    let id = 'room';
    let n = 2;
    const taken = new Set(program.rooms.map((r) => r.id));
    while (taken.has(id)) id = `room${n++}`;
    update([...program.rooms, makeRoom(id, 'bedroom')]);
  };

  return (
    <section className="panel">
      <header>
        <h2>Rooms</h2>
        <span className="panel-note">
          {program.rooms.length} · {totalTarget.toFixed(0)} m² of floor
        </span>
      </header>

      <div className="panel-body">
        <table className="program">
          <thead>
            <tr>
              <th style={{ width: 14 }} />
              <th>Name</th>
              <th>Type</th>
              <th style={{ textAlign: 'right' }}>Area m²</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {program.rooms.map((room) => (
              <tr key={room.id}>
                <td style={{ width: 14, paddingRight: 0 }}>
                  <span
                    aria-hidden
                    style={{
                      display: 'block',
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: fillFor(room.type),
                      border: '1px solid rgba(0,0,0,0.12)',
                    }}
                  />
                </td>
                <td>
                  <input
                    value={room.name}
                    aria-label={`Name of ${room.name}`}
                    onChange={(e) => patch(room.id, { name: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    value={room.type}
                    aria-label={`Type of ${room.name}`}
                    onChange={(e) => changeType(room.id, e.target.value as RoomType)}
                  >
                    {ROOM_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {ROOM_DEFAULTS[t].label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="numeric">
                  <input
                    type="number"
                    min={1}
                    step={0.5}
                    value={Number(room.targetArea.toFixed(1))}
                    aria-label={`Area of ${room.name}`}
                    style={{ textAlign: 'right' }}
                    onChange={(e) => {
                      const value = Number(e.target.value);
                      if (!Number.isFinite(value) || value <= 0) return;
                      patch(room.id, {
                        targetArea: value,
                        minArea: Math.min(room.minArea, value),
                        maxArea: Math.max(room.maxArea, value),
                      });
                    }}
                  />
                </td>
                <td className="action">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${room.name}`}
                    title={`Remove ${room.name}`}
                    onClick={() => remove(room.id)}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="button-row" style={{ marginTop: 10 }}>
          <button type="button" className="button small" onClick={add}>
            Add room
          </button>
        </div>
      </div>
    </section>
  );
}
