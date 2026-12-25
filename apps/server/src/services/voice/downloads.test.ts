import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { downloadTo } from './modelFetch';
import { DownloadManager } from './downloads';
import { VOICE_MODELS, modelPath } from './modelFetch';
import { NEURAL_BYTES, NEURAL_FILES, NEURAL_ID, hasNeural } from './neuralModels';
import type { VoiceStore } from './voiceStore';

const tmp = () => mkdtempSync(join(tmpdir(), 'dl-'));
const body = (n: number) => Buffer.alloc(n, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A fetch that honours Range, like the model hosts do. */
const rangeFetch = (data: Buffer, seen: Array<string | null> = []): typeof fetch =>
  (async (_u: unknown, init?: RequestInit) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
    seen.push(range);
    if (range) {
      const from = Number(/bytes=(\d+)-/.exec(range)![1]);
      return new Response(data.subarray(from), {
        status: 206,
        headers: { 'content-length': String(data.length - from) },
      });
    }
    return new Response(data, { status: 200, headers: { 'content-length': String(data.length) } });
  }) as never;

describe('downloadTo', () => {
  it('reports progress up to the full size', async () => {
    const dir = tmp();
    const seen: Array<[number, number]> = [];
    await downloadTo('http://x', join(dir, 'f.bin'), rangeFetch(body(1000)), {
      onProgress: (r, t) => seen.push([r, t]),
      expectedBytes: 1000,
    });
    expect(seen.at(-1)).toEqual([1000, 1000]);
    expect(statSync(join(dir, 'f.bin')).size).toBe(1000);
    expect(existsSync(join(dir, 'f.bin.part'))).toBe(false);
  });
  it('resumes from the .part file with a Range request', async () => {
    const dir = tmp();
    const dest = join(dir, 'f.bin');
    const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
    writeFileSync(`${dest}.part`, data.subarray(0, 400));
    const ranges: Array<string | null> = [];
    await downloadTo('http://x', dest, rangeFetch(data, ranges), { expectedBytes: 1000 });
    expect(ranges).toEqual(['bytes=400-']);
    expect(readFileSync(dest).equals(data)).toBe(true);
  });
  it('restarts when the server ignores Range', async () => {
    const dir = tmp();
    const dest = join(dir, 'f.bin');
    writeFileSync(`${dest}.part`, body(400));
    const plain = (async () => new Response(body(1000), { status: 200 })) as never;
    await downloadTo('http://x', dest, plain, { expectedBytes: 1000 });
    expect(statSync(dest).size).toBe(1000);
  });
  it('fails and drops the file when the final size is wrong', async () => {
    const dir = tmp();
    const dest = join(dir, 'f.bin');
    await expect(
      downloadTo('http://x', dest, rangeFetch(body(900)), { expectedBytes: 1000 }),
    ).rejects.toThrow(/expected 1000/);
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });
  it('keeps the .part when aborted', async () => {
    const dir = tmp();
    const dest = join(dir, 'f.bin');
    const ac = new AbortController();
    const slow = (async () => {
      const stream = new ReadableStream({
        async start(c) {
          c.enqueue(body(100));
          await sleep(30);
          ac.abort();
          await sleep(10);
          c.error(new Error('aborted'));
        },
      });
      return new Response(stream, { status: 200 });
    }) as never;
    await expect(downloadTo('http://x', dest, slow, { signal: ac.signal })).rejects.toThrow();
    expect(existsSync(dest)).toBe(false);
  });
});

describe('DownloadManager', () => {
  const store = () => {
    const dir = tmp();
    return {
      dir,
      modelsDir: join(dir, 'models'),
      ensure: () => mkdirSync(join(dir, 'models'), { recursive: true }),
    } as unknown as VoiceStore;
  };
  const m = VOICE_MODELS[0]!;

  it('runs a job to done and reports bytes', async () => {
    const s = store();
    const mgr = new DownloadManager(s, rangeFetch(body(m.bytes)));
    const job = mgr.start(m.id);
    expect(job.status).toBe('running');
    for (let i = 0; i < 200 && job.status === 'running'; i++) await sleep(20);
    expect(job.status).toBe('done');
    expect(mgr.list().find((j) => j.id === m.id)?.received).toBe(m.bytes);
  }, 20_000);

  it('lists a half file as paused after a restart, and resumes it', async () => {
    const s = store();
    s.ensure();
    writeFileSync(`${modelPath(s, m)}.part`, body(1000));
    const ranges: Array<string | null> = [];
    const mgr = new DownloadManager(s, rangeFetch(body(m.bytes), ranges));
    const paused = mgr.list().find((j) => j.id === m.id)!;
    expect(paused).toMatchObject({ status: 'paused', received: 1000 });
    const job = mgr.start(m.id);
    for (let i = 0; i < 200 && job.status === 'running'; i++) await sleep(20);
    expect(ranges[0]).toBe('bytes=1000-');
    expect(job.status).toBe('done');
  }, 20_000);

  it('cancel stops the job and removes the half file', async () => {
    const s = store();
    const never = ((_u: unknown, init?: RequestInit) =>
      new Promise((_r, rej) =>
        init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))),
      )) as never;
    const mgr = new DownloadManager(s, never);
    s.ensure();
    writeFileSync(`${modelPath(s, m)}.part`, body(10));
    const job = mgr.start(m.id);
    expect(mgr.cancel(m.id)).toBe(true);
    await sleep(120);
    expect(job.status).toBe('cancelled');
    expect(existsSync(`${modelPath(s, m)}.part`)).toBe(false);
  });

  it('a failed download says why and can be started again', async () => {
    const s = store();
    const bad = (async () => new Response('no', { status: 503 })) as never;
    const mgr = new DownloadManager(s, bad);
    const job = mgr.start(m.id);
    await sleep(50);
    expect(job.status).toBe('failed');
    expect(job.error).toMatch(/503/);
    expect(mgr.start(m.id).status).toBe('running');
  });
});

describe('neural wake download', () => {
  it('fetches the three files and counts their bytes together', async () => {
    const dir = tmp();
    const s = {
      dir,
      modelsDir: join(dir, 'models'),
      ensure: () => mkdirSync(join(dir, 'models'), { recursive: true }),
    } as unknown as VoiceStore;
    const bytes = new Map(NEURAL_FILES.map((f) => [f.file, f.bytes]));
    const fetchFn = (async (u: string) => {
      const n = bytes.get(String(u).split('/').pop()!)!;
      return new Response(body(n), { status: 200, headers: { 'content-length': String(n) } });
    }) as never;
    const mgr = new DownloadManager(s, fetchFn);
    expect(mgr.known(NEURAL_ID)).toBe(true);
    const job = mgr.start(NEURAL_ID);
    for (let i = 0; i < 100 && job.status === 'running'; i++) await sleep(20);
    expect(job.status).toBe('done');
    expect(job.total).toBe(NEURAL_BYTES);
    expect(hasNeural(s)).toBe(true);
  });
});
