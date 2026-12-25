import { TriangleAlert } from 'lucide-react';
import { SurfaceAgentSwitch } from '@/components/agent/SurfaceAgentSwitch';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Composer } from '@/components/composer/Composer';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { useRestackWithAi } from '@/lib/stackRestackApi';

/**
 * "Resolve with an AI session" for a restack or an MR's conflicts: the risks, then optional notes the agent reads
 * (with the repo's ruleset) before it decides how to resolve anything. The notes box is the MR comment composer:
 * markdown, `@` for a file (the conflicting files first, marked), images by button, paste or drop.
 */
export function RestackAiDialog({
  repo,
  iid,
  ai,
  conflicts,
  title,
  intro,
  extra,
  open,
  onClose,
  before,
}: {
  repo: string;
  iid: number;
  ai: ReturnType<typeof useRestackWithAi>;
  /** Files the restack conflicts on (may be empty). */
  conflicts: readonly string[];
  title: string;
  intro: string;
  /** One more line under the intro, e.g. that a half-done manual restack is dropped. */
  extra?: ReactNode;
  open: boolean;
  onClose: () => void;
  /** Runs before the session starts, e.g. aborting a manual restack in the same workspace. */
  before?: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const notesId = useId();

  const start = async (body: string, done: () => void) => {
    if (before) await before().catch(() => null);
    const notes = body.trim();
    ai.mutate(notes ? { notes } : {}, {
      onSuccess: (r) => {
        done();
        onClose();
        void navigate(
          `/cockpit?ws=${encodeURIComponent(r.workspaceId)}&session=${r.sessionId}&tab=agent`,
        );
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !ai.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{intro}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          {extra}
          <ul className="grid list-disc gap-1 pl-5">
            <li>{t('mrDetail.restack.risk.rewrite')}</li>
            <li>{t('mrDetail.restack.risk.approval')}</li>
            <li>{t('mrDetail.restack.risk.others')}</li>
          </ul>
          <p className="flex items-start gap-1.5 font-medium">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
            {t('mrDetail.restack.risk.ai')}
          </p>
          <div className="grid gap-1">
            <p id={notesId} className="font-medium">
              {t('mrDetail.restack.notesLabel')}
            </p>
            <p className="text-xs text-muted-foreground">{t('mrDetail.restack.notesHint')}</p>
          </div>
          <SurfaceAgentSwitch surface="restack" className="justify-self-start" />
          <div role="group" aria-labelledby={notesId}>
            <Composer
              repo={repo}
              iid={iid}
              conflicts={conflicts}
              fileInsert="path"
              allowEmpty
              placeholder={t('mrDetail.restack.notesPlaceholder')}
              submitLabel={t('mrDetail.restack.aiButton')}
              pending={ai.isPending}
              error={ai.error}
              onSubmit={(body, done) => void start(body, done)}
              onCancel={onClose}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
