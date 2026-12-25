import { describe, expect, it } from 'vitest';
import {
  applyLists,
  commandSlug,
  matchCommand,
  migrateCommandModels,
  prepareCommands,
  trainCommand,
  wordsOf,
} from './voiceCommands';

const SR = 16_000;
/** A word-like sound: a few formant-ish tones gliding, so different "words" have different shapes. */
const word_ = (f0: number, f1: number, seconds: number, jitter = 0) =>
  Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => {
    const t = i / SR;
    const k = t / seconds;
    const f = f0 + (f1 - f0) * k + jitter * Math.sin(t * 7);
    return (
      0.3 * Math.sin(2 * Math.PI * f * t) * Math.sin(Math.PI * k) +
      0.1 * Math.sin(2 * Math.PI * 3 * f * t)
    );
  });

describe('voice commands', () => {
  const entry = (
    word: string,
    action: 'stop' | 'pause' | 'continue' | 'skip',
    f0: number,
    f1: number,
  ) => ({
    word,
    action,
    ...trainCommand([0, 5, 10, 15].map((j) => word_(f0, f1, 0.5, j))),
  });

  const stop = entry('stop', 'stop', 300, 900);
  const resume = entry('lanjut', 'continue', 1200, 400);
  const p = prepareCommands({ stop, lanjut: resume });

  it('keeps the threshold inside its bounds', () => {
    expect(stop.threshold).toBeGreaterThanOrEqual(0.8);
    expect(stop.threshold).toBeLessThanOrEqual(2.2);
  });
  it('matches a new take of a word and says what it does', () => {
    expect(matchCommand(p, word_(300, 900, 0.5, 8))).toMatchObject({
      action: 'stop',
      word: 'stop',
    });
    expect(matchCommand(p, word_(1200, 400, 0.5, 8))).toMatchObject({
      action: 'continue',
      word: 'lanjut',
    });
  });
  it('only answers among the actions asked for', () => {
    expect(matchCommand(p, word_(1200, 400, 0.5, 8), ['stop', 'pause'])).toBeNull();
  });
  it('ignores a clip too short to be a word', () => {
    expect(matchCommand(p, word_(300, 900, 0.05))).toBeNull();
  });
  it('needs a few takes to learn a word', () => {
    expect(() => trainCommand([word_(300, 900, 0.5)])).toThrow();
  });
});

describe('command words', () => {
  it('makes a slug of a typed word', () => {
    expect(commandSlug('  Giliran Saya ')).toBe('giliran_saya');
    expect(commandSlug('Café!')).toBe('cafe');
  });
  it('lists every word once with the action of the first list that has it', () => {
    const lists = { stop: ['stop', 'Diam'], pause: ['diam', 'jeda'], continue: [], skip: [] };
    expect(wordsOf(lists)).toEqual([
      { word: 'stop', slug: 'stop', action: 'stop' },
      { word: 'diam', slug: 'diam', action: 'stop' },
      { word: 'jeda', slug: 'jeda', action: 'pause' },
    ]);
  });
  it('migrates the old stop, stopId and resume models to their words', () => {
    const m = { templates: [[[0]]], threshold: 1 };
    const out = migrateCommandModels({ stop: m, stopId: m, resume: m }, 'Diam');
    expect(Object.keys(out).sort()).toEqual(['diam', 'lanjut', 'stop']);
    expect(out.diam).toMatchObject({ word: 'diam', action: 'stop' });
    expect(out.lanjut).toMatchObject({ action: 'continue' });
  });
  it('keeps models in the new shape and drops words that left the lists', () => {
    const m = { templates: [[[0]]], threshold: 1 };
    const models = migrateCommandModels({
      stop: { ...m, word: 'stop', action: 'stop' },
      gone: { ...m, word: 'gone', action: 'skip' },
    });
    const kept = applyLists(models, { stop: [], pause: ['stop'], continue: [], skip: [] });
    expect(kept.stop?.action).toBe('pause');
    expect(kept.gone).toBeUndefined();
  });
});
