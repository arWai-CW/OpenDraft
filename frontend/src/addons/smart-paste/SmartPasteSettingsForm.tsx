/**
 * Settings for Smart Paste — one checkbox.
 *
 * Follows the shared add-on settings contract: `registerSave` hands core the
 * function that stores the form when the writer presses Turn On or Save, and
 * returning false keeps the dialog open.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PluginSettingsProps } from '../../plugins/registry';
import { loadSettings, saveSettings } from './settings';

const SmartPasteSettingsForm: React.FC<PluginSettingsProps> = ({ registerSave }) => {
  const { t } = useTranslation('addons');
  const [autoDetect, setAutoDetect] = useState(() => loadSettings().autoDetect);

  useEffect(() => {
    registerSave(() => {
      saveSettings({ autoDetect });
      return true;
    });
  }, [autoDetect, registerSave]);

  return (
    <div className="smart-paste-settings">
      <label style={{ display: 'block' }}>
        <input
          type="checkbox"
          checked={autoDetect}
          onChange={(event) => setAutoDetect(event.target.checked)}
        />{' '}
        {t('smartPaste.settings.autoDetect')}
      </label>
      <p>{t('smartPaste.settings.hint')}</p>
    </div>
  );
};

export default SmartPasteSettingsForm;
