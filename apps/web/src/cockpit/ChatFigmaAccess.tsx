import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PenTool } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  parseFigmaUrl,
  type FigmaBridgeStatus,
  type SessionFigmaAccess,
  type SessionFigmaAccessPatch,
} from '@relay/shared';
import { Button } from '@/components/ui/button';
import { describeError, get, put } from '@/lib/api';
import { sessionKeys } from '@/lib/sessionApi';

/**
 * A chat's Figma switch. The agent reads Figma by default; when the user pastes a Figma link it offers to let the
 * agent edit those files. Changing it stops the agent between turns, and its next message resumes the same
 * conversation with the new tools.
 */

const e = encodeURIComponent;
const accessKey = (id: string) => ['cockpit', 'session-figma', id] as const;

function useFigmaAccess(sessionId: string) {
  return useQuery({
    queryKey: accessKey(sessionId),
    queryFn: () => get<SessionFigmaAccess>(`/api/cockpit/sessions/${e(sessionId)}/figma`),
    staleTime: 30_000,
  });
}

function useSetFigmaAccess(sessionId: string) {
  const qc = useQueryClient();
  return useMutation<SessionFigmaAccess, Error, SessionFigmaAccessPatch>({
    mutationFn: (patch) => put(`/api/cockpit/sessions/${e(sessionId)}/figma`, patch),
    onSuccess: (next) => {
      qc.setQueryData(accessKey(sessionId), next);
      void qc.invalidateQueries({ queryKey: sessionKeys.list });
    },
  });
}

function useBridgeStatus(enabled: boolean) {
  return useQuery({
    queryKey: ['figma', 'status'],
    queryFn: () => get<FigmaBridgeStatus>('/api/figma/status'),
    refetchInterval: enabled ? 10_000 : false,
    enabled,
  });
}

/** The Figma files linked in a text, in order, each once. */
function linkedFileKeys(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')]*figma\.com\/[^\s<>"')]+/gi)) {
    const key = parseFigmaUrl(m[0])?.fileKey;
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

/** Whether the session may already edit this file. */
const canEdit = (a: SessionFigmaAccess, key: string) =>
  a.write && (a.fileKeys.length === 0 || a.fileKeys.includes(key));

/**
 * Shown over the composer when the draft links a Figma file the agent may not edit yet: the file's name and whether
 * the bridge has it open, and a button to allow edits in it. "Read only" hides it for those files.
 */
export function FigmaLinkPrompt({
  sessionId,
  text,
  working,
}: {
  sessionId: string;
  text: string;
  working: boolean;
}) {
  const { t } = useTranslation();
  const keys = useMemo(() => linkedFileKeys(text), [text]);
  const access = useFigmaAccess(sessionId);
  const set = useSetFigmaAccess(sessionId);
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  const a = access.data;
  const want = a?.available ? keys.filter((k) => !canEdit(a, k) && !dismissed.includes(k)) : [];
  const bridge = useBridgeStatus(want.length > 0);
  if (!a || want.length === 0) return null;
  const files = bridge.data?.files ?? [];
  const named = want.map((k) => ({ key: k, file: files.find((f) => f.fileKey === k) ?? null }));
  const closed = named.filter((n) => !n.file);
  const bridgeDown = bridge.data?.bridge === 'down';
  const blocked = working || set.isPending || bridgeDown || closed.length > 0 || !bridge.data;
  const allow = () =>
    set.mutate({
      write: true,
      // Edits stay limited to the files the user named: those already allowed plus these.
      fileKeys: [...new Set([...(a.write ? a.fileKeys : []), ...want])],
    });
  return (
    <div className="mx-3 mt-3 grid gap-2 rounded-xl border bg-muted/40 px-3 py-2.5 text-xs">
      <div className="flex items-start gap-2">
        <PenTool className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <div className="grid min-w-0 gap-0.5">
          <span className="font-medium text-foreground">
            {named.map((n) => n.file?.fileName ?? n.key).join(', ')}
          </span>
          <span className="text-muted-foreground">
            {bridgeDown
              ? t('cockpit.chats.figma.bridgeDown')
              : !bridge.data
                ? t('cockpit.chats.figma.checking')
                : closed.length > 0
                  ? t('cockpit.chats.figma.notOpen')
                  : working
                    ? t('cockpit.chats.figma.waitTurn')
                    : t('cockpit.chats.figma.ask')}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="h-7 px-2.5 text-xs" disabled={blocked} onClick={allow}>
          {t('cockpit.chats.figma.allow', { count: want.length })}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2.5 text-xs"
          onClick={() => setDismissed((d) => [...d, ...want])}
        >
          {t('cockpit.chats.figma.readOnly')}
        </Button>
        {set.error && <span className="text-destructive">{describeError(set.error)}</span>}
      </div>
    </div>
  );
}
