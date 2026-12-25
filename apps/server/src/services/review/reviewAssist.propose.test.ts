import { describe, expect, it, vi } from 'vitest';
import { ReviewProposeRequestSchema } from '@relay/shared';
import { PROPOSE_COMMIT_RULE, ReviewAssistService } from './reviewAssist';

function make() {
  const sendToAgent = vi.fn(async () => ({ sessionId: 's1' }));
  const svc = new ReviewAssistService({
    log: { debug: () => undefined, warn: () => undefined } as never,
    ai: {} as never,
    readDiff: (async () => ({ title: 'Fix the trail', files: [] })) as never,
    sendToAgent,
    prepareAgentBranch: async () => ({ workspaceId: 'w' }),
  });
  return { svc, sendToAgent };
}

const req = (extra: Record<string, unknown>) =>
  ReviewProposeRequestSchema.parse({
    source: { kind: 'mr', repoId: 'mobile', iid: 190 },
    scope: 'branch',
    prompt: 'Move the trail state into one place.',
    ...extra,
  });

describe('propose', () => {
  it('sends the prompt with the commit-only rule, for the MR', async () => {
    const { svc, sendToAgent } = make();
    const r = await svc.propose(req({ send: true, newSession: true }));
    expect(r.sent).toBe(true);
    // The prompt the user sees stays as written.
    expect(r.prompt).toBe('Move the trail state into one place.');
    expect(sendToAgent).toHaveBeenCalledWith(
      'w',
      `Move the trail state into one place.\n\n${PROPOSE_COMMIT_RULE}`,
      undefined,
      { mr: { repoId: 'mobile', iid: 190 }, newSession: true },
    );
  });

  it('sends nothing without `send`', async () => {
    const { svc, sendToAgent } = make();
    const r = await svc.propose(req({}));
    expect(r.sent).toBe(false);
    expect(sendToAgent).not.toHaveBeenCalled();
  });
});
