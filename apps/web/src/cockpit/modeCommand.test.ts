import { describe, expect, it } from 'vitest';
import { nextMode, parseModeCommand, slashMatches } from './modeCommand';

describe('parseModeCommand', () => {
  it('switches and keeps the rest of the message', () => {
    expect(parseModeCommand('/plan fix the login bug')).toEqual({
      mode: 'plan',
      rest: 'fix the login bug',
    });
    expect(parseModeCommand('/allow\n\nrun the tests')).toEqual({
      mode: 'acceptEdits',
      rest: 'run the tests',
    });
  });

  it('maps each word to its mode', () => {
    expect(parseModeCommand('/chat')?.mode).toBe('ask');
    expect(parseModeCommand('/allow')?.mode).toBe('acceptEdits');
    expect(parseModeCommand('/plan')?.mode).toBe('plan');
    expect(parseModeCommand('/grill')?.mode).toBe('grill');
  });

  it('gives an empty rest for a bare word, case-insensitive', () => {
    expect(parseModeCommand('  /GRILL  ')).toEqual({ mode: 'grill', rest: '' });
  });

  it('leaves other slash commands and longer words alone', () => {
    expect(parseModeCommand('/compact')).toBeNull();
    expect(parseModeCommand('/code-review')).toBeNull();
    expect(parseModeCommand('/planning ahead')).toBeNull();
    expect(parseModeCommand('/plan-b')).toBeNull();
    expect(parseModeCommand('please /plan this')).toBeNull();
  });
});

describe('nextMode', () => {
  it('cycles through the four modes', () => {
    expect(nextMode('ask')).toBe('acceptEdits');
    expect(nextMode('acceptEdits')).toBe('plan');
    expect(nextMode('plan')).toBe('grill');
    expect(nextMode('grill')).toBe('ask');
  });
});

describe('slashMatches', () => {
  it('filters the words by what was typed', () => {
    expect(slashMatches('/')).toEqual(['chat', 'allow', 'plan', 'grill']);
    expect(slashMatches('/pl')).toEqual(['plan']);
    expect(slashMatches('/G')).toEqual(['grill']);
  });

  it('stays closed for anything else', () => {
    expect(slashMatches('/x')).toBeNull();
    expect(slashMatches('/plan ')).toBeNull();
    expect(slashMatches('hello /')).toBeNull();
    expect(slashMatches('')).toBeNull();
  });
});
