import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CiVariable } from '@relay/shared';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeError } from '@/lib/api';
import { CrystalTrigger } from '@/components/glass/CrystalTrigger';
import { useVisual } from '@/lib/visuals';
import { useCiAction, useCiRefs } from '@/lib/ciApi';

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Run the project's own pipeline on a ref, with optional variables. The dialog says exactly what will be sent before
 * anything is; with dry-run on the button says it simulates.
 */
export function RunDialog({
  repo,
  open,
  onOpenChange,
  initialRef,
  dryRun,
  onStarted,
}: {
  repo: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialRef: string;
  dryRun: boolean;
  onStarted: (pipelineId: number | null) => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const refs = useCiRefs(open ? repo : null);
  const action = useCiAction(repo);
  const [typedRef, setRef] = useState<string | null>(initialRef || null);
  // Empty: the project's default branch, once GitLab says which it is.
  const ref = typedRef ?? refs.data?.defaultBranch ?? '';
  const showVisual = useVisual('pipelines');
  const [vars, setVars] = useState<CiVariable[]>([]);
  const filled = vars.filter((v) => v.key.trim() !== '');
  const badKey = filled.some((v) => !KEY_RE.test(v.key.trim()));
  const ready = ref.trim() !== '' && !badKey && !action.isPending;
  const keys = filled.map((v) => v.key.trim()).join(', ');

  const submit = () => {
    if (!ready) return;
    action.mutate(
      {
        kind: 'run',
        ref: ref.trim(),
        variables: filled.map((v) => ({ key: v.key.trim(), value: v.value })),
      },
      {
        onSuccess: (r) => {
          onStarted(r.pipeline?.id ?? null);
          onOpenChange(false);
          setVars([]);
        },
      },
    );
  };

  const options = [
    ...(refs.data?.defaultBranch ? [refs.data.defaultBranch] : []),
    ...(refs.data?.branches ?? []),
    ...(refs.data?.tags ?? []),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('pipelines.runDialog.title')}</DialogTitle>
          <DialogDescription>{t('pipelines.runDialog.description')}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${uid}-ref`}>{t('pipelines.runDialog.ref')}</Label>
            <Input
              id={`${uid}-ref`}
              list={`${uid}-refs`}
              value={ref}
              autoComplete="off"
              spellCheck={false}
              placeholder={t('pipelines.runDialog.refPlaceholder')}
              className="font-mono"
              onChange={(e) => setRef(e.target.value)}
            />
            <datalist id={`${uid}-refs`}>
              {[...new Set(options)].map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          </div>

          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-medium">
              {t('pipelines.runDialog.variables')}
            </legend>
            {vars.map((v, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-2">
                <Input
                  aria-label={t('pipelines.runDialog.key')}
                  placeholder={t('pipelines.runDialog.key')}
                  value={v.key}
                  spellCheck={false}
                  className="font-mono"
                  aria-invalid={v.key.trim() !== '' && !KEY_RE.test(v.key.trim())}
                  onChange={(e) =>
                    setVars((all) =>
                      all.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)),
                    )
                  }
                />
                <Input
                  aria-label={t('pipelines.runDialog.value')}
                  placeholder={t('pipelines.runDialog.value')}
                  value={v.value}
                  spellCheck={false}
                  className="font-mono"
                  onChange={(e) =>
                    setVars((all) =>
                      all.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                    )
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('pipelines.runDialog.remove')}
                  onClick={() => setVars((all) => all.filter((_, j) => j !== i))}
                >
                  <X className="size-4" />
                </Button>
              </div>
            ))}
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setVars((all) => [...all, { key: '', value: '' }])}
              >
                <Plus className="size-3.5" />
                {t('pipelines.runDialog.addVariable')}
              </Button>
            </div>
          </fieldset>

          {showVisual && (
            <CrystalTrigger
              ready={ready}
              busy={action.isPending}
              failed={action.isError}
              labels={[ref.trim() || '—']}
              action={
                dryRun
                  ? t('pipelines.runDialog.holdDry', { ref: ref.trim() })
                  : t('pipelines.runDialog.hold', { ref: ref.trim() })
              }
              lockedHint={t('pipelines.runDialog.holdLocked')}
              onFire={submit}
            />
          )}

          <div className="grid gap-1 rounded-surface border border-hairline bg-card p-3 text-sm">
            <p>
              {t('pipelines.runDialog.preview', { ref: ref.trim() || '—' })}
              {filled.length > 0 &&
                ` ${t('pipelines.runDialog.previewVars', { count: filled.length, keys })}`}
            </p>
            <p className="text-xs text-muted-foreground">{t('pipelines.runDialog.newest')}</p>
            <p className="text-xs text-muted-foreground">{t('pipelines.runDialog.auditNote')}</p>
          </div>

          {action.isError && (
            <Alert variant="destructive">
              <AlertDescription>{describeError(action.error)}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('pipelines.runDialog.cancel')}
            </Button>
            <Button type="submit" disabled={!ready}>
              {dryRun ? t('pipelines.runDialog.submitDry') : t('pipelines.runDialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
