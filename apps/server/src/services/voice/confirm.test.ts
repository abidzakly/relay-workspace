import { describe, expect, it } from 'vitest';
import { answerOf, ConfirmGate, isResetCommand } from './confirm';

const mk = (double: boolean) => {
  let ran = 0;
  const gate = new ConfirmGate({
    double: () => double,
    ask: (s) => `Do you want to ${s}?`,
    askAgain: (s) => `This will ${s}. Say yes again.`,
    unclear: (s) => `Did not catch it. ${s}?`,
    cancelled: () => 'Cancelled.',
  });
  return {
    gate,
    ran: () => ran,
    action: { summary: 'merge MR 12', run: async () => (ran++, 'Merged.') },
  };
};

describe('answerOf', () => {
  it('hears yes and no in both languages', () => {
    expect(answerOf('Yes')).toBe('yes');
    expect(answerOf('iya, lanjut')).toBe('yes');
    expect(answerOf('tidak, batalkan')).toBe('no');
    expect(answerOf('no, stop')).toBe('no');
  });
  it('is neither for anything else, or a long sentence', () => {
    expect(answerOf('check my merge request')).toBeNull();
    expect(answerOf('yes please merge it now and also delete the branch')).toBeNull();
    expect(answerOf('')).toBeNull();
  });
  it('a no beats a yes', () => {
    expect(answerOf('yes no')).toBe('no');
  });
  it('a reply of nothing but yes words is a yes at any length', () => {
    expect(answerOf('Si, si, si, si, si, si.')).toBe('yes');
    expect(answerOf('yes yes yes yes yes yes yes')).toBe('yes');
    expect(answerOf('ya ya ya ya ya oke')).toBe('yes');
  });
  it('"stop" next to a yes is a yes only for an action that stops something', () => {
    expect(answerOf('yes, stop it', { stops: true })).toBe('yes');
    expect(answerOf('ya, stop', { stops: true })).toBe('yes');
    expect(answerOf('yes, stop it')).toBe('no');
    expect(answerOf('stop', { stops: true })).toBe('no');
    expect(answerOf('no, stop', { stops: true })).toBe('no');
  });
});

describe('isResetCommand', () => {
  it('matches the reset phrases', () => {
    expect(isResetCommand('Jarvis, reset')).toBe(true);
    expect(isResetCommand('mulai dari awal')).toBe(true);
    expect(isResetCommand('please start over')).toBe(true);
    expect(isResetCommand('what is the reset button on the build page')).toBe(true); // asked to confirm anyway
    expect(isResetCommand('check my MR')).toBe(false);
  });
});

describe('ConfirmGate', () => {
  it('single mode: one yes runs it', async () => {
    const { gate, action, ran } = mk(false);
    expect(gate.propose(action)).toContain('merge MR 12');
    expect(await gate.hear('yes')).toEqual({ kind: 'done', text: 'Merged.' });
    expect(ran()).toBe(1);
    expect(gate.waiting).toBe(false);
  });
  it('double mode: the first yes asks again, the second runs it', async () => {
    const { gate, action, ran } = mk(true);
    gate.propose(action);
    expect(await gate.hear('yes')).toEqual({
      kind: 'say',
      text: 'This will merge MR 12. Say yes again.',
    });
    expect(ran()).toBe(0);
    expect((await gate.hear('ya')).kind).toBe('done');
    expect(ran()).toBe(1);
  });
  it('a no cancels and nothing runs', async () => {
    const { gate, action, ran } = mk(false);
    gate.propose(action);
    expect(await gate.hear('no')).toEqual({ kind: 'say', text: 'Cancelled.' });
    expect(ran()).toBe(0);
    expect(await gate.hear('yes')).toEqual({ kind: 'idle' });
  });
  it('an unrelated request drops the proposal, so a later yes cannot run it', async () => {
    const { gate, action, ran } = mk(false);
    gate.propose(action);
    expect(await gate.hear('what is on my calendar')).toEqual({
      kind: 'dropped',
      summary: 'merge MR 12',
    });
    expect(await gate.hear('yes')).toEqual({ kind: 'idle' });
    expect(ran()).toBe(0);
  });
});

describe('ConfirmGate: unclear replies', () => {
  it('a short unclear reply asks once more, then a yes runs it', async () => {
    const { gate, action, ran } = mk(false);
    gate.propose(action);
    expect(await gate.hear('cause.')).toEqual({
      kind: 'say',
      text: 'Did not catch it. merge MR 12?',
    });
    expect(gate.waiting).toBe(true);
    expect(await gate.hear('yes')).toEqual({ kind: 'done', text: 'Merged.' });
    expect(ran()).toBe(1);
  });
  it('a second unclear reply drops it', async () => {
    const { gate, action, ran } = mk(false);
    gate.propose(action);
    await gate.hear('hmm');
    expect(await gate.hear('what')).toEqual({ kind: 'dropped', summary: 'merge MR 12' });
    expect(gate.waiting).toBe(false);
    expect(ran()).toBe(0);
  });
  it('a repeated yes counts once with double confirm', async () => {
    const { gate, action, ran } = mk(true);
    gate.propose(action);
    expect((await gate.hear('yes yes yes')).kind).toBe('say');
    expect(ran()).toBe(0);
    expect((await gate.hear('yes')).kind).toBe('done');
    expect(ran()).toBe(1);
  });
  it('"yes, stop it" runs a stop proposal', async () => {
    const { gate, ran } = mk(false);
    let stopped = 0;
    gate.propose({ summary: 'stop chat X', run: async () => (stopped++, 'Stopped.'), stops: true });
    expect(await gate.hear('yes, stop it')).toEqual({ kind: 'done', text: 'Stopped.' });
    expect(stopped).toBe(1);
    expect(ran()).toBe(0);
  });
});

describe('ConfirmGate: an action that always asks twice', () => {
  it('needs two yeses even with the setting off', async () => {
    let ran = 0;
    const gate = new ConfirmGate({
      double: () => false,
      ask: (s) => `ask ${s}`,
      askAgain: (s) => `again ${s}`,
      unclear: (s) => `unclear ${s}`,
      cancelled: () => 'cancelled',
    });
    gate.propose({ summary: 'close MR 7', run: async () => (ran++, 'done'), double: true });
    expect(await gate.hear('yes')).toEqual({ kind: 'say', text: 'again close MR 7' });
    expect(ran).toBe(0);
    expect(await gate.hear('yes')).toEqual({ kind: 'done', text: 'done' });
    expect(ran).toBe(1);
  });
});
