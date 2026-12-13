/**
 * Read-aloud time — how long the script takes to read out loud.
 *
 * This is a different estimate from utils/scriptTiming.ts, which measures
 * FILM runtime in printed pages per minute. Read-aloud time answers "how long
 * does a table read, a podcast recording or an audiobook-style draft take",
 * so it is counted in the units a voice actually produces: characters for
 * scripts written without word spaces (Chinese, Japanese, Korean — each
 * character is one beat), words for space-separated text.
 *
 * What counts as spoken, mirroring the film-runtime walk in scriptTiming.ts:
 * - `titlePage`, `section` and `note` never reach the page, so they are skipped.
 * - `character` cues and `parenthetical` directions are not spoken — a reader
 *   does not say "(beat)" aloud — so they are excluded. Inside `dualDialogue`
 *   the same rule applies per cell: only the dialogue cells count.
 * - Everything else that prints is read: scene headings, action, dialogue,
 *   transitions, general action and the rest land in the "other" bucket so the
 *   panel can still show a dialogue/action split.
 * - Content before the first scene heading (a cold open) is the preamble.
 *
 * Deliberately dependency-free apart from the shared JSON text helpers, so it
 * is testable in the node test environment.
 */
import type { JSONContent } from '@tiptap/react';
import { jsonBlockText } from '../../utils/nodeText';
import { isNonPrintingType } from '../../utils/nonPrinting';
import { dualColumnsOf } from '../../utils/dualDialogue';

// ── Rates ────────────────────────────────────────────────────────────

/** How fast the text is read aloud, in the units each script needs. */
export interface ReadingRates {
  /** Characters per minute for scripts written without word spaces. */
  cjkCharsPerMinute: number;
  /** Words per minute for space-separated text. */
  wordsPerMinute: number;
}

/**
 * Midpoints of the usual read-aloud ranges: Mandarin speech runs about
 * 200–240 characters a minute, English about 150–200 words. Both are
 * configurable in the add-on's settings.
 */
export const DEFAULT_READING_RATES: ReadingRates = {
  cjkCharsPerMinute: 220,
  wordsPerMinute: 175,
};

// ── Counting ─────────────────────────────────────────────────────────

/**
 * Scripts whose words are not separated by spaces: each character is one
 * spoken unit. Written as Unicode script properties so astral-plane
 * ideographs (CJK Extension B and beyond) count without a surrogate dance.
 * CJK punctuation stays out — a 、or 。is a pause, not a syllable — while
 * 々 and 〇 come along with Han, which is what a reader voices them as.
 * Thai, Lao, Khmer and Myanmar join the same bucket: also no word spaces,
 * and their per-character pace is the same order as Mandarin's.
 */
const PER_CHAR_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;

/** One spoken unit's worth of text, split by how it is counted. */
export interface SpokenCounts {
  /** Characters in scripts written without word spaces. */
  cjkChars: number;
  /** Words in space-separated scripts. */
  words: number;
}

function emptyCounts(): SpokenCounts {
  return { cjkChars: 0, words: 0 };
}

function addCounts(into: SpokenCounts, counts: SpokenCounts): void {
  into.cjkChars += counts.cjkChars;
  into.words += counts.words;
}

/**
 * Count one block of text the way a voice would speak it: every
 * no-word-space character is a unit, and every whitespace-separated token
 * holding a letter or digit is a word. Punctuation-only tokens (a dash, an
 * ellipsis) are not words and are not counted.
 */
export function countSpokenText(text: string): SpokenCounts {
  const cjkChars = text.match(PER_CHAR_SCRIPT)?.length ?? 0;
  // Per-char scripts are removed first so "สวัสดี" cannot count once per
  // character AND once as a single run-on "word".
  const words = text
    .replace(PER_CHAR_SCRIPT, ' ')
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
  return { cjkChars, words };
}

/** Spoken seconds for a count, at the given rates. Invalid rates fall back to the defaults. */
export function countsToSeconds(counts: SpokenCounts, rates: ReadingRates): number {
  const cjkRate = Number.isFinite(rates.cjkCharsPerMinute) && rates.cjkCharsPerMinute > 0
    ? rates.cjkCharsPerMinute
    : DEFAULT_READING_RATES.cjkCharsPerMinute;
  const wordRate = Number.isFinite(rates.wordsPerMinute) && rates.wordsPerMinute > 0
    ? rates.wordsPerMinute
    : DEFAULT_READING_RATES.wordsPerMinute;
  return ((counts.cjkChars / cjkRate) + (counts.words / wordRate)) * 60;
}

// ── Document walk ────────────────────────────────────────────────────

