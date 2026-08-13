/**
 * Brief → structured extraction, via Gemini.
 *
 * Server-side only: `GEMINI_API_KEY` is read here and never reaches the client
 * bundle. The route never fails the request — with no key, on an API error, or
 * on a rate limit it falls back to the offline keyword parser and says so in
 * `usedModel`, because a degraded parse the user can correct in the schedule
 * table beats an error page.
 */

import { NextResponse } from 'next/server';

import { BRIEF_MODEL, BRIEF_TIMEOUT_MS } from '@/lib/parse/config';
import { buildBriefPrompt } from '@/lib/parse/prompt';
import { parseBriefFallback } from '@/lib/parse/fallbackParser';
import { briefExtractionJsonSchema, parseExtraction } from '@/lib/parse/schema';
import type { BriefExtraction } from '@/lib/parse/schema';

export const runtime = 'nodejs';

interface ParseResponse {
  extraction: BriefExtraction;
  usedModel: boolean;
  /** Present when the model was tried and could not be used. */
  reason?: string;
}

function fallback(brief: string, reason?: string): NextResponse<ParseResponse> {
  return NextResponse.json({
    extraction: parseBriefFallback(brief),
    usedModel: false,
    ...(reason ? { reason } : {}),
  });
}

export async function POST(request: Request): Promise<NextResponse<ParseResponse>> {
  let brief = '';

  try {
    const body = (await request.json()) as { brief?: unknown };
    brief = typeof body.brief === 'string' ? body.brief.slice(0, 4000) : '';
  } catch {
    return fallback('', 'request body was not JSON');
  }

  if (brief.trim().length === 0) return fallback(brief, 'empty brief');

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return fallback(brief, 'GEMINI_API_KEY is not set');

  try {
    // Imported lazily so a missing or broken SDK cannot take down the route —
    // the keyword parser still answers.
    const { GoogleGenAI } = await import('@google/genai');
    const client = new GoogleGenAI({ apiKey });

    const interaction = await Promise.race([
      client.interactions.create({
        model: BRIEF_MODEL,
        input: buildBriefPrompt(brief),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: briefExtractionJsonSchema(),
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timed out')), BRIEF_TIMEOUT_MS),
      ),
    ]);

    const text = (interaction as { output_text?: string }).output_text;
    if (!text) return fallback(brief, 'model returned no output');

    // Schema-constrained, but still validated: the guarantee is about shape,
    // and a bad room id or an unknown room type has to be caught before it
    // reaches the solver.
    const extraction = parseExtraction(JSON.parse(text));

    // A brief that mentions rooms but yields none means the model misread it;
    // the keyword parser is more useful than an empty schedule.
    if (extraction.rooms.length === 0) return fallback(brief, 'model found no rooms');

    return NextResponse.json({ extraction, usedModel: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fallback(brief, message);
  }
}
