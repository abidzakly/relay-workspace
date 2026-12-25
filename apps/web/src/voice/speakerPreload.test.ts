import { beforeEach, describe, expect, it, vi } from 'vitest';

// A plain function, not a spy: a spy re-wraps a rejected promise and reports it as unhandled.
let calls = 0;
let impl: () => Promise<Response> = () => Promise.reject(new Error('unset'));
vi.mock('@/lib/voiceApi', () => ({
  speakVoiceStream: () => {
    calls++;
    return impl();
  },
}));

const { isPreloaded, preloadLines } = await import('./speaker');

const audio = () =>
  Promise.resolve(
    new Response(new Blob([new Uint8Array([1, 2, 3])]), {
      headers: { 'content-type': 'audio/mpeg' },
    }),
  );

describe('preloadLines', () => {
  beforeEach(() => {
    calls = 0;
    impl = audio;
  });

  it('keeps each line once, in its language', async () => {
    await preloadLines([{ text: 'Yes?', lang: 'en' }], 'en|a');
    await preloadLines([{ text: 'Yes?', lang: 'en' }], 'en|a');
    expect(calls).toBe(1);
    expect(isPreloaded('Yes?', 'en')).toBe(true);
    expect(isPreloaded('Yes?', 'id')).toBe(false);
  });

  it('drops what it kept when the language or voice changes', async () => {
    await preloadLines([{ text: 'Go ahead.', lang: 'en' }], 'en|b');
    await preloadLines([{ text: 'Ya?', lang: 'id' }], 'id|b');
    expect(isPreloaded('Go ahead.', 'en')).toBe(false);
    expect(isPreloaded('Ya?', 'id')).toBe(true);
  });

  it('keeps a line of two sentences by the pieces it is said in', async () => {
    await preloadLines([{ text: 'Here. Go ahead.', lang: 'en' }], 'en|d');
    expect(calls).toBe(2);
    expect(isPreloaded('Here. Go ahead.', 'en')).toBe(true);
    expect(isPreloaded('Here.', 'en')).toBe(true);
  });

  it('skips a line the server cannot voice', async () => {
    impl = () => Promise.reject(new Error('offline'));
    await preloadLines([{ text: 'Silakan.', lang: 'id' }], 'id|c');
    expect(isPreloaded('Silakan.', 'id')).toBe(false);
  });
});
