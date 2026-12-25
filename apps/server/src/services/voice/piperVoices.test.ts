import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PIPER_VOICES, fetchPiperVoice, hasPiperVoice, piperConfig } from './piperVoices';
import type { VoiceStore } from './voiceStore';

function store() {
  const dir = mkdtempSync(join(tmpdir(), 'piper-'));
  return {
    dir,
    modelsDir: join(dir, 'models'),
    ensure: () => mkdirSync(join(dir, 'models'), { recursive: true }),
  } as unknown as VoiceStore;
}
const ok = (body: string) => async () => new Response(body, { status: 200 });

describe('piper voices', () => {
  const en = PIPER_VOICES.find((v) => v.lang === 'en')!;

  it('is present only once model and config are both downloaded', async () => {
    const s = store();
    expect(hasPiperVoice(s, en)).toBe(false);
    await fetchPiperVoice(s, en, ok('x') as never);
    expect(hasPiperVoice(s, en)).toBe(true);
  });

  it('a failed model download leaves the voice absent', async () => {
    const s = store();
    let n = 0;
    const flaky = async () =>
      n++ === 0 ? new Response('{}') : new Response('no', { status: 500 });
    await expect(fetchPiperVoice(s, en, flaky as never)).rejects.toThrow('HTTP 500');
    expect(hasPiperVoice(s, en)).toBe(false);
  });

  it('piperConfig needs the command and at least one voice', async () => {
    const s = store();
    const bin = join(s.dir, 'piper');
    writeFileSync(bin, '');
    expect(piperConfig(s, bin)).toBeUndefined();
    await fetchPiperVoice(s, en, ok('x') as never);
    const c = piperConfig(s, bin)!;
    expect(c.binary).toBe(bin);
    expect(c.modelEnglish).toMatch(/en_US-lessac-medium\.onnx$/);
    expect(c.modelIndonesian).toBeUndefined();
  });
});
