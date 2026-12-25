import { useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Check, MessageSquareReply, RotateCcw, Send } from 'lucide-react';
import { createContext, useContext, useState, type ContextType } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { MrReplyResult, MrResolveResult, ThreadReplyDraft } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { describeError, post } from '@/lib/api';
import { useWsRun, useWsStatus } from '@/lib/cockpitApi';
import { mrKeys } from '@/lib/mrApi';
import { cn } from '@/lib/utils';

/**
 * The agent's draft replies to the MR's reviewer threads (the ` ```relay-replies ` block that ends a thread fix): one
 * editable reply per thread, then one click pushes the branch and posts them. Nothing goes to GitLab before that
 * click. What was sent is kept in this browser, so a reload never posts twice.
 */

/** The MR and workspace of the session, when it is linked to an MR; null otherwise (no card). */
export const ThreadReplyTarget = createContext<{
  sessionId: string;
  repoId: string;
  iid: number;
  workspaceId: string;
} | null>(null);

interface RowState {
  /** The user's edit; absent while the draft is untouched. */
  text?: string;
  /** Left out of the send. */
  skip?: boolean;
  /** Resolve the thread once the reply is posted. */
  resolve?: boolean;
  sent?: boolean;
  resolved?: boolean;
}
type Saved = Record<string, RowState>;

const storeKey = (sessionId: string) => `thread-replies:${sessionId}`;

