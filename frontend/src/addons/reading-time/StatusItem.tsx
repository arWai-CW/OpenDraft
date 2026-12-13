/**
 * The status-bar line: the script's total read-aloud time. Reads the
 * settled document (typing pause, not every keystroke) and the add-on's
 * rates, so a settings change re-renders it without an edit.
 */
import type { Editor } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import { PLUGIN_PANEL_OPEN_EVENT } from '../../components/PluginPanelTabs';
import { formatRuntime } from '../../utils/scriptTiming';
import { useScriptReadTime } from './useScriptReadTime';

export const READING_TIME_PANEL_ID = 'reading-time-panel';

export default function ReadingTimeStatusItem({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation('addons');
  const readTime = useScriptReadTime(editor);

  if (!readTime || readTime.totalSeconds <= 0) return null;

  return (
    <button
      type="button"
      className="status-item status-reading-time"
      title={t('readingTime.status.title')}
      onClick={() =>
        document.dispatchEvent(
          new CustomEvent(PLUGIN_PANEL_OPEN_EVENT, { detail: { panelId: READING_TIME_PANEL_ID } }),
        )
      }
    >
      {t('readingTime.status.label', { time: formatRuntime(readTime.totalSeconds) })}
    </button>
  );
}
