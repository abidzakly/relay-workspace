import { describe, expect, it } from 'vitest';
import { AgentRefusedError, AgentUnreachableError } from '../../hostAgent/client';
import { VoiceRemote } from './remote';

const agent = {} as never; // `run` only hands it to the remote callback

describe('VoiceRemote.run', () => {
  it('without an agent, runs locally', async () => {
    expect(
      await new VoiceRemote(null).run(
        async () => 'remote',
        async () => 'local',
      ),
    ).toBe('local');
  });
  it('with an agent, uses it', async () => {
    const r = new VoiceRemote(agent);
    expect(
      await r.run(
        async () => 'remote',
        async () => 'local',
      ),
    ).toBe('remote');
  });
  it('an unreachable agent falls back to the local tool', async () => {
    const r = new VoiceRemote(agent);
    const got = await r.run(
      async () => {
        throw new AgentUnreachableError('http://host:3002', 'ECONNREFUSED');
      },
      async () => 'local',
    );
    expect(got).toBe('local');
  });
  it('an older agent (404) falls back, and the final error says to restart it', async () => {
    const r = new VoiceRemote(agent);
    await expect(
      r.run(
        async () => {
          throw new AgentRefusedError(404, '{"error":"not found"}');
        },
        async () => {
          throw new Error('whisper-cli was not found');
        },
      ),
    ).rejects.toThrow(/restart `pnpm agent`.*whisper-cli was not found/s);
  });
  it('when both fail the error names both', async () => {
    const r = new VoiceRemote(agent);
    await expect(
      r.run(
        async () => {
          throw new AgentUnreachableError('http://host:3002', 'ECONNREFUSED');
        },
        async () => {
          throw new Error('whisper-cli was not found');
        },
      ),
    ).rejects.toThrow(/pnpm agent.*whisper-cli was not found/s);
  });
  it('the agent answering with a problem is shown as is, with no fallback', async () => {
    const r = new VoiceRemote(agent);
    let local = false;
    await expect(
      r.run(
        async () => {
          throw new AgentRefusedError(
            424,
            JSON.stringify({ error: 'tool_missing', message: 'whisper.cpp is not installed' }),
          );
        },
        async () => {
          local = true;
          return 'x';
        },
      ),
    ).rejects.toThrow('whisper.cpp is not installed');
    expect(local).toBe(false);
  });
});
