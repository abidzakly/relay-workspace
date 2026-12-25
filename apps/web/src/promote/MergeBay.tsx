import { GitPullRequestArrow } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isLaneVersion, suggestLaneVersion, type PromoteChain } from '@relay/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { VersionField } from './VersionField';

/**
 * Pre-prod to prod as a whole (the merge strategy): what pre-prod has that prod does not, the version prod will carry
 * (pre-prod's as tested, build +1, editable), and one press that opens the MR. Merging it, and the pipeline or build
 * after, follow in the run panel.
 */
export function MergeBay({
  chain,
  canStart,
  dryRun,
  busy,
  error,
  onGo,
}: {
  chain: PromoteChain;
  canStart: boolean;
  dryRun: boolean;
  busy: boolean;
  error: unknown;
  onGo: (version: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const source = chain.source.name;
  const target = chain.target?.name ?? '';
  const waiting = chain.candidates.filter((c) => c.onTarget === null);
  const bumps = !!chain.config.versionFile;
  const suggested = bumps
    ? suggestLaneVersion({
        target: chain.target?.version,
        source: chain.source.version,
        lane: 'prod',
      })
    : null;
  const [typed, setTyped] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const version = (typed ?? suggested ?? '').trim();
  const versionOk = !bumps || isLaneVersion(version);

  return (
    <section className="grid gap-5" aria-label={t('promote.merge.label', { source, target })}>
      <div className="grid gap-2">
        <h2 className="text-lg font-semibold">
          {waiting.length > 0
            ? t('promote.merge.waiting', { count: waiting.length, source, target })
            : t('promote.merge.none', { source, target })}
        </h2>
        {waiting.length > 0 && (
          <ul className="grid gap-1 text-sm">
            {waiting.slice(0, 12).map((c) => (
              <li key={c.iid} className="flex min-w-0 gap-2">
                <span className="pb-label shrink-0">{c.label}</span>
                <span className="truncate text-muted-foreground">{c.title}</span>
              </li>
            ))}
            {waiting.length > 12 && (
              <li className="text-xs text-muted-foreground">
                {t('promote.merge.more', { count: waiting.length - 12 })}
              </li>
            )}
          </ul>
        )}
      </div>

      {bumps && (
        <VersionField
          label={chain.config.versionFile ?? undefined}
          from={chain.target?.version ?? null}
          suggested={suggested}
          value={typed ?? suggested ?? ''}
          onChange={setTyped}
        />
      )}

      <div className="pb-footer" data-bottom-bar>
        <p className="mr-auto max-w-[60ch] text-sm text-muted-foreground">
          {asking
            ? dryRun
              ? t('promote.merge.confirmDry', { source, target })
              : t('promote.merge.confirm', { source, target, version: version || '—' })
            : t('promote.merge.explain', { source, target })}
        </p>
        {asking ? (
          <span className="flex gap-2">
            <Button
              disabled={busy || !versionOk}
              onClick={() => {
                setAsking(false);
                onGo(bumps ? version : undefined);
              }}
            >
              <GitPullRequestArrow className="size-3.5" />
              {dryRun ? t('promote.merge.goDry') : t('promote.merge.go')}
            </Button>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              {t('promote.merge.keep')}
            </Button>
          </span>
        ) : (
          <Button disabled={!canStart || busy || !versionOk} onClick={() => setAsking(true)}>
            <GitPullRequestArrow className="size-3.5" />
            {t('promote.merge.open', { target })}
          </Button>
        )}
      </div>
      {error !== null && error !== undefined && (
        <Alert variant="destructive">
          <AlertDescription>{describeError(error)}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
