/**
 * Decide whether plain text on the clipboard is really a screenplay fragment.
 *
 * The manual "Paste as Fountain" command (Mod-Shift-V) already exists, but a
 * writer who does not know about it — or who is pasting out of a PDF, a chat,
 * or another writing app — gets one undifferentiated block of Action and has
 * to retype every element by hand. This scores the text for screenplay
 * structure; only a confident answer re-routes the paste through the Fountain
 * parser automatically.
 *
 * The test is deliberately conservative. A false positive steals the writer's
 * formatting: prose that happens to open with "INT." (a novel about a film
 * set, a forum post) would arrive chopped into elements. A false negative
 * costs nothing — the paste lands exactly as it does today, and Mod-Shift-V
 * is still there. So a single line is never treated as a screenplay, however
 * it is marked up, and prose-like text needs at least two independent
 * structural signals.
 *
 * CJK dialogue has no case, so the cue heuristic below only fires on latin
 * uppercase. Chinese-language scripts still match through scene headings
 * (INT./EXT./场 headings in Fountain markup) and the forcing characters,
 * which are caseless.
 */

/** Fountain's forcing characters at the start of a line — explicit markup. */
const FORCED_MARKER = /^(?:[!@>~#=]|\.(?=[^.]))/m;

/** `INT.`, `EXT.`, `EST.`, `INT./EXT.`, `I/E.` at the start of a line. */
const SCENE_HEADING = /^(?:INT|EXT|EST|INT\.\/EXT|I\/E)[.\s]/im;

/** All-caps line ending in `TO:` — a transition. */
const TRANSITION = /^[A-Z0-9 .'()\-]{2,}TO:\s*$/m;

/** `>centered text<` on a line of its own. */
const CENTERED = /^>.+<\s*$/m;

/** Title-page key: `Title:` / `Author:` / `Credit:` etc. at the start of a line. */
const TITLE_PAGE_KEY = /^(?:Title|Credit|Authors?|Source|Draft date|Date|Contact|Copyright|Notes|WGA Registration)\s*:/im;

function lineAt(text: string, match: RegExpMatchArray): { index: number; line: string } | null {
  const index = match.index ?? -1;
  if (index < 0) return null;
  const end = text.indexOf('\n', index);
  return { index, line: text.slice(index, end < 0 ? undefined : end) };
}

/**
 * Count cue/dialogue pairs: an all-caps line immediately followed by a
 * non-empty line that is not itself all-caps. One pair proves nothing — chat
 * messages look like that ("MOM" / "dinner!") — so callers want two or more,
 * or a pair beside a heading.
 */
function countCuePairs(text: string): number {
  const lines = text.split('\n');
  let pairs = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i].trimEnd();
    const next = lines[i + 1].trim();
    if (!next || !/^[A-Z0-9 .'()\-]{2,}$/.test(line)) continue;
    if (!/[A-Z]/.test(line) || /[a-z]/.test(line)) continue; // the cue is latin uppercase
    if (/[A-Z]/.test(next) && !/[a-z]/.test(next)) continue; // two caps lines in a row: not dialogue
    pairs++;
  }
  return pairs;
}

export type PasteDetection =
  | { kind: 'screenplay'; signals: string[] }
  | { kind: 'plain' };

/**
 * Score `text` for screenplay structure. `screenplay` means confident enough
 * to re-route the paste through the Fountain parser without being asked.
 */
export function detectScreenplayText(text: string): PasteDetection {
  // A single line never auto-formats: the false-positive cost (text torn out
  // of its element) outweighs the saving, and Mod-Shift-V covers it.
  if (!text.includes('\n')) return { kind: 'plain' };
  if (text.trim() === '') return { kind: 'plain' };

  const signals: string[] = [];

  if (FORCED_MARKER.test(text)) signals.push('forced-marker');
  if (CENTERED.test(text)) signals.push('centered');
  if (TITLE_PAGE_KEY.test(text)) signals.push('title-page');

  const headingMatch = SCENE_HEADING.exec(text);
  const headings = headingMatch ? (text.match(new RegExp(SCENE_HEADING.source, 'gim')) ?? []).length : 0;
  if (headings > 0) signals.push(headings > 1 ? 'scene-headings' : 'scene-heading');

  if (TRANSITION.test(text)) signals.push('transition');

  const pairs = countCuePairs(text);
  if (pairs >= 2) signals.push('cue-pairs');
  else if (pairs === 1) signals.push('cue-pair');

  // Forced markup is the writer stating the format outright; one marker is enough.
  if (signals.includes('forced-marker')) return { kind: 'screenplay', signals };
  // So is a transition: `CUT TO:` never closes ordinary prose, and Fountain
  // treats an unforced caps line ending in TO: as markup in its own right.
  if (signals.includes('transition')) return { kind: 'screenplay', signals };
  // Everything else needs two independent signals, so ordinary prose that
  // happens to contain one all-caps line or one "INT." mention stays prose.
  const structural = signals.filter((s) => s !== 'cue-pair');
  if (structural.length >= 2) return { kind: 'screenplay', signals };
  // One strong signal plus one cue pair is still two signals.
  if (structural.length >= 1 && pairs >= 1) return { kind: 'screenplay', signals };

  return { kind: 'plain' };
}

/** Exported for tests: the scene-heading match, used in debugging detection misses. */
export function firstSceneHeading(text: string): string | null {
  const match = SCENE_HEADING.exec(text);
  if (!match) return null;
  return lineAt(text, match)?.line ?? null;
}
