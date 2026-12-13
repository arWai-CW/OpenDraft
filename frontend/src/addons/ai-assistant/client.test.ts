import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  callModel,
  describeNetworkError,
  geminiContents,
  geminiFunctionDeclarations,
  geminiToolCalls,
  isLocalHost,
  normalizeBaseUrl,
  ollamaToolCalls,
  openaiToolCalls,
  parseJsonActions,
  toolResultMessage,
  type AiSettings,
} from './client';

// The LAN rule only applies to the desktop app, so keep isTauri deterministic.
vi.mock('../../services/platform', () => ({ isTauri: () => true }));

describe('normalizeBaseUrl', () => {
  it('drops trailing slashes', () => {
    expect(normalizeBaseUrl('http://localhost:11434/')).toBe('http://localhost:11434');
    expect(normalizeBaseUrl('  http://localhost:8080/v1//  ')).toBe('http://localhost:8080/v1');
  });
});

describe('ollamaToolCalls', () => {
  it('reads object arguments', () => {
    expect(ollamaToolCalls([
      { function: { name: 'script_insertDialogue', arguments: { character: 'BEN', text: 'Ciao' } } },
    ])).toEqual([
      { name: 'script_insertDialogue', args: { character: 'BEN', text: 'Ciao' } },
    ]);
  });

  it('reads stringified arguments and skips nameless calls', () => {
    expect(ollamaToolCalls([
      { function: { name: 'editor_setElement', arguments: '{"type":"action"}' } },
      { function: { arguments: {} } },
      null,
    ])).toEqual([
      { name: 'editor_setElement', args: { type: 'action' } },
    ]);
  });

  it('returns nothing for a reply without calls', () => {
    expect(ollamaToolCalls(undefined)).toEqual([]);
    expect(ollamaToolCalls({})).toEqual([]);
  });
});

describe('openaiToolCalls', () => {
  it('reads the OpenAI tool_calls shape, string arguments included', () => {
    expect(openaiToolCalls([
      { id: 'call_1', function: { name: 'script_insertDialogue', arguments: '{"character":"BEN","text":"Ciao"}' } },
    ])).toEqual([
      { name: 'script_insertDialogue', args: { character: 'BEN', text: 'Ciao' } },
    ]);
  });
});

describe('parseJsonActions', () => {
  it('reads tool + args, with or without code fences', () => {
    expect(parseJsonActions('{"tool":"script.insertDialogue","args":{"character":"BEN","text":"Ciao"}}'))
      .toEqual([{ name: 'script.insertDialogue', args: { character: 'BEN', text: 'Ciao' } }]);
    expect(parseJsonActions('```json\n{"tool":"editor.undo"}\n```'))
      .toEqual([{ name: 'editor.undo', args: {} }]);
  });

  it('reads name + arguments', () => {
    expect(parseJsonActions('{"name":"editor_setElement","arguments":{"type":"dialogue"}}'))
      .toEqual([{ name: 'editor_setElement', args: { type: 'dialogue' } }]);
  });

  it('reads a list of actions', () => {
    expect(parseJsonActions(JSON.stringify({
      actions: [
        { tool: 'script.insertDialogue', args: { character: 'BEN', text: 'Ciao' } },
        { tool: 'editor.setElement', args: { type: 'action' } },
      ],
    }))).toHaveLength(2);
  });

  it('ignores prose and malformed JSON', () => {
    expect(parseJsonActions('Certo, lo faccio subito.')).toEqual([]);
    expect(parseJsonActions('{"tool":')).toEqual([]);
    expect(parseJsonActions('{"args":{"x":1}}')).toEqual([]);
  });
});

describe('toolResultMessage', () => {
  it('carries the tool name and the JSON result', () => {
    const message = toolResultMessage('script_insertDialogue', { ok: true, message: 'Fatto.' });
    expect(message.role).toBe('tool');
    expect(message.tool_name).toBe('script_insertDialogue');
    expect(JSON.parse(message.content)).toMatchObject({ ok: true });
  });
});

