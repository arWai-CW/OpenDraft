/**
 * Reading-time settings — the two read-aloud rates, kept on this device only.
 * Same storage shape as the other add-ons: one namespaced localStorage key,
 * every read and write defensive so a corrupt or absent value falls back to
 * the defaults.
 */
import { DEFAULT_READING_RATES, type ReadingRates } from './utils';

export const READING_TIME_SETTINGS_KEY = 'opendraft:addon:reading-time';

export interface ReadingTimeSettings extends ReadingRates {}

export const DEFAULT_READING_TIME_SETTINGS: ReadingTimeSettings = { ...DEFAULT_READING_RATES };

/** A rate the estimate can divide by: finite and positive. */
function validRate(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function loadReadingTimeSettings(): ReadingTimeSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_READING_TIME_SETTINGS };
  try {
    const raw = localStorage.getItem(READING_TIME_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_READING_TIME_SETTINGS };
    const saved = JSON.parse(raw) as Partial<ReadingTimeSettings>;
    return {
      cjkCharsPerMinute: validRate(saved.cjkCharsPerMinute, DEFAULT_READING_TIME_SETTINGS.cjkCharsPerMinute),
      wordsPerMinute: validRate(saved.wordsPerMinute, DEFAULT_READING_TIME_SETTINGS.wordsPerMinute),
    };
  } catch {
    return { ...DEFAULT_READING_TIME_SETTINGS };
  }
}

/**
 * Whether a candidate passes the same checks load applies, so the settings
 * form can keep the dialog open on bad input instead of writing it.
 */
export function isValidReadingTimeSettings(settings: ReadingTimeSettings): boolean {
  return (
    Number.isFinite(settings.cjkCharsPerMinute) && settings.cjkCharsPerMinute > 0 &&
    Number.isFinite(settings.wordsPerMinute) && settings.wordsPerMinute > 0
  );
}

export function saveReadingTimeSettings(settings: ReadingTimeSettings): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(READING_TIME_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or unavailable — the add-on keeps running on defaults.
  }
  notifySettingsListeners();
}

/** Deleting the saved settings restores the defaults. */
export function forgetReadingTimeSettings(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(READING_TIME_SETTINGS_KEY);
  } catch {
    // ignore
  }
  notifySettingsListeners();
}

// ── Live updates ─────────────────────────────────────────────────────
// Status items subscribe so a rate change in the settings dialog re-renders
// the estimate without waiting for the next edit.

type SettingsListener = () => void;
const settingsListeners = new Set<SettingsListener>();

function notifySettingsListeners(): void {
  for (const listener of settingsListeners) listener();
}

export function subscribeReadingTimeSettings(listener: SettingsListener): () => void {
  settingsListeners.add(listener);
  return () => { settingsListeners.delete(listener); };
}
