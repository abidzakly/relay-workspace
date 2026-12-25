import { describe, expect, it } from 'vitest';
import { CHUNK, neuralCanHear, NeuralWake, Trigger, type NeuralRunner } from './neuralWake';

/** A runner that records what it is given and scores by a script. */
function fake(scores: number[]) {
  const calls = { mel: [] as number[], embed: [] as number[], classify: [] as number[] };
  let n = 0;
  const runner: NeuralRunner = {
    mel: async (x) => {
      calls.mel.push(x.length);
      return new Float32Array(8 * 32).fill(10);
    },
    embed: async (x) => {
      calls.embed.push(x.length);
      return new Float32Array(96).fill(0.5);
    },
    classify: async (x) => {
      calls.classify.push(x.length);
      return scores[n++] ?? 0;
    },
  };
  return { runner, calls };
}

describe('NeuralWake pipeline', () => {
  it('scores once per 80 ms chunk, however the audio is cut up', async () => {
    const { runner, calls } = fake([0.1, 0.2, 0.3]);
    const nw = new NeuralWake(runner);
    const got: number[] = [];
    // 3 chunks arriving as 2048-sample frames
    for (let i = 0; i < 4; i++) got.push(...(await nw.push(new Float32Array(2048))));
    expect(got).toHaveLength(Math.floor((4 * 2048) / CHUNK)); // 6
    expect(got.slice(0, 3)).toEqual([0.1, 0.2, 0.3]);
    expect(calls.embed.every((n) => n === 76 * 32)).toBe(true);
    expect(calls.classify.every((n) => n === 16 * 96)).toBe(true);
  });
  it('gives the mel model the chunk plus 480 samples of context after the first step', async () => {
    const { runner, calls } = fake([]);
    const nw = new NeuralWake(runner);
    await nw.push(new Float32Array(CHUNK * 2));
    expect(calls.mel).toEqual([CHUNK, CHUNK + 480]);
  });
});

describe('Trigger', () => {
  it('needs two hits in a row', () => {
    const t = new Trigger();
    expect([0.9, 0.1, 0.9, 0.9].map((s) => t.update(s))).toEqual([false, false, false, true]);
  });
});

describe('neuralCanHear', () => {
  it('is only "Jarvis" or "Hey Jarvis"', () => {
    for (const p of ['Jarvis', 'hey jarvis', 'Hey, Jarvis!', ' JARVIS '])
      expect(neuralCanHear(p)).toBe(true);
    for (const p of ['Friday', 'Mang Jarwis', 'ok jarvis', ''])
      expect(neuralCanHear(p)).toBe(false);
  });
});
