import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSaveGlobal, useSettings } from '@/lib/settingsApi';
import { chatAllows, setChatAllows } from './actionsAllow';

type Scope = 'chat' | 'all';

/**
 * The confirm before a suggested reply moves a Chat session to Allow everything, with "Don't ask again" for this chat
 * or for all chats. `allow()` resolves true at once when either choice was made before.
 */
export function useAllowConfirm(sessionId: string) {
  const auto = useSettings().data?.agentModels.actionsAutoAllow === true;
  const save = useSaveGlobal();
  const [label, setLabel] = useState<string | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const allow = useCallback(
    (actionLabel: string) => {
      if (auto || chatAllows(sessionId)) return Promise.resolve(true);
      resolver.current?.(false);
      setLabel(actionLabel);
      return new Promise<boolean>((resolve) => {
        resolver.current = resolve;
      });
    },
    [auto, sessionId],
  );

  const settle = (ok: boolean, remember: Scope | null) => {
    if (ok && remember === 'chat') setChatAllows(sessionId, true);
    if (ok && remember === 'all') {
      save.mutate({
        patch: (s) => ({ ...s, agentModels: { ...s.agentModels, actionsAutoAllow: true } }),
      });
    }
    resolver.current?.(ok);
    resolver.current = null;
    setLabel(null);
  };

  const allowDialog = <AllowActionDialog key={label ?? 'closed'} label={label} onSettle={settle} />;
  return { allow, allowDialog };
}

function AllowActionDialog({
  label,
  onSettle,
}: {
  label: string | null;
  onSettle: (ok: boolean, remember: Scope | null) => void;
}) {
  const { t } = useTranslation();
  const [remember, setRemember] = useState(false);
  const [scope, setScope] = useState<Scope>('chat');
  return (
    <Dialog open={label !== null} onOpenChange={(o) => !o && onSettle(false, null)}>
      {label !== null && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl normal-case tracking-[-0.02em]">
              {t('cockpit.actions.allow.title')}
            </DialogTitle>
            <DialogDescription>{t('cockpit.actions.allow.body', { label })}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />
              {t('cockpit.actions.allow.remember')}
            </label>
            <fieldset
              disabled={!remember}
              className="grid gap-1.5 pl-6 disabled:opacity-50"
              aria-label={t('cockpit.actions.allow.scope')}
            >
              {(['chat', 'all'] as const).map((v) => (
                <label key={v} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="allow-scope"
                    value={v}
                    checked={scope === v}
                    onChange={() => setScope(v)}
                  />
                  {t(`cockpit.actions.allow.scopes.${v}`)}
                </label>
              ))}
            </fieldset>
            {remember && scope === 'all' && (
              <p className="text-xs text-muted-foreground">{t('cockpit.actions.allow.allHint')}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onSettle(false, null)}>
              {t('shell.confirm.cancel')}
            </Button>
            <Button autoFocus onClick={() => onSettle(true, remember ? scope : null)}>
              {t('cockpit.actions.allow.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
