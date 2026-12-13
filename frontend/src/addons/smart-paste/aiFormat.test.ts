import { describe, expect, it } from 'vitest';
import { elementToNode, extractElements } from './aiFormat';

describe('extractElements', () => {
  it('parses a bare JSON array', () => {
    const out = extractElements('[{"type":"action","text":"INT. CAFE - DAY"}]');
    expect(out).toEqual([{ type: 'action', text: 'INT. CAFE - DAY' }]);
  });

  it('parses an array wrapped in a json code fence', () => {
    const out = extractElements('```json\n[{"type":"dialogue","text":"hi"}]\n```');
    expect(out).toEqual([{ type: 'dialogue', text: 'hi' }]);
  });

  it('finds the array inside surrounding prose', () => {
    const out = extractElements('Sure! Here is the result: [{"type":"action","text":"x"}] Hope that helps.');
    expect(out).toEqual([{ type: 'action', text: 'x' }]);
  });

  it('drops items without type or text and returns null when nothing usable remains', () => {
    expect(extractElements('[{"type":"","text":"x"},{"type":"action","text":"  "}]')).toBeNull();
    expect(extractElements('[{"type":"action","text":"x"},{"type":"","text":""}]')).toEqual([
      { type: 'action', text: 'x' },
    ]);
  });

  it('returns null on non-JSON replies', () => {
    expect(extractElements('I cannot do that.')).toBeNull();
    expect(extractElements('{"type":"action"}')).toBeNull();
    expect(extractElements('')).toBeNull();
  });
});

describe('elementToNode', () => {
  it('maps screenplay type names onto editor node names', () => {
    expect(elementToNode({ type: 'scene-heading', text: 'INT. CAFE - DAY' })).toEqual({
      type: 'sceneHeading',
      content: [{ type: 'text', text: 'INT. CAFE - DAY' }],
    });
    expect(elementToNode({ type: 'dialogue', text: 'hello' }).type).toBe('dialogue');
    expect(elementToNode({ type: 'parenthetical', text: '(whisper)' }).type).toBe('parenthetical');
  });

  it('falls back to action for unknown types', () => {
    expect(elementToNode({ type: 'sound-effect', text: 'door creaks' }).type).toBe('action');
  });

  it('splits multi-line text into hardBreak nodes', () => {
    expect(elementToNode({ type: 'action', text: 'line one\nline two' }).content).toEqual([
      { type: 'text', text: 'line one' },
      { type: 'hardBreak' },
      { type: 'text', text: 'line two' },
    ]);
  });

  it('moves a trailing parenthetical on a character cue into the extension attr', () => {
    expect(elementToNode({ type: 'character', text: 'MARY (V.O.)' })).toEqual({
      type: 'character',
      attrs: { extension: 'V.O.' },
      content: [{ type: 'text', text: 'MARY' }],
    });
  });

  it('keeps a character cue without a parenthetical plain', () => {
    expect(elementToNode({ type: 'character', text: 'JOHN' })).toEqual({
      type: 'character',
      content: [{ type: 'text', text: 'JOHN' }],
    });
  });
});
