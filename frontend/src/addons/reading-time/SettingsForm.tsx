import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PluginSettingsProps } from '../../plugins/registry';
import {
  isValidReadingTimeSettings,
  loadReadingTimeSettings,
  saveReadingTimeSettings,
} from './settings';

/**
 * The add-on's settings: the two read-aloud rates. Saving writes localStorage
 * and notifies the status item and details panel so the estimate updates
 * without waiting for the next edit.
 */
export default function ReadingTimeSettingsForm({ registerSave }: PluginSettingsProps) {
  const { t } = useTranslation('addons');
  const [settings, setSettings] = useState(() => loadReadingTimeSettings());
  const [error, setError] = useState('');

  useEffect(() => {
    registerSave(() => {
      if (!isValidReadingTimeSettings(settings)) {
        setError(t('readingTime.settings.invalid'));
        return false;
      }
      try {
        saveReadingTimeSettings(settings);
        return true;
      } catch (err) {
        setError(t('readingTime.settings.saveFailed', { error: String(err) }));
        return false;
      }
    });
  }, [settings, registerSave, t]);

  const numberField = (
    key: 'cjkCharsPerMinute' | 'wordsPerMinute',
    label: string,
    hint: string,
  ) => (
    <div style={{ marginTop: 12 }}>
      <label style={{ display: 'block' }}>
        {label}{' '}
        <input
          type="number"
          min={1}
          step={5}
          value={settings[key]}
          onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
        />
      </label>
      <p style={{ opacity: 0.75 }}>{hint}</p>
    </div>
  );

  return (
    <div>
      {numberField(
        'cjkCharsPerMinute',
        t('readingTime.settings.cjkCharsPerMinute'),
        t('readingTime.settings.cjkCharsPerMinuteHint'),
      )}
      {numberField(
        'wordsPerMinute',
        t('readingTime.settings.wordsPerMinute'),
        t('readingTime.settings.wordsPerMinuteHint'),
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
