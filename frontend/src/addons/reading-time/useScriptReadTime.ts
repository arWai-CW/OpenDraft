/**
 * The read-aloud estimate for the open script, recomputed once typing pauses
 * (useSettledEditorDoc's debounce) and whenever the add-on's rates change.
 * Shared by the status-bar line and the details panel so both show the same
 * number.
 */
import type { Editor, JSONContent } from '@tiptap/react';
import { useMemo } from 'react';
import { docJSON, useSettledEditorDoc } from '../../hooks/useEditorTransactions';
import { useReadingTimeSettings } from './useSettings';
import { computeReadTime, type ScriptReadTime } from './utils';

export function useScriptReadTime(editor: Editor | null): ScriptReadTime | null {
  const rates = useReadingTimeSettings();
  const doc = useSettledEditorDoc(editor);
  const json = useMemo(() => (doc ? (docJSON(doc) as JSONContent) : null), [doc]);
  return useMemo(() => {
    if (!json) return null;
    try {
      return computeReadTime(json, rates);
    } catch (err) {
      console.warn('[ReadingTime] estimate failed', err);
      return null;
    }
  }, [json, rates]);
}
