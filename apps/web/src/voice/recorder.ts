/** Microphone capture as 16 kHz mono PCM, in the browser. Nothing is kept beyond what the caller holds. */

export type Frame = (samples: Float32Array) => void;

export interface MicHandle {
  stop: () => void;
}

export async function openMic(onFrame: Frame): Promise<MicHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const ctx = new AudioContext({ sampleRate: 16_000 });
  const src = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(2048, 1, 1);
  node.onaudioprocess = (e) => onFrame(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(node);
  node.connect(ctx.destination);
  return {
    stop: () => {
      node.disconnect();
      src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

export const rms = (a: Float32Array): number => {
  let e = 0;
  for (const x of a) e += x * x;
  return Math.sqrt(e / Math.max(1, a.length));
};

/** Float samples as base64 16-bit little-endian PCM (what the server routes take). */
export function toPcm16Base64(samples: Float32Array): string {
  const b = new Uint8Array(samples.length * 2);
  const v = new DataView(b.buffer);
  samples.forEach((x, i) =>
    v.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, x)) * 32767), true),
  );
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Records one utterance: starts at the first loud frame, ends after `silenceMs` of quiet, or at `maxMs`. */
export function recordUtterance(
  opts: { silenceMs?: number; maxMs?: number; waitMs?: number } = {},
): Promise<Float32Array> {
  const { silenceMs = 900, maxMs = 6000, waitMs = 6000 } = opts;
  return new Promise((resolve, reject) => {
    const chunks: Float32Array[] = [];
    let started = false;
    let quiet = 0;
    let total = 0;
    let waited = 0;
    let floor = 0.01;
    let mic: MicHandle | null = null;
    const finish = () => {
      mic?.stop();
      const out = new Float32Array(total);
      let o = 0;
      for (const c of chunks) {
        out.set(c, o);
        o += c.length;
      }
      resolve(out);
    };
    openMic((f) => {
      const level = rms(f);
      const ms = (f.length / 16_000) * 1000;
      if (!started) {
        floor = Math.max(0.005, floor * 0.95 + level * 0.05);
        waited += ms;
        if (level > floor * 3 + 0.01) started = true;
        else {
          if (waited > waitMs) finish();
          return;
        }
      }
      chunks.push(f);
      total += f.length;
      quiet = level < floor * 2 + 0.008 ? quiet + ms : 0;
      if (quiet >= silenceMs || (total / 16_000) * 1000 >= maxMs) finish();
    })
      .then((m) => (mic = m))
      .catch(reject);
  });
}
