/**
 * Brief-parsing model configuration.
 *
 * `gemini-3.5-flash-lite` is Google's fastest and cheapest current model, which
 * is the right tier for schema-constrained extraction: the schema does the
 * structural work, so the model only has to read the sentence. If parse quality
 * proves weak on messy briefs, `gemini-3.6-flash` trades cost for a bit more
 * comprehension — that is the only line that needs to change.
 */

export const BRIEF_MODEL = 'gemini-3.5-flash-lite';

/** Give up and fall back to the keyword parser rather than stall the UI. */
export const BRIEF_TIMEOUT_MS = 12_000;
