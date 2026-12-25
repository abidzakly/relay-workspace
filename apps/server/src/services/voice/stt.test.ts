import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WhisperMissingError, cleanTranscript, findWhisper, transcribe } from './stt';
import { pcmToWav } from './wav';

describe('findWhisper', () => {
  it('an explicit path wins', () => {
    expect(findWhisper('/x/whisper-cli-custom', { path: '' })).toBe('/x/whisper-cli-custom');
  });

  it('finds whisper-cli in a fallback folder when PATH lacks it', () => {
    const bin = join(mkdtempSync(join(tmpdir(), 'whisper-home-')), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'whisper-cli'), '');
    expect(findWhisper(undefined, { path: '/nonexistent', fallback: ['/nowhere', bin] })).toBe(
      join(bin, 'whisper-cli'),
    );
  });

  it('prefers PATH over the fallback folders', () => {
    const dir = mkdtempSync(join(tmpdir(), 'whisper-path-'));
    const other = mkdtempSync(join(tmpdir(), 'whisper-fb-'));
    writeFileSync(join(dir, 'whisper-cli'), '');
    writeFileSync(join(other, 'whisper-cli'), '');
    expect(findWhisper('whisper-cli', { path: dir, fallback: [other] })).toBe(
      join(dir, 'whisper-cli'),
    );
  });

  it('is null when whisper-cli is nowhere', () => {
    expect(findWhisper(undefined, { path: '/nonexistent', fallback: [] })).toBeNull();
  });
});

describe('transcribe without whisper.cpp', () => {
  it('a missing command is a WhisperMissingError, not a raw ENOENT', async () => {
    const p = transcribe(new Float32Array(160), {
      binary: '/nonexistent/whisper-cli',
      model: 'm',
    });
    await expect(p).rejects.toBeInstanceOf(WhisperMissingError);
    await expect(p).rejects.toThrow('brew install whisper-cpp');
  });
});

describe('cleanTranscript', () => {
  it('drops noise tags and timestamps', () => {
    expect(
      cleanTranscript('[BLANK_AUDIO]\n[00:00:00.000 --> 00:00:02.000]  cek MR saya\n(music)\n'),
    ).toBe('cek MR saya');
  });
});
describe('pcmToWav', () => {
  it('writes a 16 kHz mono header', () => {
    const w = pcmToWav(new Float32Array(160));
    expect(w.toString('ascii', 0, 4)).toBe('RIFF');
    expect(w.readUInt32LE(24)).toBe(16000);
    expect(w.length).toBe(44 + 320);
  });
});

describe('barge-in words', () => {
  it('whisper gets a prompt when one is given', async () => {
    const { transcribe } = await import('./stt');
    // `echo` stands in for whisper-cli: it prints its own arguments, so the prompt flag is visible.
    const out = await transcribe(new Float32Array(160), {
      binary: 'echo',
      model: 'm',
      prompt: 'Stop.',
    });
    expect(out).toContain('--prompt Stop.');
  });
});
