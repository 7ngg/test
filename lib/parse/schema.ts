/**
 * The contract between the brief parser and the rest of the app.
 *
 * The Zod schema below is the single source of truth. The JSON Schema sent to
 * Gemini is *derived* from it via `z.toJSONSchema`, so the shape the model is
 * constrained to and the shape we validate against cannot drift apart.
 *
 * This is deliberately a THIN extraction shape, not a full `ProgramSpec`. The
 * model's job is to report what the user actually said; every dimensional
 * default (min widths, aspect limits, which rooms need daylight) is applied
 * afterwards by `buildProgram` from `roomDefaults.ts`. Keeping those out of the
 * model's hands is what stops it inventing plausible-sounding code minimums.
 */

import { z } from 'zod';

export const ROOM_TYPE_VALUES = [
  'living',
  'kitchen',
  'dining',
  'bedroom',
  'master_bedroom',
  'bathroom',
  'ensuite',
  'wc',
  'hall',
  'corridor',
  'entry',
  'storage',
  'office',
  'laundry',
  'garage',
] as const;

export const ORIENTATION_VALUES = ['N', 'S', 'E', 'W'] as const;
export const ADJACENCY_KIND_VALUES = ['open', 'door', 'near'] as const;

export const extractedRoomSchema = z.object({
  id: z
    .string()
    .describe('Short unique slug for this room, e.g. "living", "bed1", "bath1".'),
  type: z.enum(ROOM_TYPE_VALUES).describe('Which kind of room this is.'),
  name: z
    .string()
    .optional()
    .describe('Display name if the user gave the room one, e.g. "Guest Room".'),
  targetArea: z
    .number()
    .optional()
    .describe('Area in m², ONLY if the user stated a size for this specific room.'),
  orientation: z
    .enum(ORIENTATION_VALUES)
    .optional()
    .describe('Compass direction the user asked this room to face.'),
});

export const extractedAdjacencySchema = z.object({
  a: z.string().describe('Room id.'),
  b: z.string().describe('Room id.'),
  kind: z
    .enum(ADJACENCY_KIND_VALUES)
    .describe(
      '"open" = no wall between them (open plan), "door" = connected by a door, ' +
        '"near" = should be close but need not connect directly.',
    ),
});

export const extractedSeparationSchema = z.object({
  a: z.string().describe('Room id.'),
  b: z.string().describe('Room id.'),
});

export const briefExtractionSchema = z.object({
  rooms: z
    .array(extractedRoomSchema)
    .describe('One entry per room instance. Three bedrooms means three entries.'),
  adjacency: z
    .array(extractedAdjacencySchema)
    .describe('Only relationships the user actually asked for.'),
  separation: z
    .array(extractedSeparationSchema)
    .describe('Pairs the user explicitly wants kept apart.'),
  entry: z
    .object({
      edge: z
        .enum(ORIENTATION_VALUES)
        .describe('Which side of the site the front door is on.'),
    })
    .optional()
    .describe('Omit entirely if the user did not say where the entrance is.'),
  totalArea: z
    .number()
    .optional()
    .describe('Total floor area in m², only if the user stated one.'),
  notes: z
    .string()
    .optional()
    .describe('Anything stated in the brief that did not fit the fields above.'),
});

export type ExtractedRoom = z.infer<typeof extractedRoomSchema>;
export type ExtractedAdjacency = z.infer<typeof extractedAdjacencySchema>;
export type BriefExtraction = z.infer<typeof briefExtractionSchema>;

/**
 * JSON Schema for the model's `response_format`.
 *
 * `$schema` is stripped — it is metadata about the schema dialect, and provider
 * validators tend to reject keys they do not recognise.
 */
export function briefExtractionJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(briefExtractionSchema, {
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
  const { $schema: _dialect, ...rest } = schema;
  return rest;
}

/** Parse and validate a raw model response. Throws on anything malformed. */
export function parseExtraction(raw: unknown): BriefExtraction {
  return briefExtractionSchema.parse(raw);
}
