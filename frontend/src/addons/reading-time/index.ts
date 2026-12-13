/**
 * Reading Time: an opt-in add-on that estimates how long the script takes to
 * read aloud — the number a table read, a podcast recording or an
 * audio-first draft actually runs on. It is a different measure from the
 * status bar's running-time line, which counts printed pages as film time.
 *
 * Everything the app sees of it is declared here: a status-bar line, a
 * right-sidebar panel with the breakdown, a Tools menu item and the two
 * rates in Settings → Add-ons. Counting happens on the device, in
 * utils.ts — no text ever leaves it.
 */
import { createElement } from 'react';
import { FaClock } from 'react-icons/fa';
import type { OpenDraftPlugin } from '../../plugins/registry';
import { PLUGIN_PANEL_OPEN_EVENT } from '../../components/PluginPanelTabs';
import { t } from '../../i18n';
import ReadTimePanel from './ReadTimePanel';
import ReadingTimeSettingsForm from './SettingsForm';
import ReadingTimeStatusItem, { READING_TIME_PANEL_ID } from './StatusItem';
import { forgetReadingTimeSettings } from './settings';

const readingTime: OpenDraftPlugin = {
  id: 'reading-time',
  version: '1.0.0',
  optIn: true,
  // On by default once enabled: it computes a number from text already on
  // the device and stores only two rates in localStorage.
  defaultEnabled: true,
  get name() { return t('addons:readingTime.plugin.name'); },
  get description() { return t('addons:readingTime.plugin.description'); },
  get privacy() { return t('addons:readingTime.plugin.privacy'); },
  staysOnDevice: true,
  settings: ReadingTimeSettingsForm,
  onDeactivate: ({ forgetSettings: forget }) => {
    if (forget) forgetReadingTimeSettings();
  },
  panels: [
    { id: READING_TIME_PANEL_ID, slot: 'right-sidebar', get label() { return t('addons:readingTime.plugin.name'); }, component: ReadTimePanel },
    { id: 'reading-time-status', slot: 'status-bar', get label() { return t('addons:readingTime.plugin.name'); }, component: ReadingTimeStatusItem },
  ],
  menuItems: [{
    id: 'reading-time-open',
    section: 'Tools',
    get label() { return t('addons:readingTime.plugin.menu'); },
    icon: createElement(FaClock),
    order: 10,
    disabled: ({ editor }) => !editor,
    action: () => document.dispatchEvent(new CustomEvent(PLUGIN_PANEL_OPEN_EVENT, { detail: { panelId: READING_TIME_PANEL_ID } })),
  }],
};

export default readingTime;
