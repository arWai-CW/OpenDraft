/**
 * The small language-model client the assistant panel uses.
 *
 * Three dialects, one message shape:
 *
 * - **Ollama** (`/api/chat`) takes native tools. Models that support tool calls
 *   return them in `message.tool_calls`; the assistant and tool messages are
 *   passed back as they came.
 * - **OpenAI-compatible** (`/v1/chat/completions`) covers Unsloth Studio
 *   (`http://localhost:8080/v1`), LM Studio, llama.cpp and any hosted endpoint.
 *   It sends the tools natively when the server accepts them (Unsloth Studio
 *   does). Servers that reject `tools` are retried without them, and the model
 *   answers with `{"tool":"script.insertDialogue","args":{...}}` instead.
 * - **Gemini** (`/v1beta/models/{model}:generateContent`) is Google's API. It
 *   takes `functionDeclarations` rather than `tools` and answers with
 *   `functionCall` parts; the same JSON fallback covers a model that refuses
 *   them. The API key goes in `x-goog-api-key`, never in the URL.
 *
 * Nothing here knows about the editor or React. It sends messages, returns a
 * normalized reply, and turns a model's JSON into tool calls.
 */
import type { ToolDefinition } from './commands/types';
import { isTauri } from '../../services/platform';
import { t } from '../../i18n';

export type AiProviderKind = 'ollama' | 'openai' | 'gemini';

export interface AiSettings {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Present on an assistant message that called tools, in the normalized shape. */
  tool_calls?: unknown;
  /** Present on an Ollama tool result. */
  tool_name?: string;
}

export interface AiToolCall {
  /** Sanitized tool name or command id, as the model wrote it. */
  name: string;
  args: Record<string, unknown>;
}

export interface AiReply {
  content: string;
  toolCalls: AiToolCall[];
  /** The assistant message to append to the conversation when the provider replays it. */
  assistantMessage: AiChatMessage;
}

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
export const DEFAULT_UNSLOTH_URL = 'http://localhost:8080/v1';
export const DEFAULT_OPENAI_URL = 'http://localhost:1234/v1';
export const DEFAULT_GEMINI_URL = 'https://generativelanguage.googleapis.com';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function endpoint(settings: AiSettings): string {
  const base = normalizeBaseUrl(settings.baseUrl);
  return settings.provider === 'ollama'
    ? `${base}/api/chat`
    : `${base}/chat/completions`;
}

export function isLocalHost(raw: string): boolean {
  try {
    const host = new URL(raw).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return true;
  }
}

export function describeNetworkError(settings: AiSettings, err: unknown): string {
  const base = normalizeBaseUrl(settings.baseUrl);
  const message = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    // The desktop localhost-only rule guards plain-http LAN servers; Gemini
    // is https to Google's own endpoint, so that message would mislead.
    if (isTauri() && settings.provider !== 'gemini' && !isLocalHost(base)) {
      return t('addons:assistant.error.unreachableDesktop', { base });
    }
    return t('addons:assistant.error.unreachable', { base });
  }
  return t('addons:assistant.error.model', { message });
}

async function readError(response: Response): Promise<string> {
  let body = '';
  try {
    body = (await response.text()).slice(0, 400);
  } catch {
    // The status alone still says something useful.
  }
  return `HTTP ${response.status}${body ? `: ${body}` : ''}`;
}

