/**
 * Decide whether plain text on the clipboard is really a screenplay fragment.
 *
 * The manual "Paste as Fountain" command (Mod-Shift-V) already exists, but a
 * writer who does not know about it — or who is pasting out of a PDF, a chat,
 * or another writing app — gets one undifferentiated block of Action and has
 * to retype every element by hand. This scores the text for screenplay
 * structure; when a signal is found the paste is re-routed through the
 * Fountain parser automatically (the add-on's settings can still switch the
 * detection off entirely).
 *
 * Signals, weakest to strongest:
 *
 * - `forced-marker` — Fountain's forcing characters (`!`, `@`, `>`, `~`, `#`,
 *   `=` or a leading `.`) or an unforced `TO:` transition. The writer
 *   literally marked the markup up.
 * - `title-page` — `Title:` / `Credit:` / `Author:` keys.
 * - `scene-heading` — `INT.` / `EXT.` / `EST.` / `INT./EXT.` / `I/E.`.
 * - `cue-pairs` — latin all-caps lines (character cues) followed by
 *   non-caps lines (dialogue), or `>centered<` text.
 *
 * CJK dialogue has no case, so cue detection only fires on latin uppercase.
 * Chinese-language scripts still match through scene headings and forcing
 * characters, which are caseless.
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

/**
 * Count cue/dialogue pairs: an all-caps latin line immediately followed by a
 * non-empty line that is not itself all-caps. One pair is enough here —
 * under aggressive mode a false positive costs a visual retype the writer can
 * undo, and a chat transcript pasted into a script is more likely screenplay
 * than not. Explicit forcing markers and headings still stand on their own.
 */
function countCuePairs(text: string): number {
  const lines = text.split('\n');
  let pairs = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i].trimEnd();
    const next = lines[i + 1].trim();
    if (!next) continue;
    if (!/^[A-Z0-9 .'()\-]{2,}$/.test(line)) continue;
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
 * Score `text` for screenplay structure. `screenplay` means the paste is
 * re-routed through the Fountain parser.
 */
export function detectScreenplayText(text: string): PasteDetection {
  if (text.trim() === '') return { kind: 'plain' };

  const signals: string[] = [];

  if (FORCED_MARKER.test(text)) signals.push('forced-marker');
  if (CENTERED.test(text)) signals.push('centered');
  if (TITLE_PAGE_KEY.test(text)) signals.push('title-page');
  if (TRANSITION.test(text)) signals.push('transition');
  if (SCENE_HEADING.test(text)) signals.push('scene-heading');

  const pairs = countCuePairs(text);
  if (pairs >= 2) signals.push('cue-pairs');
  else if (pairs === 1) signals.push('cue-pair');

  // Any single structural signal re-routes the paste. A lone cue pair is the
  // weakest signal, so it still requires the text to span more than one line
  // — which it does whenever a pair exists — and stays out only when nothing
  // else is present.
  if (signals.length > 0) return { kind: 'screenplay', signals };

  return { kind: 'plain' };
}

/** Exported for tests: the scene-heading match, used in debugging detection misses. */
export function firstSceneHeading(text: string): string | null {
  const match = SCENE_HEADING.exec(text);
  return match ? match[0].trim() : null;
}