function load(sessionId: string): Saved {
  try {
    return JSON.parse(localStorage.getItem(storeKey(sessionId)) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

function save(sessionId: string, v: Saved): void {
  try {
    localStorage.setItem(storeKey(sessionId), JSON.stringify(v));
  } catch {
    /* private mode: the card still works until the page reloads */
  }
}

/** The run's output, cut to its end (where git writes the error). */
const tail = (s: string) => s.trim().slice(-1_500);

export function ThreadReplies({ drafts }: { drafts: readonly ThreadReplyDraft[] }) {
  const target = useContext(ThreadReplyTarget);
  if (!target || drafts.length === 0) return null;
  return <Card target={target} drafts={drafts} />;
}

function Card({
  target,
  drafts,
}: {
  target: NonNullable<ContextType<typeof ThreadReplyTarget>>;
  drafts: readonly ThreadReplyDraft[];
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const status = useWsStatus(target.workspaceId);
  const runner = useWsRun(target.workspaceId);
  const [rows, setRows] = useState<Saved>(() => load(target.sessionId));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pushError, setPushError] = useState<string | null>(null);

  const patch = (id: string, p: Partial<RowState>) =>
    setRows((cur) => {
      const next = { ...cur, [id]: { ...cur[id], ...p } };
      save(target.sessionId, next);
      return next;
    });
  const textOf = (d: ThreadReplyDraft) => rows[d.discussion]?.text ?? d.reply;
  const pending = drafts.filter((d) => !rows[d.discussion]?.sent && !rows[d.discussion]?.skip);
  const ready = pending.filter((d) => textOf(d).trim().length > 0);
  const st = status.data;
  const mustPush = !!st?.branch && (st.ahead > 0 || st.upstream === null);
  const mrPath = `/mrs/${encodeURIComponent(target.repoId)}/${target.iid}`;

  const send = async (only?: string) => {
    if (busy) return;
    setBusy(true);
    setPushError(null);
    try {
      if (mustPush) {
        let r;
        try {
          r = await runner.mutateAsync('git push -u origin HEAD');
        } catch (e) {
          setPushError(describeError(e));
          return;
        }
        if (r.timedOut || r.exitCode !== 0) {
          setPushError(tail(r.output) || t('cockpit.threadReplies.pushFailed'));
          return;
        }
      }
      // Retry: that one thread (its reply may be sent and only the resolve failed).
      const list = only ? drafts.filter((d) => d.discussion === only) : ready;
      for (const d of list) {
        const id = d.discussion;
        setErrors(({ [id]: _old, ...rest }) => rest);
        try {
          if (!rows[id]?.sent) {
            await post<MrReplyResult>(
              `/api/mrs/${encodeURIComponent(target.repoId)}/${target.iid}/reply`,
              {
                discussionId: id,
                body: textOf(d).trim(),
              },
            );
            patch(id, { sent: true });
          }
          if (rows[id]?.resolve && !rows[id]?.resolved) {
            await post<MrResolveResult>(
              `/api/mrs/${encodeURIComponent(target.repoId)}/${target.iid}/resolve`,
              { discussionId: id, resolved: true },
            );
            patch(id, { resolved: true });
          }
        } catch (e) {
          setErrors((cur) => ({ ...cur, [id]: describeError(e) }));
        }
      }
      void qc.invalidateQueries({ queryKey: mrKeys.detail(target.repoId, target.iid) });
    } finally {
      setBusy(false);
    }
  };

  const allSent = drafts.every((d) => rows[d.discussion]?.sent);
  return (
    <section
      aria-label={t('cockpit.threadReplies.title')}
      className="grid gap-3 rounded-xl border bg-muted/30 p-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <MessageSquareReply className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="min-w-0 flex-1 text-sm font-medium">{t('cockpit.threadReplies.title')}</p>
        <Link
          to={mrPath}
          className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {t('cockpit.threadReplies.openMr', { iid: target.iid })}
        </Link>
      </div>
      <p className="text-xs text-muted-foreground">{t('cockpit.threadReplies.hint')}</p>

      <ol className="grid gap-3">
        {drafts.map((d) => {
          const id = d.discussion;
          const r = rows[id] ?? {};
          const text = textOf(d);
          const edited = r.text !== undefined && r.text !== d.reply;
          const error = errors[id];
          return (
            <li key={id} className={cn('grid gap-1.5', r.skip && !r.sent && 'opacity-60')}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="font-medium">#{d.thread}</span>
                {d.reviewer && <span className="text-muted-foreground">@{d.reviewer}</span>}
                {d.commit && (
                  <code className="rounded bg-muted px-1.5 py-px font-mono">
                    {d.commit.slice(0, 8)}
                  </code>
                )}
                {edited && !r.sent && (
                  <span className="text-muted-foreground">
                    · {t('cockpit.threadReplies.edited')}
                  </span>
                )}
                <span className="ml-auto flex items-center gap-3">
                  {r.sent ? (
                    <span className="flex items-center gap-1 text-success">
                      <Check className="size-3.5" aria-hidden />
                      {r.resolved
                        ? t('cockpit.threadReplies.sentResolved')
                        : t('cockpit.threadReplies.sent')}
                    </span>
                  ) : (
                    <>
                      <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                        <Switch
                          checked={!!r.resolve}
                          disabled={busy || !!r.skip}
                          onCheckedChange={(on) => patch(id, { resolve: on })}
                        />
                        {t('cockpit.threadReplies.resolve')}
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                        <Switch
                          checked={!r.skip}
                          disabled={busy}
                          onCheckedChange={(on) => patch(id, { skip: !on })}
                        />
                        {t('cockpit.threadReplies.include')}
                      </label>
                    </>
                  )}
                </span>
              </div>
              <Textarea
                value={text}
                readOnly={r.sent}
                disabled={busy || (!!r.skip && !r.sent)}
                aria-label={t('cockpit.threadReplies.replyLabel', { n: d.thread })}
                onChange={(e) => patch(id, { text: e.target.value })}
                className={cn('min-h-16 text-sm', r.sent && 'bg-transparent text-muted-foreground')}
                rows={Math.min(8, Math.max(2, text.split('\n').length))}
              />
              {edited && !r.sent && !busy && (
                <button
                  type="button"
                  onClick={() => patch(id, { text: undefined })}
                  className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="size-3" aria-hidden />
                  {t('cockpit.threadReplies.restore')}
                </button>
              )}
              {error && (
                <p className="flex flex-wrap items-center gap-2 text-xs text-destructive">
                  {t('cockpit.threadReplies.failed', { error })}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    disabled={busy}
                    onClick={() => void send(id)}
                  >
                    {t('cockpit.threadReplies.retry')}
                  </Button>
                </p>
              )}
            </li>
          );
        })}
      </ol>

      {pushError && (
        <div className="grid gap-1">
          <p className="text-xs text-destructive">{t('cockpit.threadReplies.pushFailed')}</p>
          <pre className="max-h-40 overflow-auto rounded-lg bg-muted p-2 font-mono text-xs whitespace-pre-wrap text-destructive [overflow-wrap:anywhere]">
            {pushError}
          </pre>
        </div>
      )}

      {!allSent && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            size="sm"
            disabled={busy || ready.length === 0 || status.isLoading}
            aria-busy={busy}
            onClick={() => void send()}
          >
            {busy ? (
              <Spinner className="size-3.5" aria-hidden />
            ) : mustPush ? (
              <ArrowUp className="size-3.5" aria-hidden />
            ) : (
              <Send className="size-3.5" aria-hidden />
            )}
            {busy
              ? t('cockpit.threadReplies.sending')
              : mustPush
                ? t('cockpit.threadReplies.pushAndSend', { count: ready.length })
                : t('cockpit.threadReplies.send', { count: ready.length })}
          </Button>
        </div>
      )}
    </section>
  );
}
