/**
 * Smart Paste: an opt-in add-on, on by default because nothing it handles
 * leaves the device. Pasting plain text that is plainly a screenplay fragment
 * — scene headings, cue/dialogue pairs, Fountain markup — inserts real
 * screenplay elements instead of one block of Action, without the writer
 * having to know about Mod-Shift-V.
 *
 * Everything the app sees of it is declared here: one editor extension, one
 * settings checkbox. Turning the add-on off removes both.
 */
import type { OpenDraftPlugin } from '../../plugins/registry';
import { t } from '../../i18n';
import { SmartPaste } from './smartPasteExtension';
import { forgetSettings } from './settings';

const smartPaste: OpenDraftPlugin = {
  id: 'smart-paste',
  version: '1.0.0',
  optIn: true,
  // On by default: it makes no network requests and stores no keys, so the
  // writer's consent is the default the registry may apply. The checkbox in
  // its settings turns the detection itself off without disabling the add-on.
  defaultEnabled: true,
  get name() { return t('addons:smartPaste.plugin.name'); },
  get description() { return t('addons:smartPaste.plugin.description'); },
  get privacy() { return t('addons:smartPaste.plugin.privacy'); },
  // No settings form of its own: an add-on that declares settings never
  // starts on its own (the registry leaves it "suggested" until the writer
  // enables it), and smart paste is only useful when it is on from the
  // start. Detection stays on; turning the add-on off is the off switch,
  // and Mod-Shift-V always pastes without it.
  staysOnDevice: true,
  onDeactivate: ({ forgetSettings: forget }) => {
    if (forget) forgetSettings();
  },
  editorExtensions: [SmartPaste],
};

export default smartPaste;
