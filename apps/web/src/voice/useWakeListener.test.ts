import { describe, expect, it } from 'vitest';
import { hintFor, isResumeCommand, isStopCommand, replyForName } from './useWakeListener';
import { classifyCommand, DEFAULT_LISTS } from './commandWords';

const base = { wake: false, speaker: true, distance: 1, score: 1 } as const;

describe('hintFor', () => {
  it('says nothing when it woke', () => {
    expect(hintFor({ ...base, wake: true, reason: 'ok' })).toBeNull();
  });
  it('says what was heard when the words did not match', () => {
    expect(hintFor({ ...base, reason: 'not_phrase', heard: 'Travis' })).toEqual({
      kind: 'notName',
      heard: 'Travis',
    });
  });
  it('stays quiet when the sound gate rejected it before any speech model ran', () => {
    expect(hintFor({ ...base, reason: 'not_phrase' })).toBeNull();
  });
  it('flags another voice', () => {
    expect(hintFor({ ...base, speaker: false, reason: 'not_you' })).toEqual({ kind: 'notYou' });
  });
});

describe('replyForName', () => {
  it('answers the name from idle with the wake lines', () => {
    expect(replyForName('idle')).toBe('wake');
  });
  it('answers the name alone over a reply, a pause or the thinking with the short lines', () => {
    expect(replyForName('talking')).toBe('barge');
    expect(replyForName('paused')).toBe('barge');
    expect(replyForName('thinking')).toBe('barge');
  });
  it('says nothing when a command or a request came with the name', () => {
    for (const when of ['talking', 'paused', 'thinking'] as const) {
      expect(replyForName(when, 'stop')).toBeNull();
      expect(replyForName(when, 'tunggu')).toBeNull();
      expect(replyForName(when, 'skip')).toBeNull();
      expect(replyForName(when, 'buka overview')).toBeNull();
    }
  });
  it('never answers the name said over its own reply to the name', () => {
    expect(replyForName('replying')).toBeNull();
  });
});

describe('isStopCommand', () => {
  it('hears a bare stop word', () => {
    for (const t of ['Stop.', 'stop', 'Berhenti', 'berhenti!', 'stock'])
      expect(isStopCommand(t)).toBe(true);
  });
  it("hears stop after a few of Jarvis's own words in the clip", () => {
    expect(isStopCommand('the pipeline, stop')).toBe(true);
    expect(isStopCommand('merge request stop')).toBe(true);
  });
  it('ignores a long sentence that only mentions stop', () => {
    expect(isStopCommand('the build will stop after the tests run')).toBe(false);
  });
  it('ignores clips without a stop word', () => {
    expect(isStopCommand('')).toBe(false);
    expect(isStopCommand('okay thanks')).toBe(false);
  });
});

describe('isResumeCommand', () => {
  it('hears the resume words', () => {
    for (const t of ['Lanjut.', 'lanjutkan', 'Continue!', 'go on', 'ok lanjut'])
      expect(isResumeCommand(t)).toBe(true);
  });
  it('ignores other speech and long sentences', () => {
    expect(isResumeCommand('stop')).toBe(false);
    expect(isResumeCommand('')).toBe(false);
    expect(isResumeCommand('we will continue the review after the standup')).toBe(false);
  });
});

describe('classifyCommand', () => {
  const lists = DEFAULT_LISTS;
  it('stop ends, pause pauses', () => {
    for (const t of ['stop', 'Berhenti.', 'shut up'])
      expect(classifyCommand(t, lists)).toBe('stop');
    for (const t of ['pause', 'tunggu', 'sebentar', 'bentar'])
      expect(classifyCommand(t, lists)).toBe('pause');
  });
  it('continue and skip, in English and Indonesian', () => {
    for (const t of ['continue', 'go on', 'lanjut', 'lanjutkan'])
      expect(classifyCommand(t, lists)).toBe('continue');
    for (const t of ['skip', 'giliran saya', 'my turn'])
      expect(classifyCommand(t, lists)).toBe('skip');
  });
  it('no longer hears the retired built-in words', () => {
    for (const t of ['cukup', 'sudah', 'diam', 'jeda', 'terus', 'resume', 'lewati'])
      expect(classifyCommand(t, lists)).toBeNull();
  });
  it('takes the words the user typed', () => {
    const mine = {
      ...lists,
      pause: [...lists.pause, 'tahan dulu'],
      stop: ['stop'],
      skip: ['cukup jelas'],
    };
    expect(classifyCommand('tahan dulu', mine)).toBe('pause');
    expect(classifyCommand('Cukup jelas', mine)).toBe('skip');
    expect(classifyCommand('tahan', mine)).toBeNull();
  });
  it('ignores a word that left the lists, and long sentences', () => {
    expect(classifyCommand('tunggu', { ...lists, pause: ['pause'] })).toBeNull();
    expect(classifyCommand('we will continue the review after the standup', lists)).toBeNull();
    expect(classifyCommand('', lists)).toBeNull();
  });
});
