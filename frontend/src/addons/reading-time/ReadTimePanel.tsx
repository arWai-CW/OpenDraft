/**
 * The add-on's right-sidebar panel: the read-aloud estimate broken down.
 *
 * The total is the same number the status-bar line shows; below it the time
 * is split into what is being read — dialogue, action and everything else a
 * reader voices (scene headings, transitions) — then each scene's own
 * estimate. Character cues and parentheticals are never counted, so the
 * total is what a table read actually takes.
 */
import type { Editor } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import { formatRuntime, formatSceneDuration } from '../../utils/scriptTiming';
import { useReadingTimeSettings } from './useSettings';
import { useScriptReadTime } from './useScriptReadTime';
import { countsToSeconds } from './utils';
import './ReadTimePanel.css';

export default function ReadTimePanel({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation('addons');
  const rates = useReadingTimeSettings();
  const readTime = useScriptReadTime(editor);

  if (!readTime) return <p className="reading-time-empty">{t('readingTime.panel.empty')}</p>;

  const categories = [
    { key: 'dialogue', label: t('readingTime.panel.dialogue'), counts: readTime.totals.dialogue },
    { key: 'action', label: t('readingTime.panel.action'), counts: readTime.totals.action },
    { key: 'other', label: t('readingTime.panel.other'), counts: readTime.totals.other },
  ];

  return (
    <div className="reading-time-panel">
      <div className="reading-time-total">
        <span className="reading-time-total-label">{t('readingTime.panel.total')}</span>
        <span className="reading-time-total-value">{formatRuntime(readTime.totalSeconds)}</span>
      </div>

      <h3 className="reading-time-heading">{t('readingTime.panel.breakdown')}</h3>
      <ul className="reading-time-categories">
        {categories.map(({ key, label, counts }) => {
          const seconds = countsToSeconds(counts, rates);
          return (
            <li key={key}>
              <span>{label}</span>
              <span>{formatRuntime(seconds)}</span>
            </li>
          );
        })}
        {readTime.preambleSeconds > 0 && (
          <li>
            <span>{t('readingTime.panel.preamble')}</span>
            <span>{formatRuntime(readTime.preambleSeconds)}</span>
          </li>
        )}
      </ul>

      {readTime.scenes.length > 0 && (
        <>
          <h3 className="reading-time-heading">{t('readingTime.panel.scenes')}</h3>
          <ol className="reading-time-scenes">
            {readTime.scenes.map((scene) => (
              <li key={scene.sceneIndex}>
                <span className="reading-time-scene-heading">
                  {scene.heading || t('readingTime.panel.sceneFallback', { index: scene.sceneIndex + 1 })}
                </span>
                <span className="reading-time-scene-time">{formatSceneDuration(scene.seconds)}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      <p className="reading-time-rates">
        {t('readingTime.panel.rates', {
          cjk: rates.cjkCharsPerMinute,
          wpm: rates.wordsPerMinute,
        })}
      </p>
      <p className="reading-time-hint">{t('readingTime.panel.settingsHint')}</p>
    </div>
  );
}
