/**
 * Smart Paste: an opt-in add-on, on by default because its detection makes
 * no network requests. Pasting plain text that is plainly a screenplay
 * fragment — scene headings, cue/dialogue pairs, Fountain markup — inserts
 * real screenplay elements instead of one block of Action, without the
 * writer having to know about Mod-Shift-V. The Edit-menu "Format with AI"
 * command is the one part that leaves the device: it sends the selected or
 * copied text to the model configured in AI Assistant settings.
 *
 * Everything the app sees of it is declared here: one editor extension and
 * one menu item. Turning the add-on off removes both.
 */
import type { OpenDraftPlugin } from '../../plugins/registry';
import { t } from '../../i18n';
import { SmartPaste } from './smartPasteExtension';
import { aiFormatPaste } from './aiFormat';
import { forgetSettings } from './settings';

const smartPaste: OpenDraftPlugin = {
  id: 'smart-paste',
  version: '1.0.0',
  optIn: true,
  // On by default: paste detection stores nothing and the only network path
  // is the explicit AI Format menu command, which uses the model the writer
  // already configured for AI Assistant. The privacy line says so.
  // Mod-Shift-V always pastes without it.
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
  menuItems: [
    {
      id: 'smart-paste-ai-format',
      section: 'Edit',
      get label() { return t('addons:smartPaste.aiFormat.label'); },
      disabled: (ctx) => !ctx.editor,
      action: (ctx) => {
        if (ctx.editor) void aiFormatPaste(ctx.editor);
      },
    },
  ],
};

export default smartPaste;
