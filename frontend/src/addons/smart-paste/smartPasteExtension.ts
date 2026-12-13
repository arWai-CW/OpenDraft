/**
 * Smart Paste: route a plain-text paste through the Fountain parser when the
 * clipboard plainly holds a screenplay fragment.
 *
 * The manual command exists already — Mod-Shift-V, "Paste as Fountain" — but
 * it only helps the writer who knows it is there. This extension watches
 * plain-text pastes: when detectScreenplayText is confident the text is
 * screenplay structure (scene headings, cue/dialogue pairs, Fountain's
 * forcing characters), the paste becomes real screenplay elements instead of
 * one undifferentiated block. Anything uncertain falls through to the
 * ordinary paste untouched.
 *
 * Only the plain-text flavour is read: a paste carrying HTML already went
 * through the source app's own structure, and re-reading its text as Fountain
 * would guess against evidence. The whole insert is one undoable transaction,
 * exactly like a manual Paste as Fountain.
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { planFountainInsert } from '../../utils/pasteFountain';
import { detectScreenplayText } from './detect';
import { loadSettings } from './settings';

export const SmartPaste = Extension.create({
  name: 'smartPaste',

  // Above pasteFormatting: the retype-to-destination transform must not see
  // these blocks at all — the Fountain parse is the point, and flattening the
  // elements it produced into the destination type would undo it. ProseMirror
  // resolves props in plugin order, and extensions add theirs in order, so a
  // higher priority puts this first.
  priority: 1100,

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('smartPaste'),
        props: {
          handlePaste(_view, event) {
            if (!loadSettings().autoDetect) return false;
            const clipboard = event.clipboardData;
            if (!clipboard) return false;
            // HTML and files have their own handlers and their own structure.
            if (clipboard.types.some((type) => type !== 'text/plain')) return false;
            const text = clipboard.getData('text/plain');
            if (!text) return false;
            if (detectScreenplayText(text).kind !== 'screenplay') return false;

            // Inline means the parse found no structure — but inline is only
            // planned for single-line input, and detection already requires
            // several lines, so in practice blocks are what lands.
            const plan = planFountainInsert(text);
            if (!plan) return false;

            event.preventDefault();
            const { selection } = editor.state;
            const at = { from: selection.from, to: selection.to };
            const content = plan.inline && selection.$from.parent.isTextblock ? plan.inline : plan.blocks;
            editor.chain().focus().insertContentAt(at, content).run();
            return true;
          },
        },
      }),
    ];
  },
});
