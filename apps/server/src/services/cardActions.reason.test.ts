import { afterEach, describe, expect, it, vi } from 'vitest';
import { CardActions, CardActionError, type CardNotionPort } from './cardActions';
import { cards } from '../db/schema';
import { makeCtx, type TestCtx } from '../testing/ctx';
import { NotionApiError } from './notionService';
import { buildStateSnapshot, NO_SYNC_STATUS } from './stateSnapshot';

const CARD = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const STATUSES = ['Backlog', 'In Progress', 'Hold', 'Complete', 'Ready to Test'];

const prop = {
  id: 'st',
  name: 'Status',
  type: 'status' as const,
  options: STATUSES.map((name) => ({ id: name.toLowerCase(), name })),
};

function notionPort(): CardNotionPort & { now: string } {
  const port = {
    now: 'In Progress',
    readPageStatus: vi.fn(async () => ({
      id: CARD,
      name: port.now,
      optionId: 'opt',
      lastEditedAt: 2,
      archived: false,
    })),
    resolveStatusOption: vi.fn(async (name: string) => {
      const option = prop.options.find((o) => o.name === name);
      if (!option) return { ok: false as const, reason: 'option_missing' as const };
      return { ok: true as const, prop, option };
    }),
    statusProperty: vi.fn() as unknown as CardNotionPort['statusProperty'],
    setPageStatus: vi.fn(async (_id: string, _p: unknown, optionId: string | null) => {
      port.now = prop.options.find((o) => o.id === optionId)?.name ?? port.now;
      return { id: CARD, name: port.now, optionId, lastEditedAt: 3, archived: false };
    }),
    addPageComment: vi.fn(async () => {}),
  };
  return port;
}

function seed(ctx: TestCtx, opts: { dryRun?: boolean } = {}) {
  const base = ctx.store.getGlobalStored();
  ctx.store.saveGlobal(
    {
      ...base,
      dryRun: opts.dryRun ?? false,
      notion: { ...base.notion, statuses: STATUSES },
    },
    undefined,
  );
  ctx.app.db
    .insert(cards)
    .values({ id: CARD, title: 'Weather', status: 'In Progress', lastEditedAt: 1, syncedAt: 1 })
    .run();
}

describe('CardActions: statuses that need a reason', () => {
  let ctx: TestCtx;
  afterEach(() => {
    ctx?.cleanup();
    vi.restoreAllMocks();
  });

  const actions = (port: CardNotionPort) =>
    new CardActions({
      config: ctx.store,
      audit: ctx.audit,
      store: ctx.app,
      notion: port,
      log: ctx.log,
    });

  it('flags the preview and refuses a write without a reason, keeping the token', async () => {
    ctx = makeCtx();
    seed(ctx);
    const port = notionPort();
    const a = actions(port);
    const pv = await a.previewStatus(CARD, 'hold');
    expect(pv.reasonRequired).toBe(true);
    await expect(
      a.setStatus(CARD, { status: 'Hold', confirmToken: pv.confirmToken }),
    ).rejects.toMatchObject({ code: 'reason_required', status: 400 });
    expect(port.addPageComment).not.toHaveBeenCalled();
    expect(port.setPageStatus).not.toHaveBeenCalled();
    // The refusal came before the token was spent: the same confirmation still works with a reason.
    const out = await a.setStatus(CARD, {
      status: 'Hold',
      confirmToken: pv.confirmToken,
      reason: 'waiting for the API',
    });
    expect(out.reason).toBe('waiting for the API');
  });

  it('posts the comment before the status, and records the reason in the audit and the snapshot', async () => {
    ctx = makeCtx();
    seed(ctx);
    const port = notionPort();
    const a = actions(port);
    const pv = await a.previewStatus(CARD, 'Hold');
    const out = await a.setStatus(CARD, {
      status: 'Hold',
      confirmToken: pv.confirmToken,
      reason: ' waiting for the API ',
    });
    expect(port.addPageComment).toHaveBeenCalledWith(CARD, 'Moved to Hold: waiting for the API');
    const commentAt = vi.mocked(port.addPageComment).mock.invocationCallOrder[0]!;
    const statusAt = vi.mocked(port.setPageStatus).mock.invocationCallOrder[0]!;
    expect(commentAt).toBeLessThan(statusAt);
    expect(ctx.audit.get(out.auditId)?.after).toMatchObject({
      status: 'Hold',
      reason: 'waiting for the API',
    });
    const snap = buildStateSnapshot(ctx.app, [], NO_SYNC_STATUS(), 10, ctx.store.getGlobal());
    expect(snap.cards.find((c) => c.id === CARD)?.statusReason).toBe('waiting for the API');
  });

  it('leaves the status alone when Notion refuses the comment', async () => {
    ctx = makeCtx();
    seed(ctx);
    const port = notionPort();
    vi.mocked(port.addPageComment).mockRejectedValue(
      new NotionApiError('forbidden', 403, '/comments', 'restricted_resource'),
    );
    const a = actions(port);
    const pv = await a.previewStatus(CARD, 'Hold');
    const err = await a
      .setStatus(CARD, { status: 'Hold', confirmToken: pv.confirmToken, reason: 'why' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CardActionError);
    expect((err as CardActionError).code).toBe('notion_comment_forbidden');
    expect(port.setPageStatus).not.toHaveBeenCalled();
  });

  it('posts no comment in dry-run, and a status without a reason ignores one', async () => {
    ctx = makeCtx();
    seed(ctx, { dryRun: true });
    const port = notionPort();
    const a = actions(port);
    const pv = await a.previewStatus(CARD, 'Hold');
    await a.setStatus(CARD, { status: 'Hold', confirmToken: pv.confirmToken, reason: 'why' });
    expect(port.addPageComment).not.toHaveBeenCalled();

    const pv2 = await a.previewStatus(CARD, 'Complete');
    expect(pv2.reasonRequired).toBe(false);
    const out = await a.setStatus(CARD, {
      status: 'Complete',
      confirmToken: pv2.confirmToken,
      reason: 'stray',
    });
    expect(out.reason).toBeNull();
  });
});
