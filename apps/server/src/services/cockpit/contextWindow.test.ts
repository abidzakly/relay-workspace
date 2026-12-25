import { describe, expect, it } from 'vitest';
import type { ConversationEvent } from '@relay/shared';
import {
  claudeContextTokens,
  claudeResultWindow,
  contextWindowFor,
  estimateContextTokens,
  parseCodexContext,
  parseEventLines,
} from './contextWindow';

describe('claudeContextTokens', () => {
  it('counts every input token, cached or not, plus the reply', () => {
    expect(
      claudeContextTokens({
        input_tokens: 10,
        cache_read_input_tokens: 50_000,
        cache_creation_input_tokens: 2_000,
        output_tokens: 300,
      }),
    ).toBe(52_310);
  });

  it('is null without usage', () => {
    expect(claudeContextTokens(undefined)).toBeNull();
    expect(claudeContextTokens({})).toBeNull();
  });
});

describe('claudeResultWindow', () => {
  it('takes the largest window the result reports', () => {
    expect(
      claudeResultWindow({
        modelUsage: { 'claude-haiku': { contextWindow: 200_000 }, x: { contextWindow: 1_000_000 } },
      }),
    ).toBe(1_000_000);
    expect(claudeResultWindow({})).toBeNull();
  });
});

describe('contextWindowFor', () => {
  it('knows 1M Claude models and falls back per engine', () => {
    expect(contextWindowFor('claude', 'opus[1m]')).toBe(1_000_000);
    expect(contextWindowFor('claude', 'opus')).toBe(200_000);
    expect(contextWindowFor('cursor', null)).toBe(200_000);
  });
});

describe('parseCodexContext', () => {
  it('reads the last token count of the log', () => {
    const line = (total: number) =>
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: { last_token_usage: { total_tokens: total }, model_context_window: 272_000 },
        },
      });
    const log = [line(1_000), '{"type":"other"}', line(42_000), ''].join('\n');
    expect(parseCodexContext(log)).toEqual({ used: 42_000, window: 272_000 });
  });

  it('is null when the log has no token counts', () => {
    expect(parseCodexContext('{"type":"x"}\n')).toBeNull();
  });
});

describe('estimateContextTokens', () => {
  it('counts about four characters a token on top of the system prompt', () => {
    const events: ConversationEvent[] = [
      { k: 'user', text: 'a'.repeat(4_000) },
      { k: 'text', text: 'b'.repeat(4_000) },
      { k: 'tool_done', id: '1', ok: true, output: 'c'.repeat(800) },
    ];
    expect(estimateContextTokens(events)).toBe(2_200 + 12_000);
  });

  it('reads the events of a log, skipping cut-off lines', () => {
    expect(parseEventLines('{"k":"user","text":"hi"}\n{"k":"te\nnoise\n')).toEqual([
      { k: 'user', text: 'hi' },
    ]);
  });
});
