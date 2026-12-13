/**
 * The read-aloud estimate: what counts as spoken, how CJK and latin text are
 * measured, and how the document walk buckets it.
 */
import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/react';
import {
  computeReadTime,
  countSpokenText,
  countsToSeconds,
  DEFAULT_READING_RATES,
} from './utils';

const rates = { cjkCharsPerMinute: 200, wordsPerMinute: 200 };

const text = (value: string): JSONContent => ({ type: 'text', text: value });
const block = (type: string, value: string): JSONContent => ({
  type,
  content: value ? [text(value)] : [],
});
const doc = (...blocks: JSONContent[]): JSONContent => ({ type: 'doc', content: blocks });

describe('countSpokenText', () => {
  it('counts latin text per word', () => {
    expect(countSpokenText('The quick brown fox jumps over the lazy dog.')).toEqual({
      cjkChars: 0,
      words: 9,
    });
  });

  it('does not count punctuation-only tokens as words', () => {
    expect(countSpokenText('Wait — what?!')).toEqual({ cjkChars: 0, words: 2 });
  });

  it('counts each CJK character, not each run', () => {
    expect(countSpokenText('你好世界')).toEqual({ cjkChars: 4, words: 0 });
  });

  it('counts Japanese kana and Korean hangul per character too', () => {
    expect(countSpokenText('こんにちは')).toEqual({ cjkChars: 5, words: 0 });
    expect(countSpokenText('안녕하세요')).toEqual({ cjkChars: 5, words: 0 });
  });

  it('splits mixed text without double counting', () => {
    // "你好 world" — two characters plus one word; the characters must not
    // also form a "word" of their own.
    expect(countSpokenText('你好 world')).toEqual({ cjkChars: 2, words: 1 });
  });
});

describe('countsToSeconds', () => {
  it('converts each unit at its own rate', () => {
    // 200 CJK chars at 200/min = 60s; 200 words at 200/min = 60s.
    expect(countsToSeconds({ cjkChars: 200, words: 200 }, rates)).toBe(120);
  });

  it('falls back to the defaults on an unusable rate', () => {
    const seconds = countsToSeconds({ cjkChars: 0, words: 200 }, { cjkCharsPerMinute: 0, wordsPerMinute: -5 });
    expect(seconds).toBe((200 / DEFAULT_READING_RATES.wordsPerMinute) * 60);
  });
});

describe('computeReadTime', () => {
  it('times pure-English dialogue and action', () => {
    const result = computeReadTime(
      doc(
        block('sceneHeading', 'INT. ROOM - DAY'),
        block('character', 'JOHN'),
        block('dialogue', 'one two three four five'), // 5 words
        block('action', 'six seven eight'), // 3 words
      ),
      rates,
    );
    expect(result.scenes).toHaveLength(1);
    const scene = result.scenes[0];
    // Heading "INT. ROOM - DAY" = 3 words ("-" is punctuation) in "other";
    // dialogue 5, action 3.
    expect(scene.dialogue.words).toBe(5);
    expect(scene.action.words).toBe(3);
    expect(scene.other.words).toBe(3);
    // (5 + 3 + 3) / 200 wpm * 60 = 3.3s
    expect(scene.seconds).toBeCloseTo(3.3);
    expect(result.totalSeconds).toBeCloseTo(3.3);
  });

  it('times pure-Chinese text per character', () => {
    const result = computeReadTime(
      doc(block('sceneHeading', '室内 房间 白天'), block('dialogue', '你好世界')),
      { cjkCharsPerMinute: 200, wordsPerMinute: 200 },
    );
    // Heading 6 chars + dialogue 4 chars = 10 chars at 200/min = 3s.
    expect(result.scenes[0].dialogue.cjkChars).toBe(4);
    expect(result.scenes[0].other.cjkChars).toBe(6);
    expect(result.totalSeconds).toBeCloseTo(3);
  });

  it('excludes character cues and parentheticals from the spoken count', () => {
    const result = computeReadTime(
      doc(
        block('sceneHeading', 'INT. ROOM - DAY'),
        block('character', 'JOHN'), // a cue — not spoken
        block('parenthetical', 'quietly'), // a direction — not spoken
        block('dialogue', 'hello there'),
      ),
      rates,
    );
    expect(result.scenes[0].dialogue.words).toBe(2);
    expect(result.totals.dialogue.words).toBe(2);
    // Only the heading's words remain in "other" ("INT. ROOM - DAY" = 3).
    expect(result.totals.other.words).toBe(3);
  });

  it('counts only the dialogue cells of a dual dialogue', () => {
    const dual: JSONContent = {
      type: 'dualDialogue',
      content: [
        {
          type: 'dualDialogueColumn',
          content: [
            block('character', 'ANNA'),
            block('dialogue', 'left side words'),
            block('parenthetical', 'whispering'),
          ],
        },
        {
          type: 'dualDialogueColumn',
          content: [block('character', 'BOB'), block('dialogue', 'right side here')],
        },
      ],
    };
    const result = computeReadTime(doc(block('sceneHeading', 'INT. ROOM - DAY'), dual), rates);
    // "left side words" (3) + "right side here" (3); cues and the
    // parenthetical are not spoken.
    expect(result.scenes[0].dialogue.words).toBe(6);
    expect(result.totals.dialogue.words).toBe(6);
  });

  it('opens a new scene per heading and keeps the preamble separate', () => {
    const result = computeReadTime(
      doc(
        block('action', 'cold open action words'), // before any heading → preamble
        block('sceneHeading', 'INT. ONE - DAY'),
        block('dialogue', 'first scene line'),
        block('sceneHeading', 'INT. TWO - NIGHT'),
        block('dialogue', 'second scene line'),
      ),
      rates,
    );
    expect(result.scenes).toHaveLength(2);
    expect(result.scenes[0].heading).toBe('INT. ONE - DAY');
    expect(result.scenes[0].dialogue.words).toBe(3);
    expect(result.scenes[1].dialogue.words).toBe(3);
    // Preamble holds the cold-open action: 4 words at 200wpm = 1.2s.
    expect(result.preambleSeconds).toBeCloseTo(1.2);
    expect(result.totalSeconds).toBeCloseTo(result.preambleSeconds + result.scenes[0].seconds + result.scenes[1].seconds);
  });

  it('skips the title page, sections and notes entirely', () => {
    const result = computeReadTime(
      doc(
        { type: 'titlePage', content: [text('MY SCRIPT TITLE')] },
        block('section', 'Draft 2'),
        block('note', 'remember this'),
        block('sceneHeading', 'INT. ROOM - DAY'),
        block('dialogue', 'spoken words'),
      ),
      rates,
    );
    expect(result.totals.dialogue.words).toBe(2);
    expect(result.totals.other.words).toBe(3); // the heading only
  });

  it('returns zeros for an empty document', () => {
    const result = computeReadTime(doc(), rates);
    expect(result.totalSeconds).toBe(0);
    expect(result.scenes).toHaveLength(0);
  });
});
