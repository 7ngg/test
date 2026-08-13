/**
 * Offline keyword parser for briefs.
 *
 * This is not a fallback in the "degraded, sorry" sense — it is the parser the
 * entire solver is developed and tested against, so the geometry work needs no
 * API key and no network. It also covers the three cases where the Gemini path
 * cannot answer: no key configured, request failed, or rate-limited.
 *
 * It emits exactly the same `BriefExtraction` shape the model does, so both
 * paths converge on `buildProgram` and get the same defaults.
 */

import type {
  BriefExtraction,
  ExtractedAdjacency,
  ExtractedRoom,
} from './schema';
import type { Orientation, RoomType } from '../types';

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  single: 1,
  two: 2,
  double: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const NUMBER_WORD_ALT = Object.keys(WORD_NUMBERS).join('|');

function toNumber(token: string): number | null {
  const n = Number(token.replace(',', '.'));
  if (Number.isFinite(n)) return n;
  const w = WORD_NUMBERS[token];
  return w ?? null;
}

/** Find "<count> <noun>", e.g. "3 bedrooms", "two baths", "3br". */
function countOf(text: string, nounAlternation: string): number | null {
  const re = new RegExp(
    `(\\d+|${NUMBER_WORD_ALT})\\s*[-\\s]*(?:${nounAlternation})\\b`,
    'i',
  );
  const m = re.exec(text);
  return m ? toNumber(m[1]) : null;
}

const DIRECTIONS: Record<string, Orientation> = {
  north: 'N',
  south: 'S',
  east: 'E',
  west: 'W',
  n: 'N',
  s: 'S',
  e: 'E',
  w: 'W',
};

/** Look for "<dir>-facing <room>" or "<room> facing <dir>". */
function orientationFor(text: string, roomAlternation: string): Orientation | undefined {
  const before = new RegExp(
    `(north|south|east|west)[-\\s]?(?:facing|aspect)?[-\\s]*(?:${roomAlternation})\\b`,
    'i',
  ).exec(text);
  if (before) return DIRECTIONS[before[1].toLowerCase()];

  const after = new RegExp(
    `(?:${roomAlternation})\\b[^.]{0,24}?facing\\s+(?:the\\s+)?(north|south|east|west)`,
    'i',
  ).exec(text);
  if (after) return DIRECTIONS[after[1].toLowerCase()];

  return undefined;
}

const PATTERNS = {
  bedrooms: 'bed\\s?rooms?|bedrooms?|beds?|br|bdrms?',
  bathrooms: 'bath\\s?rooms?|bathrooms?|baths?|ba',
  studio: /\bstudio\b/i,
  master: /\bmaster\b|\bmain\s+bed|\bprimary\s+bed/i,
  ensuite: /en[-\s]?suite|ensuite/i,
  dining: /\bdining\b|\bdiner\b|\beat[-\s]?in\b/i,
  office: /\boffice\b|\bstudy\b|\bworkspace\b|\bwork\s+room\b|\bden\b/i,
  laundry: /\blaundry\b|\butility\b|\bmud\s?room\b/i,
  garage: /\bgarage\b|\bcarport\b/i,
  storage: /\bstorage\b|\bpantry\b|\bstore\s?room\b|\bwalk[-\s]?in\b/i,
  wc: /\bwc\b|\bpowder\s+room\b|\bcloak\s?room\b|\bguest\s+toilet\b|\btoilet\b|\bhalf[-\s]?bath\b/i,
  openPlan:
    /open[-\s]?plan|open[-\s]?concept|open\s+kitchen|kitchen\s+open(?:s|ing)?\s+(?:on)?to|open\s+to\s+the\s+(?:living|lounge)/i,
  area: /(\d+(?:[.,]\d+)?)\s*(?:m2|m²|sqm|sq\.?\s?m\b|square\s+met(?:er|re)s?)/i,
  entry:
    /(?:entry|entrance|front\s+door|approach)[^.]{0,30}?\b(north|south|east|west)\b|\b(north|south|east|west)\b[^.]{0,20}?(?:entry|entrance|front\s+door)/i,
} as const;

export function parseBriefFallback(brief: string): BriefExtraction {
  const text = brief.toLowerCase();

  const rooms: ExtractedRoom[] = [];
  const adjacency: ExtractedAdjacency[] = [];

  const isStudio = PATTERNS.studio.test(text);
  const bedroomCount = countOf(text, PATTERNS.bedrooms) ?? (isStudio ? 0 : 2);
  const bathroomCount =
    countOf(text, PATTERNS.bathrooms) ?? (bedroomCount >= 3 ? 2 : 1);

  const wantsDining = PATTERNS.dining.test(text);
  const wantsEnsuite = PATTERNS.ensuite.test(text);
  const wantsOffice = PATTERNS.office.test(text);
  const wantsLaundry = PATTERNS.laundry.test(text);
  const wantsGarage = PATTERNS.garage.test(text);
  const wantsStorage = PATTERNS.storage.test(text);
  const wantsWc = PATTERNS.wc.test(text);
  const openPlan = PATTERNS.openPlan.test(text);

  const push = (id: string, type: RoomType, orientation?: Orientation) => {
    rooms.push(orientation ? { id, type, orientation } : { id, type });
  };

  push('living', 'living', orientationFor(text, 'living|lounge|sitting\\s+room'));
  push('kitchen', 'kitchen', orientationFor(text, 'kitchen'));
  if (wantsDining) push('dining', 'dining', orientationFor(text, 'dining'));

  for (let i = 1; i <= bedroomCount; i++) {
    // The first bedroom is the master unless the brief describes a single
    // undifferentiated bedroom.
    const type: RoomType =
      i === 1 && (bedroomCount > 1 || PATTERNS.master.test(text) || bedroomCount === 1)
        ? 'master_bedroom'
        : 'bedroom';
    const orientation =
      i === 1 ? orientationFor(text, 'master\\s+bed\\s?room|main\\s+bed\\s?room') : undefined;
    push(`bed${i}`, type, orientation);
  }

  for (let i = 1; i <= bathroomCount; i++) push(`bath${i}`, 'bathroom');
  if (wantsEnsuite && bedroomCount > 0) push('ensuite1', 'ensuite');
  if (wantsWc) push('wc1', 'wc');
  if (wantsOffice) push('office', 'office', orientationFor(text, 'office|study'));
  if (wantsLaundry) push('laundry', 'laundry');
  if (wantsStorage) push('storage', 'storage');
  if (wantsGarage) push('garage', 'garage');

  if (openPlan) {
    adjacency.push({ a: 'kitchen', b: 'living', kind: 'open' });
    if (wantsDining) adjacency.push({ a: 'kitchen', b: 'dining', kind: 'open' });
  }

  const areaMatch = PATTERNS.area.exec(text);
  const totalArea = areaMatch ? (toNumber(areaMatch[1]) ?? undefined) : undefined;

  const entryMatch = PATTERNS.entry.exec(text);
  const entryWord = entryMatch ? (entryMatch[1] ?? entryMatch[2]) : undefined;
  const entry = entryWord ? { edge: DIRECTIONS[entryWord.toLowerCase()] } : undefined;

  return {
    rooms,
    adjacency,
    separation: [],
    ...(entry ? { entry } : {}),
    ...(totalArea !== undefined ? { totalArea } : {}),
  };
}
