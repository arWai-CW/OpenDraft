import { describe, it, expect } from 'vitest';
import { detectScreenplayText, firstSceneHeading } from './detect';
import { planFountainInsert } from '../../utils/pasteFountain';

const SCREENPLAY = `INT. COFFEE SHOP - DAY

JANE
I can't believe you said that.

MARK
(defensive)
Someone had to.

EXT. STREET - NIGHT

They walk in silence.

CUT TO:
`;

describe('detectScreenplayText', () => {
  it('detects headings plus cue/dialogue pairs', () => {
    expect(detectScreenplayText(SCREENPLAY).kind).toBe('screenplay');
  });

  it('detects Fountain forcing characters on their own', () => {
    expect(detectScreenplayText('!He runs.\nShe watches.').kind).toBe('screenplay');
    expect(detectScreenplayText('CUT TO:\n\nThe end.').kind).toBe('screenplay');
  });

  it('formats single lines when they are marked up, but not plain prose', () => {
    expect(detectScreenplayText('INT. COFFEE SHOP - DAY').kind).toBe('screenplay');
    expect(detectScreenplayText('!Across the yard').kind).toBe('screenplay');
    expect(detectScreenplayText('Across the yard').kind).toBe('plain');
  });

  it('refuses ordinary prose with no screenplay signals', () => {
    const prose = `He was late. important, she reminded herself, did not mean urgent.

They kept walking for another hour, saying nothing.`;
    expect(detectScreenplayText(prose).kind).toBe('plain');
  });

  it('refuses prose that mentions INT. once', () => {
    const prose = `The book opens INT. a coffee shop and never leaves it.

I could not put it down.`;
    expect(detectScreenplayText(prose).kind).toBe('plain');
  });

  it('detects a title page block', () => {
    const text = `Title: The Example
Credit: Written by
Author: Jane Writer

INT. COFFEE SHOP - DAY`;
    expect(detectScreenplayText(text).kind).toBe('screenplay');
  });

  it('detects two cue pairs without any heading', () => {
    const text = `JANE
I can't believe you said that.

MARK
Someone had to.

JANE
You always do this.`;
    expect(detectScreenplayText(text).kind).toBe('screenplay');
  });

  it('reads the first scene heading for debugging', () => {
    expect(firstSceneHeading(SCREENPLAY)).toBe('INT.');
  });
});

describe('detected pastes plan as blocks', () => {
  it('a screenplay fragment parses into elements, not one action block', () => {
    const plan = planFountainInsert(SCREENPLAY);
    expect(plan).not.toBeNull();
    expect(plan!.inline).toBeUndefined();
    expect(plan!.blocks.length).toBeGreaterThan(3);
    expect(plan!.blocks[0].type).toBe('sceneHeading');
  });
});
