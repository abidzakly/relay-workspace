import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerVoiceAgentRoutes } from './voiceRoutes';

const posix = process.platform !== 'win32';
const savedPath = process.env.PATH;
afterEach(() => {
  process.env.PATH = savedPath;
});

function setup(withModel: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-voice-'));
  const modelsDir = join(dir, 'models');
  mkdirSync(modelsDir);
  if (withModel) writeFileSync(join(modelsDir, 'ggml-small.bin'), 'x');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const app = Fastify();
  registerVoiceAgentRoutes(app, { modelsDir });
  return { app, bin, tool };
}
const pcm = Buffer.alloc(3200).toString('base64');

describe('host agent voice routes', () => {
  it('rejects a bad body', async () => {
    const { app } = setup(true);
    const r = await app.inject({
      method: 'POST',
      url: '/v1/voice/transcribe',
      payload: { pcm: '' },
    });
    expect(r.statusCode).toBe(422);
  });
  it('takes a model by id only: an unknown or missing one is a 409, never a path', async () => {
    const { app } = setup(false);
    for (const model of ['whisper-small', '../../etc/passwd']) {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/voice/transcribe',
        payload: { pcm, model },
      });
      expect(r.statusCode).toBe(409);
      expect(r.json().error).toBe('no_model');
    }
  });
  it.skipIf(!posix)('says whisper-cli is missing (424) with the install hint', async () => {
    const { app, bin } = setup(true);
    process.env.PATH = bin; // nothing in it
    const r = await app.inject({
      method: 'POST',
      url: '/v1/voice/transcribe',
      payload: { pcm, model: 'whisper-small' },
    });
    // The fallback folders (Homebrew) may hold a real whisper-cli on a dev machine; then it is not missing.
    if (r.statusCode === 424) expect(r.json().message).toMatch(/brew install whisper-cpp/);
    else expect([200, 502]).toContain(r.statusCode);
  });
  it.skipIf(!posix)('transcribes with the whisper-cli on PATH', async () => {
    const { app, bin, tool } = setup(true);
    tool('whisper-cli', 'echo " Halo Jarvis"');
    process.env.PATH = `${bin}:${savedPath}`;
    const r = await app.inject({
      method: 'POST',
      url: '/v1/voice/transcribe',
      payload: { pcm, model: 'whisper-small', prompt: 'Jarvis' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ text: 'Halo Jarvis' });
  });
  it.skipIf(!posix)('speaks with the edge-tts on PATH', async () => {
    const { app, bin, tool } = setup(true);
    tool('edge-tts', 'printf mp3data');
    process.env.PATH = `${bin}:${savedPath}`;
    const r = await app.inject({
      method: 'POST',
      url: '/v1/voice/speak',
      payload: { text: 'Hello there', voiceIndonesian: 'id', voiceEnglish: 'en' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().engine).toBe('edge');
    expect(Buffer.from(r.json().audio, 'base64').toString()).toBe('mp3data');
  });
  it.skipIf(!posix)('reports which tools exist', async () => {
    const { app, bin, tool } = setup(true);
    tool('edge-tts', 'true');
    process.env.PATH = bin;
    const r = await app.inject({ method: 'GET', url: '/v1/voice/tools' });
    expect(r.statusCode).toBe(200);
    expect(r.json().edge).toBe(true);
  });
});
