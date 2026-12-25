import { Wand2 } from 'lucide-react';
import { DialogAgentSwitch } from '@/components/agent/DialogAgentSwitch';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { agentModelLabel, type AgentKind } from '@relay/shared';
import { useAgentPicker } from '@/lib/agentPicker';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import {
  briefAttachments,
  BriefFields,
  EMPTY_BRIEF,
  briefFigmaProblem,
  figmaRequest,
  figmaWriteRequest,
  type Brief,
} from '@/cockpit/CardBrief';
import { DirtyTreePanel } from '@/cockpit/DirtyTreePanel';
import { ApiError, describeError } from '@/lib/api';
import { useWorkspaces } from '@/lib/cockpitApi';
import { useBranchRevise, useMrRevise, type ReviseResult } from '@/lib/workflowApi';
import { Spinner } from '@/components/loading';

/**
 * "Make more changes" on a draft MR (`iid`), or "Propose changes" on Create MR (`iid` null, the branch has no MR yet):
 * the same brief as Start on the Board (instructions, Figma, files), then a NEW agent session on that branch. No branch
 * is picked: the session stays on `branch`. The agent plans first and commits; it never pushes, so I review and test
 * before the MR gets the commits.
 */
export function MrReviseDialog({
  repo,
  iid,
  branch,
  open,
  onClose,
}: {
  repo: string;
  /** null = Propose changes on Create MR: no MR exists yet. */
  iid: number | null;
  branch: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mrRevise = useMrRevise();
  const branchRevise = useBranchRevise();
  const revise = iid === null ? branchRevise : mrRevise;
  const workspaces = useWorkspaces();
  const ws = workspaces.data?.find((w) => w.repoId === repo && w.kind === 'repo') ?? null;
  const [brief, setBrief] = useState<Brief>(EMPTY_BRIEF);
  const [agentPick, setAgentPick] = useState<AgentKind | null>(null);
  const [modelPick, setModelPick] = useState<string | null>(null);
  const [encoding, setEncoding] = useState(false);
  const [encodeError, setEncodeError] = useState<string | null>(null);

  const { agent, model, models, agents, cfg } = useAgentPicker(agentPick, modelPick);

  const busy = revise.isPending || encoding;
  const figmaProblem = briefFigmaProblem(brief);
  const treeDirty = revise.error instanceof ApiError && revise.error.code === 'ws_dirty';

  const go = async () => {
    setEncoding(true);
    setEncodeError(null);
    let attachments;
    try {
      attachments = await briefAttachments(brief.files);
    } catch (e) {
      setEncodeError(t('mrCreate.revise.readError', { error: (e as Error).message }));
      return;
    } finally {
      setEncoding(false);
    }
    const body = {
      repoId: repo,
      agent,
      model,
      ...(brief.extraPrompt.trim() ? { extraPrompt: brief.extraPrompt.trim() } : {}),
      ...figmaRequest(brief),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...figmaWriteRequest(brief, agent),
    };
    const done = {
      onSuccess: (r: ReviseResult) => {
        onClose();
        void navigate(
          `/cockpit?ws=${encodeURIComponent(r.workspaceId)}&session=${r.sessionId}&tab=agent`,
        );
      },
    };
    if (iid === null) branchRevise.mutate({ ...body, branch }, done);
    else mrRevise.mutate({ ...body, iid }, done);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {iid === null ? t('mrCreate.revise.titlePropose') : t('mrCreate.revise.titleMore')}
          </DialogTitle>
          <DialogDescription>
            <Trans
              i18nKey="mrCreate.revise.description"
              values={{ branch }}
              components={[<span className="font-mono text-xs [overflow-wrap:anywhere]" />]}
            />
          </DialogDescription>
        </DialogHeader>

        {workspaces.isSuccess && !ws ? (
          <p className="text-sm text-muted-foreground">{t('mrCreate.revise.noWorkspace')}</p>
        ) : (
          <div className="grid gap-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs text-muted-foreground">
                {t('mrCreate.revise.agent')}
                <DialogAgentSwitch
                  surface="mrRevise"
                  value={agent}
                  kinds={agents}
                  onChange={(k) => {
                    setAgentPick(k);
                    setModelPick(null);
                  }}
                />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                {t('mrCreate.revise.model')}
                <Select
                  value={model}
                  disabled={busy}
                  title={
                    agent === 'claude' && cfg && model === cfg.planModel && cfg.execModel !== model
                      ? t('mrCreate.revise.modelTitle', {
                          exec: cfg.execModel,
                          effort: cfg.execEffort,
                        })
                      : undefined
                  }
                  onChange={(e) => setModelPick(e.target.value)}
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  {!models.some((m) => m.id === model) && (
                    <option value={model}>{agentModelLabel(model)}</option>
                  )}
                </Select>
              </label>
            </div>

            {ws && (
              <BriefFields
                workspaceId={ws.id}
                agent={agent}
                value={brief}
                onChange={setBrief}
                disabled={busy}
                instructionsPlaceholder={
                  iid === null
                    ? t('mrCreate.revise.placeholderBranch')
                    : t('mrCreate.revise.placeholderMr')
                }
              />
            )}

            {revise.error && !treeDirty && (
              <p className="text-sm text-destructive">{describeError(revise.error)}</p>
            )}
            {encodeError && <p className="text-sm text-destructive">{encodeError}</p>}
            {treeDirty && ws && (
              <DirtyTreePanel workspaceId={ws.id} disabled={busy} onCleared={() => void go()} />
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                {t('mrCreate.revise.cancel')}
              </Button>
              <Button
                type="button"
                disabled={busy || !ws || !!figmaProblem}
                onClick={() => void go()}
              >
                {busy ? (
                  <Spinner className="size-4" aria-hidden />
                ) : (
                  <Wand2 className="size-4" aria-hidden />
                )}
                {t('mrCreate.revise.start')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
