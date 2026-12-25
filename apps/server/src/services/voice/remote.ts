import {
  AgentRefusedError,
  AgentUnreachableError,
  type HostAgentClient,
} from '../../hostAgent/client';
import { Readable } from 'node:stream';
import type { SpokenAudio, SpokenStream } from './tts';

/**
 * Where whisper.cpp, edge-tts and piper run. In Docker the dashboard has none of them, so they run on the Mac through
 * the host agent. If the agent is away (or older than this Relay), the dashboard tries the local program first and only
 * then reports an error that names both. Without an agent (Relay run directly) everything stays local.
 */
export interface VoiceTools {
  whisper: boolean;
  edge: boolean;
  piper: boolean;
}

export interface VoiceToolsStatus extends VoiceTools {
  /** Where the tools were looked for: the host agent, or this process. */
  via: 'agent' | 'local';
  /** Set when the agent could not be asked, and `via` fell back to local. */
  agentError?: string;
}

/** The agent's `{ error, message }` body as a plain error, so the UI shows "whisper-cli not found…" and not HTTP 424. */
function refusal(e: AgentRefusedError): Error {
  try {
    const body = JSON.parse(e.detail) as { message?: unknown };
    if (typeof body.message === 'string' && body.message) return new Error(body.message);
  } catch {
    /* not JSON */
  }
  return e;
}

export class VoiceRemote {
  constructor(private readonly agent: HostAgentClient | null) {}

  get hasAgent(): boolean {
    return this.agent !== null;
  }

  /**
   * Runs `remote` on the agent. If the agent cannot be reached, or does not know the voice routes yet (an agent from
   * before this Relay), runs `local` instead; when that fails too the error says why both did.
   */
  async run<T>(remote: (a: HostAgentClient) => Promise<T>, local: () => Promise<T>): Promise<T> {
    if (!this.agent) return local();
    try {
      return await remote(this.agent);
    } catch (e) {
      let why: string;
      if (e instanceof AgentUnreachableError) why = e.message;
      else if (e instanceof AgentRefusedError && e.status === 404)
        why =
          'The host agent is older than this Relay and has no voice support: restart `pnpm agent`.';
      else if (e instanceof AgentRefusedError) throw refusal(e);
      else throw e;
      try {
        return await local();
      } catch (le) {
        throw new Error(
          `${why} Trying on this server instead failed too: ${(le as Error).message}`,
          { cause: le },
        );
      }
    }
  }

  transcribe(
    a: HostAgentClient,
    pcmBase64: string,
    model: string,
    prompt?: string,
  ): Promise<{ text: string }> {
    return a.json<{ text: string }>(
      'POST',
      '/v1/voice/transcribe',
      { pcm: pcmBase64, model, ...(prompt ? { prompt } : {}) },
      70_000,
    );
  }

  speak(
    a: HostAgentClient,
    text: string,
    voices: { voiceIndonesian: string; voiceEnglish: string },
  ): Promise<SpokenAudio> {
    return a
      .json<{
        mime: SpokenAudio['mime'];
        sampleRate: number;
        engine: SpokenAudio['engine'];
        audio: string;
      }>('POST', '/v1/voice/speak', { text, ...voices }, 30_000)
      .then((r) => ({ ...r, data: Buffer.from(r.audio, 'base64') }));
  }

  /** The reply as the agent's edge-tts makes it (`speakStream` there). */
  async speakStream(
    a: HostAgentClient,
    text: string,
    voices: { voiceIndonesian: string; voiceEnglish: string; lang?: 'id' | 'en' | undefined },
    signal: AbortSignal,
  ): Promise<SpokenStream> {
    const r = await a.postStream('/v1/voice/speak/stream', { text, ...voices }, signal);
    return {
      mime: r.headers.get('content-type') === 'audio/wav' ? 'audio/wav' : 'audio/mpeg',
      engine: r.headers.get('x-voice-engine') === 'piper' ? 'piper' : 'edge',
      body: Readable.from(r.body),
    };
  }

  /** Warms the agent's edge-tts (fire-and-forget). */
  warm(a: HostAgentClient, voice: string): Promise<void> {
    return a.post('/v1/voice/warm', { voice });
  }

  /** Which tools exist on the agent's machine; null when the agent cannot say. */
  async agentTools(): Promise<{ tools: VoiceTools } | { error: string }> {
    if (!this.agent) return { error: 'no agent' };
    try {
      return {
        tools: await this.agent.json<VoiceTools>('GET', '/v1/voice/tools', undefined, 5_000),
      };
    } catch (e) {
      return {
        error:
          e instanceof AgentRefusedError && e.status === 404 ? 'older agent' : (e as Error).message,
      };
    }
  }
}
