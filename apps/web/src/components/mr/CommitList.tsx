import type { CommitSummary } from '@relay/shared';
import { useTranslation } from 'react-i18next';
import { TimeAgo } from '@/components/TimeAgo';

/** The body of a commit message: everything after the subject line, or null. Pure. */
function bodyOf(c: CommitSummary): string | null {
  const body = (c.message ?? '').split('\n').slice(1).join('\n').trim();
  return body || null;
}

/** A branch's commits, newest first: short sha, subject, author and age; the rest of the message folds open. */
export function CommitList({
  commits,
  total,
}: {
  commits: readonly CommitSummary[];
  /** How many commits the branch has; more than `commits.length` adds an "… and N more" line. */
  total?: number;
}) {
  const { t } = useTranslation();
  if (commits.length === 0)
    return <p className="text-xs text-muted-foreground">{t('mrCreate.commits.none')}</p>;
  const more = (total ?? commits.length) - commits.length;
  return (
    <ol className="grid gap-2">
      {commits.map((c) => {
        const body = bodyOf(c);
        return (
          <li key={c.id} className="grid min-w-0 gap-0.5 text-sm">
            <div className="flex min-w-0 items-baseline gap-2">
              <code className="shrink-0 font-mono text-xs text-muted-foreground">{c.shortId}</code>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.title}</span>
            </div>
            {(c.author || c.createdAt) && (
              <span className="pl-[4.5rem] text-xs text-muted-foreground">
                {c.author}
                {c.author && c.createdAt ? ' · ' : ''}
                {c.createdAt && <TimeAgo at={c.createdAt} />}
              </span>
            )}
            {body && (
              <details className="pl-[4.5rem] text-xs">
                <summary className="cursor-pointer text-muted-foreground">
                  {t('mrCreate.commits.message')}
                </summary>
                <pre className="mt-1 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {body}
                </pre>
              </details>
            )}
          </li>
        );
      })}
      {more > 0 && (
        <li className="text-xs text-muted-foreground">
          {t('mrCreate.commits.more', { count: more })}
        </li>
      )}
    </ol>
  );
}