describe('isLocalHost', () => {
  it('accepts localhost and loopback addresses', () => {
    for (const url of [
      'http://localhost:11434',
      'http://127.0.0.1:8080/v1',
      'http://[::1]:1234',
    ]) {
      expect(isLocalHost(url), url).toBe(true);
    }
  });

  it('rejects a LAN address', () => {
    expect(isLocalHost('http://192.168.1.20:11434')).toBe(false);
    expect(isLocalHost('http://10.0.0.5:8080/v1')).toBe(false);
  });
});

describe('describeNetworkError', () => {
  const settings = (baseUrl: string): AiSettings => ({
    provider: 'openai',
    baseUrl,
    model: 'mock-model',
    apiKey: '',
  });

  it('explains the desktop localhost-only rule for a LAN server', () => {
    const message = describeNetworkError(
      settings('http://192.168.1.20:11434'),
      new TypeError('Failed to fetch'),
    );
    expect(message).toContain('192.168.1.20');
    expect(message).toContain('only allows plain-http connections to localhost');
    expect(message).not.toContain('OLLAMA_ORIGINS');
  });

  it('keeps the origin hint for a local server', () => {
    const message = describeNetworkError(
      settings('http://localhost:11434'),
      new TypeError('Failed to fetch'),
    );
    expect(message).toContain('OLLAMA_ORIGINS');
  });
});

describe('geminiContents', () => {
  it('moves system messages to systemInstruction and maps roles', () => {
    const conversation = geminiContents([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Write a scene.' },
      { role: 'assistant', content: 'Here it is.' },
      { role: 'user', content: 'Shorter.' },
    ]);
    expect(conversation.systemInstruction).toEqual({ parts: [{ text: 'Be brief.' }] });
    expect(conversation.contents).toEqual([
      { role: 'user', parts: [{ text: 'Write a scene.' }] },
      { role: 'model', parts: [{ text: 'Here it is.' }] },
      { role: 'user', parts: [{ text: 'Shorter.' }] },
    ]);
  });

  it('turns stored tool calls into functionCall parts and answers them', () => {
    const conversation = geminiContents([
      { role: 'user', content: 'Ben says hi.' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ name: 'script_insertDialogue', args: { character: 'BEN', text: 'Hi' } }],
      },
      { role: 'user', content: 'The previous tool calls were invalid.' },
    ]);
    expect(conversation.contents).toEqual([
      { role: 'user', parts: [{ text: 'Ben says hi.' }] },
      {
        role: 'model',
        parts: [{
          functionCall: { name: 'script_insertDialogue', args: { character: 'BEN', text: 'Hi' } },
        }],
      },
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: 'script_insertDialogue',
              response: { result: 'The call was not executed.' },
            },
          },
          { text: 'The previous tool calls were invalid.' },
        ],
      },
    ]);
  });

  it('reads tool calls stored in the OpenAI nested shape too', () => {
    const conversation = geminiContents([
      {
        role: 'assistant',
        content: '',
        tool_calls: [{
          function: { name: 'script_insertAction', arguments: '{"text":"Rain falls."}' },
        }],
      },
    ]);
    expect(conversation.contents[0].role).toBe('model');
    expect(conversation.contents[0].parts).toContainEqual({
      functionCall: { name: 'script_insertAction', args: { text: 'Rain falls.' } },
    });
    // The dangling call is still answered, so Gemini accepts the history.
    expect(conversation.contents[1]).toEqual({
      role: 'user',
      parts: [{
        functionResponse: {
          name: 'script_insertAction',
          response: { result: 'The call was not executed.' },
        },
      }],
    });
  });
});

describe('geminiFunctionDeclarations', () => {
  it('converts tool definitions and drops keys Gemini rejects', () => {
    const declarations = geminiFunctionDeclarations([
      {
        type: 'function',
        function: {
          name: 'script_insertDialogue',
          description: 'Insert a line.',
          parameters: {
            type: 'object',
            properties: {
              character: { type: 'string', description: 'Speaker' },
              text: { type: 'string' },
            },
            required: ['character', 'text'],
            additionalProperties: false,
          },
        },
      },
    ]);
    expect(declarations).toEqual([{
      name: 'script_insertDialogue',
      description: 'Insert a line.',
      parameters: {
        type: 'object',
        properties: {
          character: { type: 'string', description: 'Speaker' },
          text: { type: 'string' },
        },
        required: ['character', 'text'],
      },
    }]);
  });
});

