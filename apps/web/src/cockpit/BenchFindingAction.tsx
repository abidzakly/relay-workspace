import { Bug, CheckCircle2, CircleSlash, FlaskConical, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
  benchPath,
  type AcItem,
  type Finding,
  type RelayAction,
  type SessionBenchLink,
} from '@relay/shared';
import { Badge } from '@/components/Badge';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { useFixInSession, useTestBench, useUpdateFinding } from '@/lib/testBenchApi';
import { cn } from '@/lib/utils';
import { FindingDetailDialog } from '@/testBench/FindingDetailDialog';
import { FindingDialog } from '@/testBench/FindingDialog';
import { SEVERITY_BADGE, STATUS_BADGE } from '@/testBench/findingBits';

export type BenchAction = Extract<RelayAction, { kind: 'finding-add' | 'finding-close' }>;

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/**
 * The chat attachment an agent names: by its path, or by its file name (with or without the `user-<n>-` prefix Relay
 * gives saved files). Only files attached in this chat can be picked.
 */
export function chatImageFor(name: string, paths: readonly string[]): string | null {
  const n = name.trim();
  return (
    paths.find((p) => p === n) ??
    paths.find((p) => baseName(p) === baseName(n)) ??
    paths.find((p) => baseName(p).replace(/^user-\d+-/, '') === baseName(n)) ??
    null
  );
}

/**
 * A Test Bench change a Cockpit session proposed (`finding-add`, `finding-close`), applied only on the user's word:
 * a new finding opens the Log finding form filled in (its chat images attached), then offers to fix it in this
 * session; closing one asks first, with the status and reason editable.
 */
export function BenchFindingAction({
  sessionId,
  bench,
  wsId,
  action,
  chatPaths,
  onClose,
}: {
  sessionId: string;
  bench: SessionBenchLink;
  wsId: string | null;
  action: BenchAction;
  /** Files attached in this chat (paths on this machine). */
  chatPaths: readonly string[];
  onClose: () => void;
}) {
  const st = useTestBench(bench.repoId, bench.branch);
  if (action.kind === 'finding-close')
    return (
      <CloseFinding
        sessionId={sessionId}
        bench={bench}
        action={action}
        findings={st.data?.findings}
        loading={st.isPending}
        acText={(key) => st.data?.body?.ac.find((a) => a.key === key)?.text ?? null}
        onClose={onClose}
      />
    );
  return (
    <AddFinding
      sessionId={sessionId}
      bench={bench}
      wsId={wsId}
      action={action}
      chatPaths={chatPaths}
      ac={st.data?.body?.ac ?? []}
      onClose={onClose}
    />
  );
}

