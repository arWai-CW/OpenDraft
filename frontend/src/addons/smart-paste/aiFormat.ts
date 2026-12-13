/**
 * AI Format: a manual command that sends loosely-structured text — chat
 * drafts, voice-script notes, pasted prose — through the model configured in
 * AI Assistant settings and inserts the result as screenplay elements.
 *
 * The command prefers the current selection and falls back to the clipboard,
 * so "select, then format" and "copy, then format" both work. The model
 * answers with a JSON array of typed elements; text it cannot classify lands
 * as Action rather than being dropped, and dialogue without an identifiable
 * speaker stays a dialogue block with no character cue — the writer names it
 * afterwards.
 *
 * Credentials and endpoint are the assistant's own settings: this module
 * reads them, never stores them, and never runs on its own.
 */
import type { Editor, JSONContent } from '@tiptap/react';
import { callModel } from '../ai-assistant/client';
import { loadSettings as loadAssistantSettings } from '../ai-assistant/settingsStore';
import { readClipboardText } from '../../utils/clipboardCommands';
import { showToast } from '../../components/Toast';
import { t } from '../../i18n';

/** Model-facing type names mapped onto editor node names. */
const NODE_TYPES: Record<string, string> = {
  'scene-heading': 'sceneHeading',
  'scene_heading': 'sceneHeading',
  'sceneheading': 'sceneHeading',
  'sceneHeading': 'sceneHeading',
  action: 'action',
  character: 'character',
  cue: 'character',
  dialogue: 'dialogue',
  parenthetical: 'parenthetical',
  transition: 'transition',
  general: 'general',
  lyrics: 'lyrics',
};

const SYSTEM_PROMPT = `You convert loosely-structured text (chat logs, voice-script drafts, notes, prose) into screenplay elements for a screenwriting app.

Reply with ONLY a JSON array — no markdown fences, no commentary. Each item is {"type":"...","text":"..."} where type is one of:
- "scene-heading": INT./EXT. location - TIME when a place or time is established; otherwise describe the setting as "action"
- "character": a speaker's cue, uppercase, on its own item immediately before their dialogue; a trailing parenthetical like (V.O.) or (O.S.) stays in the text
- "dialogue": spoken lines
- "parenthetical": a short tone/action note ((whispering), (beat)) attached to nearby dialogue
- "action": description of events, setting, movement, and sound effects
- "transition": CUT TO:, FADE OUT., etc.
- "general": any other block that fits none of the above
- "lyrics": song lyrics

Rules:
- Preserve the original language exactly; never translate.
- Dialogue with no identifiable speaker: emit {"type":"dialogue","text":"..."} with NO preceding "character" item. Never invent names.
- Parentheses describing a voice tone or small action near dialogue → "parenthetical"; describing sound effects or standalone events → "action".
- Production markers such as 【…開始】/【…終了】 or 【clip name】 brackets → omit entirely.
- Keep meaningful line breaks inside "text" as \\n.
- If the text is not script-like at all, return it as "action" items.`;

export interface AiElement {
  type: string;
  text: string;
}

/** Pull the JSON array out of a model reply that may wrap it in fences or prose. */
export function extractElements(raw: string): AiElement[] | null {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    const out: AiElement[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const type = typeof record.type === 'string' ? record.type : '';
      const elementText = typeof record.text === 'string' ? record.text : '';
      if (type && elementText.trim()) out.push({ type, text: elementText });
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

function inlineContent(text: string): JSONContent[] {
  const parts = text.split('\n');
  const content: JSONContent[] = [];
  parts.forEach((part, index) => {
    if (index > 0) content.push({ type: 'hardBreak' });
    if (part) content.push({ type: 'text', text: part });
  });
  return content;
}

export function elementToNode(element: AiElement): JSONContent {
  const rawType = element.type.trim().toLowerCase();
  const type = NODE_TYPES[rawType] ?? NODE_TYPES[element.type.trim()] ?? 'action';
  let text = element.text;
  const attrs: Record<string, unknown> = {};
  if (type === 'character') {
    // "MARY (V.O.)" → cue "MARY" with the extension attribute the editor
    // already knows how to render.
    const match = text.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
    if (match) {
      text = match[1].trim();
      attrs.extension = match[2].trim();
    }
  }
  const content = inlineContent(text);
  return Object.keys(attrs).length > 0 ? { type, attrs, content } : { type, content };
}

function selectionText(editor: Editor): string {
  const { from, to } = editor.state.selection;
  if (from === to) return '';
  return editor.state.doc.textBetween(from, to, '\n', '\n').trim();
}

/**
 * Run the AI Format command against the editor's selection, or the clipboard
 * when nothing is selected. All failures surface as toasts; the writer's
 * document is only touched after the model answers with usable elements.
 */
export async function aiFormatPaste(editor: Editor): Promise<void> {
  let text = selectionText(editor);
  if (!text) {
    const clip = await readClipboardText();
    text = clip.text?.trim() ?? '';
  }
  if (!text) {
    showToast(t('addons:smartPaste.aiFormat.empty'), 'info');
    return;
  }

  const settings = loadAssistantSettings();
  if (settings.provider === 'gemini' && !settings.apiKey.trim()) {
    showToast(t('addons:smartPaste.aiFormat.needsApiKey'), 'error');
    return;
  }

  showToast(t('addons:smartPaste.aiFormat.working'), 'info');
  try {
    const reply = await callModel(settings, [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: text },
    ]);
    const elements = extractElements(reply.content);
    if (!elements) {
      showToast(t('addons:smartPaste.aiFormat.failed', { message: t('addons:smartPaste.aiFormat.badReply') }), 'error');
      return;
    }
    const nodes = elements.map(elementToNode);
    const { selection } = editor.state;
    editor.chain().focus().insertContentAt({ from: selection.from, to: selection.to }, nodes).run();
    showToast(t('addons:smartPaste.aiFormat.done'), 'success');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    showToast(t('addons:smartPaste.aiFormat.failed', { message }), 'error');
  }
}
