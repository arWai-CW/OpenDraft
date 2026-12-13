/** Device-only preferences. Never included in scripts or collaboration. */
export interface SmartPasteSettings {
  /** Auto-detect screenplay structure in plain-text pastes. */
  autoDetect: boolean;
}

const KEY = 'opendraft:addon:smart-paste';

export const DEFAULT_SETTINGS: SmartPasteSettings = { autoDetect: true };

export function loadSettings(): SmartPasteSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { autoDetect: saved.autoDetect !== false };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: SmartPasteSettings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

export function forgetSettings(): void {
  try {
    localStorage.removeItem(KEY);
  } catch (err) {
    console.warn('[smart-paste] could not delete settings', err);
  }
}