function AddFinding({
  sessionId,
  bench,
  wsId,
  action,
  chatPaths,
  ac,
  onClose,
}: {
  sessionId: string;
  bench: SessionBenchLink;
  wsId: string | null;
  action: Extract<BenchAction, { kind: 'finding-add' }>;
  chatPaths: readonly string[];
  ac: AcItem[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fix = useFixInSession(bench.repoId, bench.branch);
  const [files, setFiles] = useState<File[] | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [saved, setSaved] = useState<Finding | null>(null);

  // The images the agent named, read from this chat's attachments before the form opens.
  useEffect(() => {
    let live = true;
    void (async () => {
      const out: File[] = [];
      const lost: string[] = [];
      for (const name of action.images ?? []) {
        const path = chatImageFor(name, chatPaths);
        if (!path) {
          lost.push(name);
          continue;
        }
        try {
          const res = await fetch(
            `/api/cockpit/sessions/${encodeURIComponent(sessionId)}/attachment?path=${encodeURIComponent(path)}`,
            { credentials: 'same-origin' },
          );
          const blob = await res.blob();
          if (!res.ok || !blob.type.startsWith('image/')) throw new Error('not an image');
          out.push(new File([blob], baseName(path).replace(/^user-\d+-/, ''), { type: blob.type }));
        } catch {
          lost.push(name);
        }
      }
      if (!live) return;
      setMissing(lost);
      setFiles(out);
    })();
    return () => {
      live = false;
    };
    // Read once per proposal.
  }, [action]);

  if (saved) {
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-success" aria-hidden />
              {t('cockpit.benchFinding.loggedTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('cockpit.benchFinding.loggedBody', { title: saved.title })}
            </DialogDescription>
          </DialogHeader>
          {fix.error && <p className="text-sm text-destructive">{describeError(fix.error)}</p>}
          <DialogFooter className="flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cockpit.benchFinding.later')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onClose();
                void navigate(benchPath(bench));
              }}
            >
              <FlaskConical className="size-4" aria-hidden /> {t('cockpit.benchFinding.openBench')}
            </Button>
            <Button
              type="button"
              disabled={fix.isPending}
              onClick={() =>
                fix.mutate({ findingIds: [saved.id], sessionId }, { onSuccess: () => onClose() })
              }
            >
              {fix.isPending ? <Spinner className="size-4" /> : <Wrench className="size-4" />}
              {t('cockpit.benchFinding.fixHere')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
  if (!files) {
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bug className="size-5" aria-hidden /> {t('cockpit.benchFinding.preparing')}
            </DialogTitle>
            <DialogDescription className="flex items-center gap-2">
              <Spinner className="size-4" /> {t('cockpit.benchFinding.readingImages')}
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <FindingDialog
      repo={bench.repoId}
      branch={bench.branch}
      ac={ac}
      open
      onOpenChange={(o) => !o && onClose()}
      editing={null}
      defaultAcKey={null}
      wsId={wsId}
      prefill={{
        title: action.title,
        ...(action.severity ? { severity: action.severity } : {}),
        ...(action.description ? { description: action.description } : {}),
        ...(action.steps ? { steps: action.steps } : {}),
        ...(action.expected ? { expected: action.expected } : {}),
        ...(action.actual ? { actual: action.actual } : {}),
      }}
      initialFiles={files}
      originSession={sessionId}
      onSaved={setSaved}
      notice={
        missing.length > 0
          ? t('cockpit.benchFinding.imagesMissing', { names: missing.join(', ') })
          : undefined
      }
    />
  );
}

function CloseFinding({
  sessionId,
  bench,
  action,
  findings,
  loading,
  acText,
  onClose,
}: {
  sessionId: string;
  bench: SessionBenchLink;
  action: Extract<BenchAction, { kind: 'finding-close' }>;
  findings: readonly Finding[] | undefined;
  loading: boolean;
  acText: (key: string | null) => string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const update = useUpdateFinding(bench.repoId, bench.branch);
  const [status, setStatus] = useState<'wontfix' | 'verified'>(action.status);
  const [reason, setReason] = useState(action.reason);
  const [detail, setDetail] = useState<string | null>(null);
  const f = findings?.find((x) => x.id === action.id);
  const shown = detail ? findings?.find((x) => x.id === detail) : undefined;
  const closed = f && (f.status === 'wontfix' || f.status === 'verified');

  if (shown) {
    return (
      <FindingDetailDialog
        f={shown}
        repo={bench.repoId}
        branch={bench.branch}
        acText={acText(shown.acKey)}
        parent={shown.parentId ? findings?.find((x) => x.id === shown.parentId) : undefined}
        followUps={findings?.filter((c) => c.parentId === shown.id) ?? []}
        onOpenFinding={setDetail}
        onOpenChange={(o) => !o && setDetail(null)}
      />
    );
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('cockpit.benchFinding.closeTitle')}</DialogTitle>
          <DialogDescription>{t('cockpit.benchFinding.closeBody')}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <Spinner className="size-5" />
        ) : !f ? (
          <p className="text-sm text-destructive">
            {t('cockpit.benchFinding.notFound', { id: action.id })}
          </p>
        ) : (
          <div className="grid gap-3">
            <div className="grid gap-1.5 rounded-surface border bg-card p-3">
              <p className="text-sm font-medium [overflow-wrap:anywhere]">{f.title}</p>
              <p className="flex flex-wrap items-center gap-1.5 text-xs">
                <Badge variant={SEVERITY_BADGE[f.severity]}>{f.severity}</Badge>
                <Badge variant={STATUS_BADGE[f.status]}>{t(`testBench.status.${f.status}`)}</Badge>
                <button
                  type="button"
                  className="ml-auto text-xs underline-offset-2 hover:underline"
                  onClick={() => setDetail(f.id)}
                >
                  {t('cockpit.benchFinding.seeDetail')}
                </button>
              </p>
            </div>
            {closed && (
              <p className="text-xs text-muted-foreground">
                {t('cockpit.benchFinding.alreadyClosed', {
                  status: t(`testBench.status.${f.status}`),
                })}
              </p>
            )}
            <div
              role="radiogroup"
              aria-label={t('cockpit.benchFinding.closeAs')}
              className="grid grid-cols-2 gap-2"
            >
              {(['wontfix', 'verified'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={status === k}
                  onClick={() => setStatus(k)}
                  className={cn(
                    'grid gap-0.5 rounded-control border p-2 text-left text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    status === k ? 'border-foreground bg-accent' : 'hover:bg-accent/60',
                  )}
                >
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {k === 'wontfix' ? (
                      <CircleSlash className="size-3.5" aria-hidden />
                    ) : (
                      <CheckCircle2 className="size-3.5" aria-hidden />
                    )}
                    {t(`testBench.status.${k}`)}
                  </span>
                  <span className="text-muted-foreground">
                    {t(`cockpit.benchFinding.${k}Hint`)}
                  </span>
                </button>
              ))}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="bench-close-reason">{t('cockpit.benchFinding.reason')}</Label>
              <Textarea
                id="bench-close-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                rows={3}
              />
            </div>
          </div>
        )}
        {update.error && <p className="text-sm text-destructive">{describeError(update.error)}</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('cockpit.benchFinding.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!f || update.isPending}
            onClick={() =>
              f &&
              update.mutate(
                {
                  id: f.id,
                  patch: { status, closeNote: reason.trim(), originSession: sessionId },
                },
                { onSuccess: () => onClose() },
              )
            }
          >
            {update.isPending && <Spinner className="size-4" />}
            {t('cockpit.benchFinding.closeAsButton', { status: t(`testBench.status.${status}`) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
