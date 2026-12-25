import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isLaneVersion,
  pickBranchName,
  suggestLaneVersion,
  type PromoteChain,
} from '@relay/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describeError } from '@/lib/api';
import { VersionField } from './VersionField';

/**
 * What the pick will do, before it does it: the branch, the picks in order, the bump, the MR, and the git commands, the
 * same steps as the team's script. One press starts the whole run; dry-run says plainly that nothing will leave.
 */
export function ConfirmPick({
  open,
  onOpenChange,
  chain,
  picks,
  dryRun,
  busy,
  error,
  onGo,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  chain: PromoteChain;
  picks: readonly number[];
  dryRun: boolean;
  busy: boolean;
  error: unknown;
  /** The version the person chose; undefined when there is no bump. */
  onGo: (version: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const cfg = chain.config;
  const target = cfg.targetBranch ?? '';
  const byIid = new Map(chain.candidates.map((c) => [c.iid, c]));
  const branch = pickBranchName(cfg.pickBranchPrefix, new Date());
  const from = chain.target?.version ?? null;
  const bumps = !!from && !!cfg.versionFile && cfg.bump === 'patch';
  const suggested = bumps
    ? suggestLaneVersion({ target: from, source: chain.source.version, lane: chain.lane })
    : null;
  const [typed, setTyped] = useState<string | null>(null);
  const version = (typed ?? suggested ?? '').trim();
  const versionOk = !bumps || isLaneVersion(version);
  const to = bumps && versionOk && version !== '' ? version : null;
  const title = `Cherry-pick: ${picks.length} MR${picks.length === 1 ? '' : 's'} to ${target}${to ? ` v${to}` : ''}`;
  const commands = [
    'git fetch origin',
    `git worktree add -b ${branch} <worktree> origin/${target}`,
    ...(to
      ? [
          `# ${cfg.versionFile}: ${from} -> ${to}`,
          `git commit -m "chore: bump version ${from} -> ${to}"`,
        ]
      : []),
    ...picks.map((iid) => {
      const c = byIid.get(iid);
      return `git cherry-pick -x -m 1 ${c?.pickSha?.slice(0, 12) ?? '?'}   # ${c?.label ?? iid}`;
    }),
    ...(dryRun ? [] : [`git push -u origin ${branch}`]),
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {dryRun ? t('promote.confirm.titleDry') : t('promote.confirm.title', { target })}
          </DialogTitle>
          <DialogDescription>{t('promote.confirm.description')}</DialogDescription>
        </DialogHeader>
        <dl className="grid gap-4 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
          <dt className="type-micro pt-0.5">{t('promote.confirm.branch')}</dt>
          <dd className="pb-label">{branch}</dd>
          <dt className="type-micro pt-0.5">{t('promote.confirm.picks')}</dt>
          <dd>
            <ol className="grid gap-1">
              {picks.map((iid, i) => {
                const c = byIid.get(iid);
                return (
                  <li key={iid} className="flex min-w-0 gap-2">
                    <span className="pb-num">{String(i + 1).padStart(2, '0')}</span>
                    <span className="pb-label shrink-0">{c?.label}</span>
                    <span className="truncate">{c?.title}</span>
                  </li>
                );
              })}
            </ol>
          </dd>
          {bumps && (
            <>
              <dt className="type-micro pt-0.5">{t('promote.confirm.bump')}</dt>
              <dd>
                <VersionField
                  label={cfg.versionFile ?? undefined}
                  from={from}
                  suggested={suggested}
                  value={typed ?? suggested ?? ''}
                  onChange={setTyped}
                />
              </dd>
            </>
          )}
          <dt className="type-micro pt-0.5">{t('promote.confirm.mr')}</dt>
          <dd>
            {t('promote.confirm.mrLine', { title, target })}
            {cfg.reviewer && (
              <span className="text-muted-foreground">
                {' '}
                · {t('promote.confirm.reviewer', { name: cfg.reviewer })}
              </span>
            )}
          </dd>
        </dl>
        <div className="grid gap-1.5">
          <p className="type-micro">{t('promote.confirm.commands')}</p>
          <pre className="max-h-48 overflow-auto rounded-surface bg-terminal p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-terminal-foreground">
            {commands.join('\n')}
          </pre>
        </div>
        {dryRun && (
          <Alert variant="warning">
            <AlertDescription>{t('promote.confirm.dryRun')}</AlertDescription>
          </Alert>
        )}
        {error !== null && error !== undefined && (
          <Alert variant="destructive">
            <AlertDescription>{describeError(error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            {t('promote.confirm.cancel')}
          </Button>
          <Button
            disabled={busy || picks.length === 0 || !versionOk}
            onClick={() => onGo(to ?? undefined)}
          >
            {dryRun ? t('promote.confirm.goDry') : t('promote.confirm.go')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
