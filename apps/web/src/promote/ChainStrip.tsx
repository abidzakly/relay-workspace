import { Rocket } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  isLaneVersion,
  suggestLaneVersion,
  type PromoteChain,
  type PromoteRef,
} from '@relay/shared';
import { Button } from '@/components/ui/button';
import { StatusMark, useStatusWord } from '@/pipelines/look';
import { VersionField } from './VersionField';

function BranchStop({
  r,
  caption,
  next,
}: {
  r: PromoteRef;
  caption: string;
  /** The version the next promotion would set here. */
  next?: string | null;
}) {
  const { t } = useTranslation();
  return (
    <li className="pm-stop">
      <span className="sr-only">{caption}</span>
      <span className="pm-branch">{r.name}</span>
      <span className="pm-version">{r.exists ? (r.version ?? '—') : '—'}</span>
      {!r.exists && <span className="text-xs text-destructive">{t('promote.chain.missing')}</span>}
      {r.exists && r.version === null && (
        <span className="text-xs text-muted-foreground">{t('promote.chain.noVersion')}</span>
      )}
      {next && r.exists && next !== r.version && (
        <span className="pm-next text-xs text-muted-foreground">
          {t('promote.chain.next', { version: next })}
        </span>
      )}
    </li>
  );
}

/** The drawn link between two stops: an ink cable with an arrow head, and what waits on it, if anything. */
function ChainLink({ gap }: { gap?: string | undefined }) {
  return (
    <li className="pm-link" aria-hidden={gap ? undefined : true} data-gap={!!gap}>
      <svg viewBox="0 0 100 12" preserveAspectRatio="none" className="pm-link-line">
        <path d="M 0 6 C 30 10, 70 2, 94 6" />
        <path d="M 88 1.5 L 95 6 L 88 10.5" />
      </svg>
      {gap && <span className="pm-gap">{gap}</span>}
    </li>
  );
}

/**
 * The chain from the merge branch to what is deployed, read left to right: each branch's version, the newest tag, and
 * the deploy jobs of the newest tag pipeline, joined by drawn links. The link from main to pre-prod carries what has not
 * crossed it yet.
 */
export function ChainStrip({
  repo,
  chain,
  canRelease,
  dryRun,
  releasing,
  onRelease,
}: {
  repo: string;
  chain: PromoteChain;
  /** No pick or release is under way, and a Cockpit workspace exists. */
  canRelease: boolean;
  dryRun: boolean;
  releasing: boolean;
  onRelease: (version: string) => void;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const vs = chain.versionSource;
  // The release source (preview) may carry a staging `-alpha` version; pre-prod gets the next release version instead.
  const suggested = suggestLaneVersion({
    target: chain.target?.version,
    source: vs?.version,
    lane: chain.lane,
  });
  const [typed, setTyped] = useState<string | null>(null);
  const version = (typed ?? suggested ?? '').trim();
  const versionOk = isLaneVersion(version);
  const releasable =
    !!vs?.exists && !!vs.version && !!chain.target && vs.version !== chain.target.version;
  const word = useStatusWord();
  const drift = chain.candidates.filter((c) => c.onTarget === null).length;
  return (
    <section aria-label={t('promote.chain.label')}>
      <ol className="pm-chain">
        <BranchStop r={chain.source} caption={t('promote.chain.source')} />
        {chain.target && (
          <>
            <ChainLink
              gap={
                drift > 0
                  ? t('promote.chain.gap', { count: drift, target: chain.target.name })
                  : undefined
              }
            />
            <BranchStop
              r={chain.target}
              caption={t('promote.chain.target')}
              next={
                chain.config.versionFile && chain.config.bump === 'patch'
                  ? suggestLaneVersion({
                      target: chain.target.version,
                      source: chain.source.version,
                      lane: chain.lane,
                    })
                  : null
              }
            />
          </>
        )}
        <ChainLink />
        <li className="pm-stop">
          <span className="pm-branch">{t('promote.chain.tag')}</span>
          <span className="pm-version">{chain.latestTag ?? '—'}</span>
          {!chain.latestTag && (
            <span className="text-xs text-muted-foreground">{t('promote.chain.noTag')}</span>
          )}
        </li>
        <ChainLink />
        <li className="pm-stop">
          {chain.deploys.length === 0 ? (
            <span className="max-w-56 text-sm text-muted-foreground">
              {t('promote.chain.noDeploys')}
            </span>
          ) : (
            <ul className="pm-deploys">
              {chain.deploys.map((d) => (
                <li key={d.jobId}>
                  <Link
                    className="pm-deploy"
                    to={`/pipelines/${encodeURIComponent(repo)}?pipeline=${d.pipelineId}&job=${d.jobId}`}
                    aria-label={t('promote.chain.openDeploy', { name: d.name })}
                  >
                    <StatusMark status={d.status} />
                    <span className="font-medium">{d.name}</span>
                    <span className="text-xs text-muted-foreground">{word(d.status)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </li>
      </ol>
      {releasable && vs && chain.target && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-surface border border-hairline bg-card px-4 py-3">
          <span className="pm-branch mr-auto">
            {t('promote.chain.releaseFrom', { branch: vs.name, version: vs.version })}
          </span>
          {asking ? (
            <span role="group" className="flex flex-wrap items-center gap-2 text-sm">
              <span className="basis-full">
                <VersionField
                  from={chain.target.version}
                  suggested={suggested}
                  value={typed ?? suggested ?? ''}
                  onChange={setTyped}
                />
              </span>
              <span className="max-w-[52ch]">
                {dryRun
                  ? t('promote.chain.releaseConfirmDry', { version })
                  : t('promote.chain.releaseConfirm', {
                      version,
                      source: chain.source.name,
                      target: chain.target.name,
                    })}
              </span>
              <Button
                size="sm"
                disabled={releasing || !versionOk}
                onClick={() => {
                  setAsking(false);
                  onRelease(version);
                }}
              >
                {dryRun ? t('promote.chain.releaseGoDry') : t('promote.chain.releaseGo')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
                {t('promote.chain.releaseKeep')}
              </Button>
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={!canRelease || releasing}
              onClick={() => setAsking(true)}
            >
              <Rocket className="size-3.5" />
              {t('promote.chain.release', {
                version: suggested ?? vs.version,
                target: chain.target.name,
              })}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