describe('geminiToolCalls', () => {
  it('reads functionCall parts and skips text parts', () => {
    expect(geminiToolCalls([
      { text: 'Sure.' },
      { functionCall: { name: 'script_insertDialogue', args: { character: 'BEN', text: 'Hi' } } },
      { functionCall: { args: {} } },
      null,
    ])).toEqual([
      { name: 'script_insertDialogue', args: { character: 'BEN', text: 'Hi' } },
    ]);
  });

  it('returns nothing for a reply without calls', () => {
    expect(geminiToolCalls(undefined)).toEqual([]);
    expect(geminiToolCalls([{ text: 'Just prose.' }])).toEqual([]);
  });
});

describe('callModel with the Gemini provider', () => {
  const geminiSettings = (apiKey = 'test-key'): AiSettings => ({
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-flash',
    apiKey,
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const okResponse = (data: unknown) => ({
    ok: true,
    status: 200,
    json: async () => data,
    text: async () => JSON.stringify(data),
  });

  it('posts to generateContent with the key header and parses functionCall parts', async () => {
    const fetchMock = vi.fn(async () => okResponse({
      candidates: [{
        content: {
          parts: [
            { functionCall: { name: 'script_insertDialogue', args: { character: 'BEN', text: 'Hi' } } },
          ],
        },
      }],
    }));
    vi.stubGlobal('fetch', fetchMock);

    const reply = await callModel(
      geminiSettings(),
      [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Ben says hi.' },
      ],
      [{
        type: 'function',
        function: {
          name: 'script_insertDialogue',
          description: 'Insert a line.',
          parameters: {
            type: 'object',
            properties: { character: { type: 'string' } },
            additionalProperties: false,
          },
        },
      }],
    );

    expect(reply.toolCalls).toEqual([
      { name: 'script_insertDialogue', args: { character: 'BEN', text: 'Hi' } },
    ]);
    expect(reply.assistantMessage.tool_calls).toEqual(reply.toolCalls);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
    const body = JSON.parse(init.body as string);
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'Be brief.' }] });
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Ben says hi.' }] },
    ]);
    expect(body.tools[0].functionDeclarations[0].name).toBe('script_insertDialogue');
    expect(body.tools[0].functionDeclarations[0].parameters.additionalProperties).toBeUndefined();
  });

  it('retries without tools on a 400 and parses the JSON fallback reply', async () => {
    const calls: unknown[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      calls.push(JSON.parse((init?.body as string) ?? '{}'));
      if (calls.length === 1) {
        return { ok: false, status: 400, json: async () => ({}), text: async () => 'bad request' };
      }
      return okResponse({
        candidates: [{
          content: {
            parts: [{ text: '{"tool":"script.insertDialogue","args":{"character":"BEN","text":"Hi"}}' }],
          },
        }],
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const reply = await callModel(
      geminiSettings(),
      [{ role: 'user', content: 'Ben says hi.' }],
      [{
        type: 'function',
        function: {
          name: 'script_insertDialogue',
          description: '',
          parameters: { type: 'object', properties: {}, additionalProperties: false },
        },
      }],
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((calls[0] as Record<string, unknown>).tools).toBeDefined();
    expect((calls[1] as Record<string, unknown>).tools).toBeUndefined();
    // Native calls: none — the JSON answer goes through parseJsonActions.
    expect(reply.toolCalls).toEqual([]);
    expect(parseJsonActions(reply.content)).toEqual([
      { name: 'script.insertDialogue', args: { character: 'BEN', text: 'Hi' } },
    ]);
  });

  it('requires an API key before calling out', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(callModel(
      geminiSettings('  '),
      [{ role: 'user', content: 'hi' }],
      [],
    )).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});