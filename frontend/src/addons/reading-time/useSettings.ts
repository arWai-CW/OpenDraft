/**
 * React binding for the reading-time settings: local state seeded from
 * localStorage, kept in step when another surface saves or forgets them.
 */
import { useEffect, useState } from 'react';
import {
  loadReadingTimeSettings,
  subscribeReadingTimeSettings,
  type ReadingTimeSettings,
} from './settings';

export function useReadingTimeSettings(): ReadingTimeSettings {
  const [settings, setSettings] = useState<ReadingTimeSettings>(() => loadReadingTimeSettings());
  useEffect(() => subscribeReadingTimeSettings(() => setSettings(loadReadingTimeSettings())), []);
  return settings;
}
