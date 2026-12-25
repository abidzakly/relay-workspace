import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { edgeFailure, speak, speakStream, warmEdge } from './tts';
import { guessLanguage } from './language';

describe('tts', () => {
  it('picks the language', () => {
    expect(guessLanguage('Mas Budi sudah meninggalkan komentar di MR kamu')).toBe('id');
    expect(guessLanguage('Your build finished and the emulator is booted')).toBe('en');
  });
  it('uses edge, and reports the engine', async () => {
    const a = await speak('hello', {
      voiceIndonesian: 'i',
      voiceEnglish: 'e',
      edge: async () => Buffer.from('mp3'),
    });
    expect(a.engine).toBe('edge');
  });
  it('without piper, an edge failure is thrown', async () => {
    await expect(
      speak('hello', {
        voiceIndonesian: 'i',
        voiceEnglish: 'e',
        edge: async () => {
          throw new Error('offline');
        },
      }),
    ).rejects.toThrow('offline');
  });
  it('a timeout says so, and names the missing local voice', async () => {
    await expect(
      speak('hello', {
        voiceIndonesian: 'i',
        voiceEnglish: 'e',
        timeoutMs: 20,
        edge: (_t, _v, signal) =>
          new Promise((_, reject) =>
            signal.addEventListener('abort', () => reject(new Error('The operation was aborted'))),
          ),
      }),
    ).rejects.toThrow(/did not answer within .*no local voice/);
  });
  it('waits longer for edge when it is the only voice (a 10 s answer still speaks)', async () => {
    vi.useFakeTimers();
    try {
      const p = speak('hello', {
        voiceIndonesian: 'i',
        voiceEnglish: 'e',
        edge: (_t, _v, signal) =>
          new Promise((resolve, reject) => {
            setTimeout(() => resolve(Buffer.from('mp3')), 10_000);
            signal.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      });
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(p).resolves.toMatchObject({ engine: 'edge' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('edgeFailure', () => {
  it("passes on edge-tts's own reason without the troubleshooting link", () => {
    const stderr = [
      'Traceback (most recent call last):',
      '  File "x.py", line 1, in <module>',
      'edge_tts.exceptions.ConnectionClosedBeforeAudio: The service closed the connection before sending any audio (close code 1006). See https://github.com/rany2/edge-tts/blob/master/TROUBLESHOOTING.md',
    ].join('\n');
    expect(edgeFailure(1, stderr)).toBe(
      'Edge TTS: ConnectionClosedBeforeAudio: The service closed the connection before sending any audio (close code 1006).',
    );
  });
  it('falls back to the exit code', () => {
    expect(edgeFailure(2, 'something odd')).toBe('edge-tts exited 2');
  });
});

describe('tts piper fallback', () => {
  const offline = async () => {
    throw new Error('offline');
  };
  it.skipIf(process.platform === 'win32')(
    'speaks locally with the voice of the reply language when edge fails',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'tts-'));
      const bin = join(dir, 'piper');
      writeFileSync(bin, '#!/bin/sh\ncat >/dev/null\nprintf "%s" "$2"\n', { mode: 0o755 });
      const a = await speak('Your build finished and the emulator is booted', {
        voiceIndonesian: 'i',
        voiceEnglish: 'e',
        edge: offline,
        piper: { binary: bin, modelEnglish: 'en-model', modelIndonesian: 'id-model' },
      });
      expect(a.engine).toBe('piper');
      expect(a.mime).toBe('audio/L16');
      expect(a.data.toString()).toBe('en-model'); // the stub echoes the --model it was given
    },
  );
  it('reports the edge error when that language has no local voice', async () => {
    await expect(
      speak('Your build finished and the emulator is booted', {
        voiceIndonesian: 'i',
        voiceEnglish: 'e',
        edge: offline,
        piper: { binary: 'piper', modelIndonesian: '/x.onnx' },
      }),
    ).rejects.toThrow('offline');
  });

  it('retries edge once when it fails fast', async () => {
    let calls = 0;
    const a = await speak('hello', {
      voiceIndonesian: 'i',
      voiceEnglish: 'e',
      edge: async () => {
        if (++calls === 1) throw new Error('NoAudioReceived');
        return Buffer.from('mp3');
      },
    });
    expect(calls).toBe(2);
    expect(a.engine).toBe('edge');
  });
  it('uses the reply language it is given, not the guess from a short piece', async () => {
    let used = '';
    await speak('Oke.', {
      voiceIndonesian: 'id-voice',
      voiceEnglish: 'en-voice',
      lang: 'id',
      edge: async (_t, v) => ((used = v), Buffer.from('mp3')),
    });
    expect(used).toBe('id-voice');
  });
  it('streams edge from its first bytes', async () => {
    const a = await speakStream('hello', {
      voiceIndonesian: 'i',
      voiceEnglish: 'e',
      edgeStream: async () => Readable.from([Buffer.from('a'), Buffer.from('b')]),
    });
    expect(a).toMatchObject({ mime: 'audio/mpeg', engine: 'edge' });
    const chunks: Buffer[] = [];
    for await (const c of a.body as Readable) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('ab');
  });
  it('a stream that never starts fails after two tries with the reason', async () => {
    let calls = 0;
    await expect(
      speakStream('hello', {
        voiceIndonesian: 'i',
        voiceEnglish: 'e',
        edgeStream: async () => {
          calls++;
          throw new Error('Edge TTS: NoAudioReceived');
        },
      }),
    ).rejects.toThrow('NoAudioReceived');
    expect(calls).toBe(2);
  });
  it('starts a second edge request when the first stays silent, and stops the slow one', async () => {
    const aborted: number[] = [];
    let n = 0;
    const a = await speakStream('hello', {
      voiceIndonesian: 'i',
      voiceEnglish: 'e',
      hedgeMs: 20,
      edgeStream: (_t, _v, signal) => {
        const me = ++n;
        signal.addEventListener('abort', () => aborted.push(me));
        return me === 1
          ? new Promise<Readable>(() => undefined) // Microsoft never answers this one
          : Promise.resolve(Readable.from([Buffer.from('ok')]));
      },
    });
    expect(a.engine).toBe('edge');
    expect(n).toBe(2);
    expect(aborted).toEqual([1]);
  });
  it('warms edge at most once a minute', () => {
    const t0 = 10_000_000;
    // A missing binary only makes the warm-up fail quietly.
    expect(warmEdge('v', '/nonexistent/edge-tts', t0)).toBe(true);
    expect(warmEdge('v', '/nonexistent/edge-tts', t0 + 30_000)).toBe(false);
    expect(warmEdge('v', '/nonexistent/edge-tts', t0 + 61_000)).toBe(true);
  });
});
