/**
 * Extraction instructions for the brief parser.
 *
 * Deliberately narrow. The model's whole job is to report what the user said —
 * every dimensional default (minimum widths, which rooms need daylight, wet
 * rooms, circulation) is applied afterwards by `buildProgram` from the defaults
 * table. Asking a language model to invent code minimums produces numbers that
 * sound authoritative and are not.
 */

export const BRIEF_SYSTEM_PROMPT = `You convert a plain-language brief for a home into a structured room schedule.

Report only what the brief actually says. Do not invent rooms, sizes, or relationships that were not asked for; downstream code fills in sensible defaults for anything you leave out.

Rules:
- One entry in "rooms" per room instance. "Three bedrooms" is three entries, not one with a count.
- Give each room a short unique id: living, kitchen, bed1, bed2, bath1, ensuite1, wc1.
- Use "master_bedroom" for the main or master bedroom, "bedroom" for the others. If the brief mentions bedrooms without distinguishing them, make the first one the master.
- Set "targetArea" only when the brief states a size for that specific room. Leave it out otherwise. A total floor area belongs in "totalArea", not on a room.
- Use "adjacency" only for relationships the brief asks for. "open" means no wall between them (open plan), "door" means directly connected, "near" means close but not necessarily connected.
- An ensuite is a bathroom that opens off a bedroom — record that with a "door" adjacency to the bedroom it serves.
- Use "separation" only when the brief explicitly wants two rooms kept apart.
- Include "entry" only when the brief says which side the entrance or front door is on.
- Set "orientation" on a room only when the brief asks for that room to face a direction.
- Put anything you could not express in the fields into "notes".`;

export function buildBriefPrompt(brief: string): string {
  return `${BRIEF_SYSTEM_PROMPT}\n\nBrief:\n"""\n${brief.trim()}\n"""`;
}
