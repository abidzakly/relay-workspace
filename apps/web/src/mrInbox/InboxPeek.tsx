import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LoadingBlock, SkeletonLines } from '@/components/loading';
import {
  ArrowRight,
  CircleAlert,
  FileMinus,
  FilePen,
  FilePlus,
  FileSymlink,
  MessageSquareWarning,
  ShieldCheck,
} from 'lucide-react';
import type { InboxMr, MrFile } from '@relay/shared';
import { Avatar } from '@/components/mr/Avatar';
import { useUserLabel } from '@/components/MrBits';
import { TimeAgo } from '@/components/TimeAgo';
import { describeError } from '@/lib/api';
import { useMrDetail } from '@/lib/mrApi';
import { cn } from '@/lib/utils';

const FILE_ICON: Record<MrFile['kind'], typeof FilePen> = {
  added: FilePlus,
  modified: FilePen,
  renamed: FileSymlink,
  deleted: FileMinus,
};
const FILE_TONE: Record<MrFile['kind'], string> = {
  added: 'text-success',
  modified: 'text-river-ink',
  renamed: 'text-plum-ink',
  deleted: 'text-destructive',
};

/** Strip the markdown noise from a note so a snippet reads as plain text (it is rendered as text, never HTML). */
const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' … ')
    .replace(/[`*_>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * What opening the MR would show, in place: changed files, the latest open thread, and the merge check. Reads the
 * detail endpoint (cache + a live GitLab read) only once the peek is opened.
 */
export function InboxPeek({ m, search }: { m: InboxMr; search: string }) {
  const { t } = useTranslation();
  const label = useUserLabel();
  const q = useMrDetail(m.repoId, m.iid);
  if (q.isPending) {
    return (
      <LoadingBlock
        label={t('mrInbox.peek.loading')}
        skeleton={<SkeletonLines count={3} />}
        className="p-1 [&_p]:text-xs"
      />
    );
  }
  if (q.error) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-destructive">
        <CircleAlert aria-hidden className="size-3.5" />
        {t('mrInbox.peek.error')}: {describeError(q.error)}
      </p>
    );
  }
  const d = q.data;
  const files = d.files.files;
  const open = d.discussions.threads.filter((th) => th.resolvable && !th.resolved);
  const latest = [...open].sort(
    (a, b) => (b.notes.at(-1)?.createdAt ?? 0) - (a.notes.at(-1)?.createdAt ?? 0),
  )[0];
  const note = latest?.notes.at(-1);
  const gate = d.approvals.gate;
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="grid content-start gap-1.5">
        <h4 className="text-xs font-semibold">
          {files.length
            ? t('mrInbox.peek.files', { count: files.length })
            : t('mrInbox.peek.noFiles')}
        </h4>
        <ul className="grid gap-0.5">
          {files.slice(0, 6).map((f) => {
            const Icon = FILE_ICON[f.kind];
            const name = f.path.split('/').pop() ?? f.path;
            const dir = f.path.slice(0, f.path.length - name.length);
            return (
              <li
                key={f.path}
                className="flex min-w-0 items-center gap-1.5 font-mono text-xs"
                title={`${f.path} (${t(`mrInbox.peek.kind.${f.kind}`)})`}
              >
                <Icon aria-hidden className={cn('size-3.5 shrink-0', FILE_TONE[f.kind])} />
                <span className="min-w-0 truncate">
                  <span className="text-muted-foreground">{dir}</span>
                  {name}
                </span>
              </li>
            );
          })}
        </ul>
        {files.length > 6 && (
          <p className="text-xs text-muted-foreground">
            {t('mrInbox.peek.filesMore', { count: files.length - 6 })}
          </p>
        )}
        {d.files.source !== 'live' && (
          <p className="text-micro text-muted-foreground">{t('mrInbox.peek.cached')}</p>
        )}
      </section>

      <section className="grid content-start gap-3">
        <div className="grid gap-1.5">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold">
            <MessageSquareWarning aria-hidden className="size-3.5 text-warning" />
            {t('mrInbox.peek.thread')}
          </h4>
          {note ? (
            <div className="flex gap-2 rounded-lg bg-muted/60 p-2">
              <Avatar name={note.authorName ?? note.author} src={note.avatar ?? null} size="sm" />
              <div className="min-w-0 text-xs">
                <p className="text-muted-foreground">
                  {note.author ? label(note.author) : ''} · <TimeAgo at={note.createdAt} />
                </p>
                <p className="line-clamp-3 [overflow-wrap:anywhere]">{plain(note.body)}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t('mrInbox.peek.noThreads')}</p>
          )}
        </div>
        <div className="grid gap-1">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold">
            <ShieldCheck
              aria-hidden
              className={cn('size-3.5', gate.allowed ? 'text-success' : 'text-destructive')}
            />
            {t('mrInbox.peek.gate')}
          </h4>
          {gate.allowed ? (
            <p className="text-xs text-success">{t('mrInbox.peek.gateOk')}</p>
          ) : (
            <ul className="grid gap-0.5 text-xs text-muted-foreground">
              {gate.reasons.slice(0, 3).map((r) => (
                <li key={r.code} className="flex gap-1.5">
                  <span
                    aria-hidden
                    className="mt-1.5 size-1 shrink-0 rounded-full bg-destructive"
                  />
                  {r.message}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Link
          to={{ pathname: `/mrs/${m.repoId}/${m.iid}`, search }}
          className="inline-flex items-center gap-1 justify-self-start text-xs font-medium text-primary-ink underline-offset-4 hover:underline"
        >
          {t('mrInbox.peek.openFull')}
          <ArrowRight aria-hidden className="size-3" />
        </Link>
      </section>
    </div>
  );
}
