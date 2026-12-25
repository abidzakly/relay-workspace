import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hasModel, modelById, modelPath } from '../services/voice/modelFetch';
import { findPiper, piperConfig } from '../services/voice/piperVoices';
import { findWhisper, transcribe, WhisperMissingError } from '../services/voice/stt';
import { edgeSynthesize, findEdgeTts, speak, speakStream, warmEdge } from '../services/voice/tts';
import type { ModelsHome } from '../services/voice/voiceStore';
import { pcm16ToFloat } from '../services/voice/wav';

/**
 * Host agent voice routes. whisper.cpp, edge-tts and piper run on the Mac (or Windows PC) that runs the agent, next to
 * Metal and the user's own installs: the dashboard in Docker has none of them. The dashboard never sends a path: it
 * names a model by id and the agent finds the file in its own voice folder (the same folder, `./data/voice`, that the
 * container mounts). Audio is processed in memory and dropped; nothing is stored here.
 */

const MAX_BODY = 4 * 1024 * 1024; // 15 s of command audio is ~640 KB as base64; the default 1 MB is too tight.

const TranscribeBody = z.object({
  pcm: z.string().min(1).max(900_000), // base64 16-bit 16 kHz mono, as the dashboard route takes it
  model: z.string().max(64),
  prompt: z.string().max(200).optional(),
});
const SpeakBody = z.object({
  text: z.string().trim().min(1).max(1500),
  voiceIndonesian: z.string().max(80),
  voiceEnglish: z.string().max(80),
  lang: z.enum(['id', 'en']).optional(),
});

export function registerVoiceAgentRoutes(app: FastifyInstance, home: ModelsHome): void {
  app.get('/v1/voice/tools', async () => ({
    whisper: findWhisper() !== null,
    edge: findEdgeTts() !== null,
    piper: findPiper() !== null,
  }));

  app.post('/v1/voice/transcribe', { bodyLimit: MAX_BODY }, async (req, reply) => {
    const parsed = TranscribeBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(422).send({ error: 'invalid_request', message: 'Invalid request.' });
    const m = modelById(parsed.data.model);
    if (!m || !hasModel(home, m))
      return reply.code(409).send({
        error: 'no_model',
        message: `The speech model "${parsed.data.model}" is not in the voice folder on this machine.`,
      });
    try {
      const text = await transcribe(pcm16ToFloat(Buffer.from(parsed.data.pcm, 'base64')), {
        binary: findWhisper() ?? 'whisper-cli',
        model: modelPath(home, m),
        ...(parsed.data.prompt ? { prompt: parsed.data.prompt } : {}),
      });
      return { text };
    } catch (e) {
      if (e instanceof WhisperMissingError)
        return reply.code(424).send({ error: 'tool_missing', message: e.message });
      return reply.code(502).send({ error: 'stt_failed', message: (e as Error).message });
    }
  });

  app.post('/v1/voice/speak', { bodyLimit: MAX_BODY }, async (req, reply) => {
    const parsed = SpeakBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(422).send({ error: 'invalid_request', message: 'Invalid request.' });
    const b = parsed.data;
    const edge = findEdgeTts() ?? 'edge-tts';
    try {
      const a = await speak(b.text, {
        voiceIndonesian: b.voiceIndonesian,
        voiceEnglish: b.voiceEnglish,
        piper: piperConfig(home),
        edge: (t, v, s) => edgeSynthesize(t, v, s, edge),
      });
      return {
        mime: a.mime,
        sampleRate: a.sampleRate,
        engine: a.engine,
        audio: a.data.toString('base64'),
      };
    } catch (e) {
      return reply.code(502).send({ error: 'tts_failed', message: (e as Error).message });
    }
  });

  // The reply as it is made: Edge's MP3 from its first bytes (the dashboard pipes it on to the browser).
  app.post('/v1/voice/speak/stream', { bodyLimit: MAX_BODY }, async (req, reply) => {
    const parsed = SpeakBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(422).send({ error: 'invalid_request', message: 'Invalid request.' });
    const b = parsed.data;
    const ac = new AbortController();
    // The response side: a POST's request stream closes as soon as its body is read.
    reply.raw.on('close', () => ac.abort());
    try {
      const a = await speakStream(
        b.text,
        {
          voiceIndonesian: b.voiceIndonesian,
          voiceEnglish: b.voiceEnglish,
          lang: b.lang,
          piper: piperConfig(home),
          binary: findEdgeTts() ?? 'edge-tts',
        },
        ac.signal,
      );
      return reply.type(a.mime).header('x-voice-engine', a.engine).send(a.body);
    } catch (e) {
      return reply.code(502).send({ error: 'tts_failed', message: (e as Error).message });
    }
  });

  app.post('/v1/voice/warm', async (req) => {
    const voice = z.object({ voice: z.string().max(80) }).safeParse(req.body);
    if (voice.success) warmEdge(voice.data.voice, findEdgeTts() ?? 'edge-tts');
    return { ok: true };
  });
}
