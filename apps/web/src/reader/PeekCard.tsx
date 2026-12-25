import { ArrowRight, Bot, ExternalLink, GitPullRequest, LayoutGrid, ScanEye } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { StateCard, StateMr } from '@relay/shared';
import { Badge, MrStateBadge } from '@/components/Badge';
import { PipelineBadge } from '@/components/MrBits';
import type { Entity, EntityIndex } from './entities';

const mrPath = (mr: StateMr) => `/mrs/${encodeURIComponent(mr.repoId)}/${mr.iid}`;

/**
 * What a ticket key, branch or MR link in a document points at, from the snapshot the app already holds: status first,
 * then the few places to go next. Card and MR text is shown as it comes from Notion and GitLab.
 */
export function PeekCard({ entity, index }: { entity: Entity; index: EntityIndex }) {
  return entity.kind === 'ticket' ? (
    <TicketPeek card={entity.card} mrs={index.mrsOfCard(entity.card)} />
  ) : (
    <MrPeek mr={entity.mr} card={index.cardOfMr(entity.mr)} />
  );
}

function TicketPeek({ card, mrs }: { card: StateCard; mrs: StateMr[] }) {
  const { t } = useTranslation();
  const meta = [
    card.assignees.length ? card.assignees.join(', ') : t('shell.reader.peek.unassigned'),
    card.sprint,
    card.point != null && t('shell.reader.peek.points', { count: card.point }),
  ].filter(Boolean);
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {card.type && (
          <span className="font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
            {card.type}
          </span>
        )}
        {card.status && <Badge variant="outline">{card.status}</Badge>}
      </div>
      <p className="text-sm leading-snug font-medium text-foreground">{card.title}</p>
      <p className="text-xs text-muted-foreground">{meta.join(' · ')}</p>
      {mrs.length ? (
        <ul className="grid gap-1 border-t border-hairline pt-2">
          {mrs.slice(0, 3).map((mr) => (
            <li key={`${mr.repoId}!${mr.iid}`}>
              <Link
                to={mrPath(mr)}
                className="flex min-w-0 items-center gap-2 rounded-control text-xs hover:text-foreground"
              >
                <MrStateBadge state={mr.derivedState} />
                <span className="truncate text-muted-foreground">
                  {mr.repoId} !{mr.iid}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-hairline pt-2 text-xs text-muted-foreground">
          {t('shell.reader.peek.noMr')}
        </p>
      )}
      <Actions>
        <PeekLink to={`/board?card=${encodeURIComponent(card.id)}`} icon={LayoutGrid}>
          {t('shell.reader.peek.openOnBoard')}
        </PeekLink>
        {card.url && (
          <PeekLink href={card.url} icon={ExternalLink}>
            {t('shell.reader.peek.openInNotion')}
          </PeekLink>
        )}
        <PeekLink to={`/cockpit?startCard=${encodeURIComponent(card.id)}`} icon={Bot}>
          {t('shell.reader.peek.startInCockpit')}
        </PeekLink>
      </Actions>
    </>
  );
}

function MrPeek({ mr, card }: { mr: StateMr; card: StateCard | null }) {
  const { t } = useTranslation();
  // Many MRs are titled with their branch name; the card's title then says more.
  const titledByBranch = mr.title.trim() === mr.sourceBranch;
  const title = titledByBranch && card ? card.title : mr.title;
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
          {mr.repoId} !{mr.iid}
        </span>
        <MrStateBadge state={mr.derivedState} />
        {mr.state === 'opened' && <PipelineBadge pipeline={mr.headPipeline} />}
      </div>
      <p className="text-sm leading-snug font-medium [overflow-wrap:anywhere] text-foreground">
        {title}
      </p>
      <p className="flex min-w-0 items-center gap-1 font-mono text-micro text-muted-foreground">
        <span className="truncate" title={mr.sourceBranch}>
          {mr.sourceBranch}
        </span>
        <ArrowRight aria-hidden className="size-3 shrink-0" />
        <span className="shrink-0">{mr.targetBranch}</span>
      </p>
      {mr.author && (
        <p className="text-xs text-muted-foreground">
          {t('shell.reader.peek.by', { name: mr.author })}
        </p>
      )}
      <Actions>
        <PeekLink to={mrPath(mr)} icon={GitPullRequest}>
          {t('shell.reader.peek.openMr')}
        </PeekLink>
        {mr.state === 'opened' && (
          <PeekLink to={`/review/${encodeURIComponent(mr.repoId)}/mr/${mr.iid}`} icon={ScanEye}>
            {t('shell.reader.peek.review')}
          </PeekLink>
        )}
        {mr.webUrl && (
          <PeekLink href={mr.webUrl} icon={ExternalLink}>
            {t('shell.reader.peek.openInGitlab')}
          </PeekLink>
        )}
      </Actions>
    </>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="-mx-1 -mb-1 flex flex-wrap gap-0.5 pt-1">{children}</div>;
}

const PEEK_LINK =
  'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

function PeekLink({
  to,
  href,
  icon: Icon,
  children,
}: {
  to?: string;
  href?: string;
  icon: typeof ExternalLink;
  children: ReactNode;
}) {
  const body = (
    <>
      <Icon aria-hidden className="size-3.5" />
      {children}
    </>
  );
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={PEEK_LINK}>
      {body}
    </a>
  ) : (
    <Link to={to!} className={PEEK_LINK}>
      {body}
    </Link>
  );
}
