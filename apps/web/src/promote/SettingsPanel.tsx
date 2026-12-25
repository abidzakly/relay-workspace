import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { pickBranchName, type PromoteConfig } from '@relay/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { describeError } from '@/lib/api';
import { useSavePromoteConfig } from '@/lib/promoteApi';
import { cn } from '@/lib/utils';

const list = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
const nullable = (s: string): string | null => (s.trim() === '' ? null : s.trim());

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * The repo's promotion settings: detected from the project until saved, kept on this machine. Open by itself when
 * nothing is saved yet or no pre-production branch was found, folded away otherwise.
 */
export function SettingsPanel({
  repo,
  config,
  saved,
}: {
  repo: string;
  config: PromoteConfig;
  saved: boolean;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const save = useSavePromoteConfig(repo);
  const [open, setOpen] = useState(!saved || config.targetBranch === null);
  const [f, setF] = useState(() => ({
    sourceBranch: config.sourceBranch,
    targetBranch: config.targetBranch ?? '',
    prodBranch: config.prodBranch ?? '',
    prodStrategy: config.prodStrategy,
    versionFile: config.versionFile ?? '',
    bump: config.bump,
    pickBranchPrefix: config.pickBranchPrefix,
    versionSourceBranch: config.versionSourceBranch ?? '',
    reviewer: config.reviewer ?? '',
    deployJobs: config.deployJobs.join(', '),
    protectedJobs: config.protectedJobs.join(', '),
  }));
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  const submit = () => {
    const versionFile =
      f.versionFile === '' ? null : (f.versionFile as PromoteConfig['versionFile']);
    save.mutate({
      kind: config.kind,
      sourceBranch: f.sourceBranch.trim(),
      targetBranch: nullable(f.targetBranch),
      prodBranch: nullable(f.prodBranch),
      prodStrategy: f.prodStrategy as PromoteConfig['prodStrategy'],
      versionFile,
      bump: versionFile ? f.bump : 'none',
      pickBranchPrefix: f.pickBranchPrefix.trim(),
      versionSourceBranch: nullable(f.versionSourceBranch),
      reviewer: nullable(f.reviewer),
      deployJobs: list(f.deployJobs),
      protectedJobs: list(f.protectedJobs),
    });
  };

  return (
    <section className="rounded-surface border border-hairline bg-card">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left sm:px-5"
        aria-expanded={open}
        aria-controls={`${uid}-body`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="grid gap-0.5">
          <span className="type-micro">{t('promote.settings.title')}</span>
          <span className="text-xs text-muted-foreground">
            {saved ? t('promote.settings.saved') : t('promote.settings.detected')}
          </span>
        </span>
        <ChevronDown
          className={cn('size-4 transition-transform duration-200', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      <div id={`${uid}-body`} className="collapse-body" data-open={open} inert={!open}>
        <div className="min-h-0 overflow-hidden">
          <form
            className="grid gap-5 border-t border-hairline px-4 py-5 sm:grid-cols-2 sm:px-5"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Field
              id={`${uid}-src`}
              label={t('promote.settings.sourceBranch')}
              hint={t('promote.settings.sourceHint')}
            >
              <Input
                id={`${uid}-src`}
                className="font-mono"
                spellCheck={false}
                value={f.sourceBranch}
                onChange={(e) => set('sourceBranch')(e.target.value)}
              />
            </Field>
            <Field
              id={`${uid}-tgt`}
              label={t('promote.settings.targetBranch')}
              hint={t('promote.settings.targetHint')}
            >
              <Input
                id={`${uid}-tgt`}
                className="font-mono"
                spellCheck={false}
                placeholder="pre-prod"
                value={f.targetBranch}
                onChange={(e) => set('targetBranch')(e.target.value)}
              />
            </Field>
            <Field
              id={`${uid}-prod`}
              label={t('promote.settings.prodBranch')}
              hint={t('promote.settings.prodHint')}
            >
              <Input
                id={`${uid}-prod`}
                className="font-mono"
                spellCheck={false}
                placeholder="production"
                value={f.prodBranch}
                onChange={(e) => set('prodBranch')(e.target.value)}
              />
            </Field>
            <Field
              id={`${uid}-strat`}
              label={t('promote.settings.prodStrategy')}
              hint={t('promote.settings.prodStrategyHint')}
            >
              <Select
                id={`${uid}-strat`}
                value={f.prodStrategy}
                onChange={(e) => set('prodStrategy')(e.target.value)}
              >
                <option value="merge">{t('promote.settings.strategyMerge')}</option>
                <option value="pick">{t('promote.settings.strategyPick')}</option>
              </Select>
            </Field>
            <Field id={`${uid}-vf`} label={t('promote.settings.versionFile')}>
              <Select
                id={`${uid}-vf`}
                value={f.versionFile}
                onChange={(e) => set('versionFile')(e.target.value)}
              >
                <option value="package.json">package.json</option>
                <option value="pubspec.yaml">pubspec.yaml</option>
                <option value="">{t('promote.settings.versionNone')}</option>
              </Select>
            </Field>
            <Field id={`${uid}-bump`} label={t('promote.settings.bump')}>
              <Select
                id={`${uid}-bump`}
                value={f.bump}
                disabled={f.versionFile === ''}
                onChange={(e) => set('bump')(e.target.value)}
              >
                <option value="patch">{t('promote.settings.bumpPatch')}</option>
                <option value="none">{t('promote.settings.bumpNone')}</option>
              </Select>
            </Field>
            <Field
              id={`${uid}-pfx`}
              label={t('promote.settings.pickBranchPrefix')}
              hint={t('promote.settings.pickHint', {
                example: pickBranchName(f.pickBranchPrefix, new Date()),
              })}
            >
              <Input
                id={`${uid}-pfx`}
                className="font-mono"
                spellCheck={false}
                value={f.pickBranchPrefix}
                onChange={(e) => set('pickBranchPrefix')(e.target.value)}
              />
            </Field>
            <Field
              id={`${uid}-vs`}
              label={t('promote.settings.versionSourceBranch')}
              hint={t('promote.settings.versionSourceHint')}
            >
              <Input
                id={`${uid}-vs`}
                className="font-mono"
                spellCheck={false}
                placeholder="preview"
                value={f.versionSourceBranch}
                onChange={(e) => set('versionSourceBranch')(e.target.value)}
              />
            </Field>
            <Field
              id={`${uid}-rv`}
              label={t('promote.settings.reviewer')}
              hint={t('promote.settings.reviewerHint')}
            >
              <Input
                id={`${uid}-rv`}
                spellCheck={false}
                value={f.reviewer}
                onChange={(e) => set('reviewer')(e.target.value)}
              />
            </Field>
            <Field
              id={`${uid}-dj`}
              label={t('promote.settings.deployJobs')}
              hint={t('promote.settings.deployHint')}
            >
              <Input
                id={`${uid}-dj`}
                className="font-mono"
                spellCheck={false}
                value={f.deployJobs}
                onChange={(e) => set('deployJobs')(e.target.value)}
              />
            </Field>
            <Field
              id={`${uid}-pj`}
              label={t('promote.settings.protectedJobs')}
              hint={t('promote.settings.protectedHint')}
            >
              <Input
                id={`${uid}-pj`}
                className="font-mono"
                spellCheck={false}
                value={f.protectedJobs}
                onChange={(e) => set('protectedJobs')(e.target.value)}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? t('promote.settings.saving') : t('promote.settings.save')}
              </Button>
              {save.isSuccess && (
                <span role="status" className="text-xs text-muted-foreground">
                  {t('promote.settings.savedNote')}
                </span>
              )}
            </div>
            {save.isError && (
              <Alert variant="destructive" className="sm:col-span-2">
                <AlertDescription>{describeError(save.error)}</AlertDescription>
              </Alert>
            )}
          </form>
        </div>
      </div>
    </section>
  );
}