/** Block types a reader does not voice: the cue names who speaks, the parenthetical how. */
const NOT_SPOKEN_TYPES = new Set(['character', 'parenthetical']);

/** The spoken cells of a dual dialogue block — its character and parenthetical cells are cues too. */
function dualDialogueCounts(node: JSONContent): SpokenCounts {
  const total = emptyCounts();
  for (const column of dualColumnsOf(node, (cell) => jsonBlockText(cell as JSONContent))) {
    for (const cell of column) {
      if (cell.type === 'dialogue' || cell.type === 'lyrics') addCounts(total, countSpokenText(cell.text));
    }
  }
  return total;
}

export interface ReadTimeScene {
  sceneIndex: number;
  heading: string;
  /** Spoken counts by what is being read. */
  dialogue: SpokenCounts;
  action: SpokenCounts;
  other: SpokenCounts;
  /** Read-aloud seconds at the rates the estimate ran with. */
  seconds: number;
}

export interface ScriptReadTime {
  scenes: ReadTimeScene[];
  /** Spoken seconds before the first scene heading — a cold open. */
  preambleSeconds: number;
  /** All spoken seconds, preamble included. */
  totalSeconds: number;
  /** Spoken counts across the whole script, by category. */
  totals: { dialogue: SpokenCounts; action: SpokenCounts; other: SpokenCounts };
}

/**
 * Estimate the read-aloud time of a screenplay JSON document.
 *
 * Mirrors measureScriptLines in utils/scriptTiming.ts: the same blocks are
 * skipped (title page, sections, notes, empty paragraphs) and a scene
 * heading opens a new scene — but the measure is spoken units, not printed
 * lines.
 */
export function computeReadTime(
  doc: JSONContent | null | undefined,
  rates: ReadingRates = DEFAULT_READING_RATES,
): ScriptReadTime {
  interface Bucket {
    heading: string;
    dialogue: SpokenCounts;
    action: SpokenCounts;
    other: SpokenCounts;
  }
  const scenes: Bucket[] = [];
  const preamble: Bucket = { heading: '', dialogue: emptyCounts(), action: emptyCounts(), other: emptyCounts() };
  let current: Bucket | null = null;

  for (const node of doc?.content ?? []) {
    const type = node.type || '';
    // Neither the title page nor a Section/Note is ever read.
    if (type === 'titlePage' || isNonPrintingType(type)) continue;
    // An image carries no words; a cue or parenthetical is not spoken.
    if (type === 'screenplayImage' || NOT_SPOKEN_TYPES.has(type)) continue;
    // An empty paragraph is the caret's resting place, not script.
    if (type !== 'dualDialogue' && !jsonBlockText(node).trim()) continue;

    if (type === 'sceneHeading') {
      current = { heading: jsonBlockText(node).trim(), dialogue: emptyCounts(), action: emptyCounts(), other: emptyCounts() };
      scenes.push(current);
      // The heading itself is read aloud — "INT. COFFEE SHOP - DAY" — as scene time.
      addCounts(current.other, countSpokenText(jsonBlockText(node)));
      continue;
    }

    const counts = type === 'dualDialogue' ? dualDialogueCounts(node) : countSpokenText(jsonBlockText(node));
    const target = current ?? preamble;
    if (type === 'dialogue' || type === 'lyrics' || type === 'dualDialogue') {
      addCounts(target.dialogue, counts);
    } else if (type === 'action') {
      addCounts(target.action, counts);
    } else {
      addCounts(target.other, counts);
    }
  }

  const sumOf = (bucket: Bucket): SpokenCounts => ({
    cjkChars: bucket.dialogue.cjkChars + bucket.action.cjkChars + bucket.other.cjkChars,
    words: bucket.dialogue.words + bucket.action.words + bucket.other.words,
  });
  const preambleSeconds = countsToSeconds(sumOf(preamble), rates);

  const timedScenes: ReadTimeScene[] = scenes.map((scene, sceneIndex) => ({
    sceneIndex,
    heading: scene.heading,
    dialogue: scene.dialogue,
    action: scene.action,
    other: scene.other,
    seconds: countsToSeconds(sumOf(scene), rates),
  }));

  const totals = {
    dialogue: emptyCounts(),
    action: emptyCounts(),
    other: emptyCounts(),
  };
  for (const bucket of [...scenes, preamble]) {
    addCounts(totals.dialogue, bucket.dialogue);
    addCounts(totals.action, bucket.action);
    addCounts(totals.other, bucket.other);
  }

  return {
    scenes: timedScenes,
    preambleSeconds,
    totalSeconds: preambleSeconds + timedScenes.reduce((sum, scene) => sum + scene.seconds, 0),
    totals,
  };
}
