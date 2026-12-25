import { describe, expect, it } from 'vitest';
import { firstUserText, isDraftName, placeholderTitle, wantsName } from './sessionNaming';

describe('wantsName', () => {
  it('names an agent session not started from a card, once', () => {
    expect(wantsName({ kind: 'claude' })).toBe(true);
    expect(wantsName({ kind: 'claude', titleSource: 'auto' })).toBe(false);
    expect(wantsName({ kind: 'claude', titleSource: 'user' })).toBe(false);
  });

  it("leaves a card's session (it reads as its card) and a terminal alone", () => {
    expect(wantsName({ kind: 'claude', cardId: 'c1' })).toBe(false);
    expect(wantsName({ kind: 'shell' })).toBe(false);
  });

  it('names a chat by its own field', () => {
    expect(wantsName({ kind: 'claude', chat: { dir: '/x' } })).toBe(true);
    expect(wantsName({ kind: 'claude', chat: { dir: '/x', titleSource: 'user' } })).toBe(false);
  });

  it('still names a session whose name is a draft', () => {
    expect(wantsName({ kind: 'claude', titleSource: 'draft' })).toBe(true);
    expect(wantsName({ kind: 'claude', chat: { dir: '/x', titleSource: 'draft' } })).toBe(true);
    expect(isDraftName({ chat: { dir: '/x', titleSource: 'draft' } })).toBe(true);
    expect(isDraftName({ titleSource: 'auto' })).toBe(false);
  });
});

describe('placeholderTitle', () => {
  it('takes the first words, cut on a word', () => {
    expect(placeholderTitle('Fix the RPM table response')).toBe('Fix the RPM table response');
    expect(placeholderTitle('one two three four five six seven')).toBe(
      'one two three four five six…',
    );
    expect(placeholderTitle('Cockpit: pada multi session chat, saya masih bingung taks mana')).toBe(
      'Cockpit: pada multi session chat, saya…',
    );
  });

  it('stays within 48 characters, even for one long word', () => {
    expect(placeholderTitle('internationalization localization accessibility performance')).toBe(
      'internationalization localization accessibility…',
    );
    expect(placeholderTitle('x'.repeat(80))).toHaveLength(48);
  });

  it('drops markdown, links and code blocks', () => {
    expect(placeholderTitle('## Look at [the doc](https://x.y/z) ```ts\ncode\n``` `run` it')).toBe(
      'Look at the doc run it',
    );
    expect(placeholderTitle('   \n  ')).toBe('');
  });
});

describe('firstUserText', () => {
  it('finds the first message in a replayed log, past other events and torn lines', () => {
    const log = [
      JSON.stringify({ k: 'notice', text: 'started' }),
      '{"k":"user","te',
      JSON.stringify({ k: 'user', text: 'Fix the RPM table response' }),
      JSON.stringify({ k: 'user', text: 'push it' }),
    ].join('\n');
    expect(firstUserText(log)).toBe('Fix the RPM table response');
  });

  it('is null while the log holds no message', () => {
    expect(firstUserText(JSON.stringify({ k: 'text', text: 'hi' }))).toBeNull();
  });
});