/** A readable error; 401/403 get the one instruction that fixes them. */
async function httpError(response: Response): Promise<Error> {
  if (response.status === 401 || response.status === 403) {
    return new Error(t('addons:assistant.error.apiKeyRequired'));
  }
  return new Error(await readError(response));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function parseArguments(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      return asRecord(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return asRecord(value);
}

/** Normalize an Ollama tool_calls list. Exported for tests. */
export function ollamaToolCalls(raw: unknown): AiToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: AiToolCall[] = [];
  for (const entry of raw) {
    const fn = asRecord(asRecord(entry).function);
    const name = typeof fn.name === 'string' ? fn.name : '';
    if (!name) continue;
    calls.push({ name, args: parseArguments(fn.arguments) });
  }
  return calls;
}

/** Normalize an OpenAI-compatible tool_calls list. Exported for tests. */
export function openaiToolCalls(raw: unknown): AiToolCall[] {
  return ollamaToolCalls(raw);
}

async function callOllama(
  settings: AiSettings,
  messages: AiChatMessage[],
  tools: ToolDefinition[],
): Promise<AiReply> {
  const body: Record<string, unknown> = {
    model: settings.model,
    messages,
    stream: false,
    options: { temperature: 0.3, num_predict: 1200 },
  };
  if (tools.length > 0) body.tools = tools;
  let response = await fetch(endpoint(settings), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  // A model without tool support answers 400/404 to `tools`; retry without
  // them, and the system prompt's JSON fallback takes over.
  if (!response.ok && tools.length > 0 && (response.status === 400 || response.status === 404)) {
    delete body.tools;
    response = await fetch(endpoint(settings), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  if (!response.ok) throw await httpError(response);
  const data = asRecord(await response.json());
  const message = asRecord(data.message);
  const content = typeof message.content === 'string' ? message.content : '';
  const toolCalls = ollamaToolCalls(message.tool_calls);
  return {
    content,
    toolCalls,
    assistantMessage: {
      role: 'assistant',
      content,
      ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
    },
  };
}

async function callOpenAICompatible(
  settings: AiSettings,
  messages: AiChatMessage[],
  tools: ToolDefinition[],
): Promise<AiReply> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  const body: Record<string, unknown> = {
    model: settings.model,
    messages: messages.map(({ role, content }) => ({ role, content })),
    // Low temperature: in this mode the reply is a JSON action, not prose.
    temperature: 0.1,
    max_tokens: 1200,
    stream: false,
  };
  if (tools.length > 0) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  let response = await fetch(endpoint(settings), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  // Unsloth Studio and some other local servers reject native tools; retry
  // without them, and the system prompt's JSON fallback takes over.
  if (!response.ok && tools.length > 0 && (response.status === 400 || response.status === 404)) {
    delete body.tools;
    delete body.tool_choice;
    response = await fetch(endpoint(settings), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  }
  if (!response.ok) throw await httpError(response);
  const data = asRecord(await response.json());
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const message = asRecord(asRecord(choices[0]).message);
  const content = typeof message.content === 'string'
    ? message.content
    : Array.isArray(message.content)
      ? message.content.map((part) => asRecord(part).text).filter((t) => typeof t === 'string').join('')
      : '';
  return {
    content,
    toolCalls: openaiToolCalls(message.tool_calls),
    assistantMessage: { role: 'assistant', content },
  };
}

/** One Gemini `contents` entry: a role and its parts. */
export interface GeminiTurn {
  role: 'user' | 'model';
  parts: Record<string, unknown>[];
}

/** What `generateContent` takes: an optional system instruction and the turns. */
export interface GeminiConversation {
  systemInstruction?: { parts: { text: string }[] };
  contents: GeminiTurn[];
}

/** Tool calls stored on an assistant message, in either stored shape. */
function storedToolCalls(raw: unknown): AiToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: AiToolCall[] = [];
  for (const entry of raw) {
    const record = asRecord(entry);
    const fn = asRecord(record.function);
    const name = typeof record.name === 'string'
      ? record.name
      : typeof fn.name === 'string' ? fn.name : '';
    if (!name) continue;
    calls.push({ name, args: parseArguments(record.args ?? fn.arguments) });
  }
  return calls;
}

/**
 * The chat history as Gemini `contents`. System messages become the
 * `systemInstruction`; assistant tool calls become `functionCall` parts and
 * tool results become `functionResponse` parts.
 *
 * Gemini refuses a `functionCall` turn that the next turn does not answer with
 * `functionResponse` parts. The panel stages calls for the writer rather than
 * running them inside the loop, so stored calls are answered as not run.
 * Exported for tests.
 */
export function geminiContents(messages: AiChatMessage[]): GeminiConversation {
  const system: string[] = [];
  const contents: GeminiTurn[] = [];

  const pushPart = (role: 'user' | 'model', part: Record<string, unknown>) => {
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(part);
    else contents.push({ role, parts: [part] });
  };

  for (const message of messages) {
    if (message.role === 'system') {
      if (message.content.trim()) system.push(message.content);
      continue;
    }
    if (message.role === 'user') {
      if (message.content) pushPart('user', { text: message.content });
      continue;
    }
    if (message.role === 'assistant') {
      const parts: Record<string, unknown>[] = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of storedToolCalls(message.tool_calls)) {
        parts.push({ functionCall: { name: call.name, args: call.args } });
      }
      if (parts.length === 0) continue;
      const last = contents[contents.length - 1];
      if (last && last.role === 'model') last.parts.push(...parts);
      else contents.push({ role: 'model', parts });
      continue;
    }
    // role === 'tool': a function result goes back as a user turn.
    if (message.content) {
      let result: unknown = message.content;
      try {
        result = JSON.parse(message.content);
      } catch {
        // Not JSON: send the text as the result.
      }
      pushPart('user', {
        functionResponse: {
          name: message.tool_name || 'tool',
          response: { result },
        },
      });
    }
  }

  for (let i = 0; i < contents.length; i++) {
    const turn = contents[i];
    if (turn.role !== 'model') continue;
    const calls = turn.parts
      .map((part) => asRecord(part.functionCall))
      .filter((call) => typeof call.name === 'string' && call.name !== '');
    if (calls.length === 0) continue;
    const responses = calls.map((call) => ({
      functionResponse: {
        name: call.name,
        response: { result: 'The call was not executed.' },
      },
    }));
    const next = contents[i + 1];
    if (next && next.role === 'user') next.parts.unshift(...responses);
    else contents.splice(i + 1, 0, { role: 'user', parts: responses });
  }

  return {
    ...(system.length > 0
      ? { systemInstruction: { parts: [{ text: system.join('\n\n') }] } }
      : {}),
    contents,
  };
}

/** Schema keys the Gemini API accepts; anything else is dropped. */
const GEMINI_SCHEMA_KEYS = new Set([
  'type', 'format', 'description', 'nullable', 'enum',
  'items', 'properties', 'required',
  'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'example', 'anyOf',
]);

function geminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(geminiSchema);
  const record = asRecord(schema);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!GEMINI_SCHEMA_KEYS.has(key)) continue;
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .map(([name, nested]) => [name, geminiSchema(nested)]),
      );
    } else if (key === 'items' || key === 'anyOf') {
      out[key] = geminiSchema(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** OpenAI-style tool definitions as Gemini functionDeclarations. Exported for tests. */
export function geminiFunctionDeclarations(tools: ToolDefinition[]): Record<string, unknown>[] {
  const declarations: Record<string, unknown>[] = [];
  for (const tool of tools) {
    const fn = asRecord(asRecord(tool).function);
    const name = typeof fn.name === 'string' ? fn.name : '';
    if (!name) continue;
    const declaration: Record<string, unknown> = { name };
    if (typeof fn.description === 'string' && fn.description) {
      declaration.description = fn.description;
    }
    const parameters = geminiSchema(fn.parameters);
    if (parameters && typeof parameters === 'object'
      && !Array.isArray(parameters) && Object.keys(parameters).length > 0) {
      declaration.parameters = parameters;
    }
    declarations.push(declaration);
  }
  return declarations;
}

/** Function-call parts of a Gemini reply as normalized tool calls. Exported for tests. */
export function geminiToolCalls(parts: unknown): AiToolCall[] {
  if (!Array.isArray(parts)) return [];
  const calls: AiToolCall[] = [];
  for (const part of parts) {
    const call = asRecord(asRecord(part).functionCall);
    const name = typeof call.name === 'string' ? call.name : '';
    if (!name) continue;
    calls.push({ name, args: parseArguments(call.args) });
  }
  return calls;
}

async function callGemini(
  settings: AiSettings,
  messages: AiChatMessage[],
  tools: ToolDefinition[],
): Promise<AiReply> {
  const apiKey = settings.apiKey.trim();
  if (!apiKey) throw new Error(t('addons:assistant.error.apiKeyRequired'));
  const conversation = geminiContents(messages);
  const declarations = geminiFunctionDeclarations(tools);
  const body: Record<string, unknown> = {
    contents: conversation.contents,
    generationConfig: {
      // Low temperature: in this mode the reply is a JSON action, not prose.
      temperature: 0.1,
      maxOutputTokens: 1200,
    },
  };
  if (conversation.systemInstruction) body.systemInstruction = conversation.systemInstruction;
  if (declarations.length > 0) body.tools = [{ functionDeclarations: declarations }];

  const model = settings.model.trim().replace(/^models\//, '');
  const url = `${normalizeBaseUrl(settings.baseUrl)}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const post = () => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
  });
  let response = await post();
  // A model that rejects function declarations answers 400; retry without
  // them, and the system prompt's JSON fallback takes over.
  if (!response.ok && declarations.length > 0 && (response.status === 400 || response.status === 404)) {
    delete body.tools;
    response = await post();
  }
  if (!response.ok) throw await httpError(response);
  const data = asRecord(await response.json());
  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const content = asRecord(asRecord(candidates[0]).content);
  const parts = Array.isArray(content.parts) ? content.parts : [];
  const text = parts
    .map((part) => asRecord(part).text)
    .filter((value): value is string => typeof value === 'string')
    .join('');
  const toolCalls = geminiToolCalls(parts);
  return {
    content: text,
    toolCalls,
    assistantMessage: {
      role: 'assistant',
      content: text,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
  };
}

/** Send the conversation and return the model's reply, normalized. */
export async function callModel(
  settings: AiSettings,
  messages: AiChatMessage[],
  tools: ToolDefinition[] = [],
): Promise<AiReply> {
  if (!normalizeBaseUrl(settings.baseUrl)) throw new Error('Configure the local server URL.');
  if (!settings.model.trim()) throw new Error('Configure the model name.');
  try {
    return settings.provider === 'ollama'
      ? await callOllama(settings, messages, tools)
      : settings.provider === 'gemini'
        ? await callGemini(settings, messages, tools)
        : await callOpenAICompatible(settings, messages, tools);
  } catch (err) {
    if (err instanceof Error && /^HTTP /.test(err.message)) throw err;
    throw new Error(describeNetworkError(settings, err));
  }
}

async function listGeminiModels(settings: AiSettings, base: string): Promise<string[]> {
  const apiKey = settings.apiKey.trim();
  if (!apiKey) throw new Error(t('addons:assistant.error.apiKeyRequired'));
  const names: string[] = [];
  let pageToken = '';
  // Gemini paginates with nextPageToken; follow it, capped so the settings
  // test stays quick.
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${base}/v1beta/models`);
    url.searchParams.set('pageSize', '100');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const response = await fetch(url.toString(), {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!response.ok) throw await httpError(response);
    const data = asRecord(await response.json());
    for (const entry of Array.isArray(data.models) ? data.models : []) {
      const name = asRecord(entry).name;
      if (typeof name === 'string') names.push(name.replace(/^models\//, ''));
    }
    pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
    if (!pageToken) break;
  }
  return names;
}

/** Models the configured server offers, for the panel's model picker. */
export async function listModels(settings: AiSettings): Promise<string[]> {
  const base = normalizeBaseUrl(settings.baseUrl);
  if (!base) return [];
  if (settings.provider === 'gemini') return listGeminiModels(settings, base);
  const url = settings.provider === 'ollama' ? `${base}/api/tags` : `${base}/models`;
  const headers: Record<string, string> = {};
  if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  const response = await fetch(url, { headers });
  if (!response.ok) throw await httpError(response);
  const data = asRecord(await response.json());
  if (settings.provider === 'ollama') {
    return (Array.isArray(data.models) ? data.models : [])
      .map((m) => asRecord(m).name)
      .filter((name): name is string => typeof name === 'string');
  }
  return (Array.isArray(data.data) ? data.data : [])
    .map((m) => asRecord(m).id)
    .filter((id): id is string => typeof id === 'string');
}

/**
 * Read tool calls out of a JSON answer. Models that cannot call tools are asked
 * for one of:
 *
 *   {"tool":"script.insertDialogue","args":{...}}
 *   {"name":"script_insertDialogue","arguments":{...}}
 *   {"actions":[{"tool":...,"args":...}, ...]}
 *
 * Code fences are tolerated; anything that is not JSON gives no actions, so a
 * normal prose answer is shown as prose. Names are not trusted here: the panel
 * checks every action against the commands a model may run before anything is
 * staged (see modelTools.ts).
 */
export function parseJsonActions(content: string): AiToolCall[] {
  const text = content.replace(/```(?:json)?/gi, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }

  const one = (value: unknown): AiToolCall | null => {
    const record = asRecord(value);
    const name = typeof record.tool === 'string'
      ? record.tool
      : typeof record.name === 'string'
        ? record.name
        : typeof record.command === 'string'
          ? record.command
          : '';
    if (!name) return null;
    const args = parseArguments(record.args ?? record.arguments ?? record.params ?? {});
    return { name, args };
  };

  if (Array.isArray(parsed)) {
    return parsed.map(one).filter((call): call is AiToolCall => call !== null);
  }
  const record = asRecord(parsed);
  if (Array.isArray(record.actions)) {
    return record.actions.map(one).filter((call): call is AiToolCall => call !== null);
  }
  const single = one(record);
  return single ? [single] : [];
}

/** The Ollama chat message shape needs tool_name on a tool result. */
export function toolResultMessage(name: string, result: unknown): AiChatMessage {
  return { role: 'tool', content: JSON.stringify(result), tool_name: name };
}
