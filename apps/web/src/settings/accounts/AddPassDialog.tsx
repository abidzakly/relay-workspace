import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, ExternalLink, KeyRound, LogIn } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ACCOUNT_HUES,
  AGENT_KINDS,
  AGENT_LABELS,
  type AccountHue,
  type AccountLoginState,
  type AgentKind,
} from '@relay/shared';
import { AgentGlyph, AgentSeal, HUE_FILL, HUE_INK } from '@/components/agent/agentLook';
import { LoadStage } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { loginApi, useAddAccount, useSetAccountKey } from '@/lib/accountsApi';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { toastCopied } from '@/components/toast';

/**
 * A new pass, in three steps: which agent, what to call it (label and ink), then how it signs in: inside Relay (the
 * agent's own login, its link and code shown here) or with an API key. The login step polls the host until the agent
 * says who signed in, then stamps the pass. `signIn` reopens the dialog on its last step for an existing pass.
 */
export function AddPassDialog({
  open,
  onOpenChange,
  initialKind,
  signIn,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialKind?: AgentKind;
  /** Sign an existing pass in again (or replace its key). */
  signIn?: {
    id: string;
    kind: AgentKind;
    label: string;
    hue: AccountHue;
    method: 'login' | 'apiKey' | 'default';
  } | null;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const add = useAddAccount();
  const setKey = useSetAccountKey();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [kind, setKind] = useState<AgentKind>(initialKind ?? 'claude');
  const [label, setLabel] = useState('');
  const [hue, setHue] = useState<AccountHue>('river');
  const [method, setMethod] = useState<'login' | 'apiKey'>('login');
  const [key, setKeyText] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [login, setLogin] = useState<AccountLoginState | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const poll = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setLogin(null);
    setCode('');
    setKeyText('');
    if (signIn) {
      setKind(signIn.kind);
      setLabel(signIn.label);
      setHue(signIn.hue);
      setMethod(signIn.method === 'apiKey' ? 'apiKey' : 'login');
      setAccountId(signIn.id);
      setStep(2);
    } else {
      setKind(initialKind ?? 'claude');
      setLabel('');
      setHue(ACCOUNT_HUES[Math.floor(Math.random() * (ACCOUNT_HUES.length - 1))]!);
      setMethod('login');
      setAccountId(null);
      setStep(0);
    }
  }, [open, signIn, initialKind]);

  // Stop polling, and cancel a login still waiting, when the dialog closes.
  useEffect(() => {
    if (open) return;
    window.clearInterval(poll.current);
    if (accountId && login && !login.done)
      void loginApi.cancel(accountId, login.id).catch(() => {});
  }, [open]);

  useEffect(() => () => window.clearInterval(poll.current), []);

  const startPolling = (id: string, loginId: string) => {
    window.clearInterval(poll.current);
    poll.current = window.setInterval(async () => {
      try {
        const s = await loginApi.state(id, loginId);
        setLogin(s);
        if (s.done) window.clearInterval(poll.current);
      } catch {
        window.clearInterval(poll.current);
      }
    }, 1200);
  };

  const ensureAccount = async (): Promise<string> => {
    if (accountId) return accountId;
    const a = await add.mutateAsync({
      kind,
      label: label.trim() || t('accounts.add.defaultLabel'),
      hue,
      method,
      ...(method === 'apiKey' ? { key: key.trim() } : {}),
    });
    setAccountId(a.id);
    return a.id;
  };

  const beginLogin = async () => {
    setError(null);
    try {
      const id = await ensureAccount();
      const s = await loginApi.start(id);
      setLogin(s);
      startPolling(id, s.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const saveKey = async () => {
    setError(null);
    try {
      if (accountId) await setKey.mutateAsync({ id: accountId, key: key.trim() });
      else await ensureAccount();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const sendCode = async () => {
    if (!accountId || !login || !code.trim()) return;
    setError(null);
    try {
      setLogin(await loginApi.input(accountId, login.id, code.trim()));
      setCode('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const slide = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, x: 24 },
        animate: { opacity: 1, x: 0 },
        exit: { opacity: 0, x: -24 },
      };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl gap-5 overflow-hidden">
        <div className="grid gap-1 pr-8">
          <DialogTitle className="text-lg font-semibold">
            {signIn
              ? t('accounts.add.signInTitle', { label: signIn.label })
              : t('accounts.add.titleLead')}{' '}
            {!signIn && (
              <span className="type-accent text-2xl">{t('accounts.add.titleAccent')}</span>
            )}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('accounts.add.description')}
          </DialogDescription>
        </div>
        {!signIn && (
          <ol className="flex items-center gap-2 text-2xs" aria-label={t('accounts.add.steps')}>
            {[
              t('accounts.add.stepAgent'),
              t('accounts.add.stepName'),
              t('accounts.add.stepSignIn'),
            ].map((s, i) => (
              <li key={s} className="flex items-center gap-2">
                <span
                  className={cn(
                    'grid size-5 place-items-center rounded-full border text-2xs font-semibold',
                    i < step && 'border-foreground bg-foreground text-background',
                    i === step && 'border-foreground',
                    i > step && 'text-muted-foreground',
                  )}
                  aria-current={i === step ? 'step' : undefined}
                >
                  {i < step ? <Check className="size-3" aria-hidden /> : i + 1}
                </span>
                <span className={cn(i === step ? 'font-medium' : 'text-muted-foreground')}>
                  {s}
                </span>
                {i < 2 && <span aria-hidden className="h-px w-6 bg-hairline" />}
              </li>
            ))}
          </ol>
        )}

        <AnimatePresence mode="wait" initial={false}>
          {step === 0 && (
            <motion.div
              key="agent"
              {...slide}
              transition={SPRING.settle}
              className="grid grid-cols-2 gap-2"
            >
              {AGENT_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setKind(k);
                    setStep(1);
                  }}
                  aria-pressed={kind === k}
                  className={cn(
                    'tactile group flex items-center gap-3 rounded-surface border p-3 text-left hover:bg-accent/60',
                    kind === k && 'border-foreground/40 bg-accent/40',
                  )}
                >
                  <span className="grid size-10 place-items-center rounded-full bg-muted text-foreground transition-transform group-hover:rotate-12">
                    <AgentGlyph kind={k} className="size-5" />
                  </span>
                  <span>
                    <span className="block text-sm font-medium">{AGENT_LABELS[k]}</span>
                    <span className="block text-2xs text-muted-foreground">
                      {t(`accounts.add.agentHint.${k}` as const)}
                    </span>
                  </span>
                </button>
              ))}
            </motion.div>
          )}

          {step === 1 && (
            <motion.div key="name" {...slide} transition={SPRING.settle} className="grid gap-4">
              <div className="flex items-center gap-4">
                <motion.div
                  key={hue}
                  initial={reduced ? false : { rotate: -8, scale: 0.9 }}
                  animate={{ rotate: 0, scale: 1 }}
                  transition={SPRING.settle}
                  className="acct-pass grid h-28 w-44 shrink-0 content-between p-3 pl-4"
                  style={
                    {
                      '--pass-fill': HUE_FILL[hue],
                      '--pass-ink': HUE_INK[hue],
                    } as React.CSSProperties
                  }
                  aria-hidden
                >
                  <AgentSeal kind={kind} hue={hue} />
                  <span className="truncate text-sm font-semibold" style={{ color: HUE_INK[hue] }}>
                    {label.trim() || t('accounts.add.defaultLabel')}
                  </span>
                </motion.div>
                <div className="grid flex-1 gap-3">
                  <label className="grid gap-1 text-sm">
                    <span className="text-muted-foreground">{t('accounts.add.label')}</span>
                    <Input
                      autoFocus
                      value={label}
                      maxLength={40}
                      placeholder={t('accounts.add.labelPlaceholder')}
                      onChange={(e) => setLabel(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && setStep(2)}
                    />
                  </label>
                  <div className="grid gap-1 text-sm">
                    <span className="text-muted-foreground">{t('accounts.add.ink')}</span>
                    <div
                      role="radiogroup"
                      aria-label={t('accounts.add.ink')}
                      className="flex gap-1.5"
                    >
                      {ACCOUNT_HUES.map((h) => (
                        <button
                          key={h}
                          type="button"
                          role="radio"
                          aria-checked={hue === h}
                          aria-label={t(`accounts.hue.${h}` as const)}
                          onClick={() => setHue(h)}
                          className={cn(
                            'size-6 rounded-full ring-offset-2 ring-offset-popover transition-transform hover:scale-110',
                            hue === h && 'ring-2 ring-foreground',
                          )}
                          style={{ background: HUE_FILL[h] }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex justify-between gap-2">
                <Button variant="ghost" onClick={() => setStep(0)}>
                  {t('accounts.add.back')}
                </Button>
                <Button onClick={() => setStep(2)}>{t('accounts.add.next')}</Button>
              </div>
            </motion.div>
          )}

          {step === 2 && (
            <motion.div key="signin" {...slide} transition={SPRING.settle} className="grid gap-4">
              {!login && (
                <div
                  role="radiogroup"
                  aria-label={t('accounts.add.how')}
                  className="grid grid-cols-2 gap-2"
                >
                  {(['login', 'apiKey'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={method === m}
                      disabled={!!signIn && signIn.method !== m}
                      onClick={() => setMethod(m)}
                      className={cn(
                        'tactile flex items-start gap-2.5 rounded-surface border p-3 text-left disabled:opacity-40',
                        method === m ? 'border-foreground/40 bg-accent/50' : 'hover:bg-accent/40',
                      )}
                    >
                      {m === 'login' ? (
                        <LogIn className="mt-0.5 size-4" aria-hidden />
                      ) : (
                        <KeyRound className="mt-0.5 size-4" aria-hidden />
                      )}
                      <span>
                        <span className="block text-sm font-medium">
                          {t(`accounts.add.method.${m}` as const)}
                        </span>
                        <span className="block text-2xs text-muted-foreground">
                          {t(`accounts.add.methodHint.${m}` as const)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {method === 'apiKey' ? (
                <div className="grid gap-3">
                  <label className="grid gap-1 text-sm">
                    <span className="text-muted-foreground">
                      {t('accounts.add.keyLabel', { agent: AGENT_LABELS[kind] })}
                    </span>
                    <Input
                      type="password"
                      autoComplete="off"
                      value={key}
                      placeholder={t('accounts.add.keyPlaceholder')}
                      onChange={(e) => setKeyText(e.target.value)}
                    />
                  </label>
                  <div className="flex justify-between gap-2">
                    {!signIn ? (
                      <Button variant="ghost" onClick={() => setStep(1)}>
                        {t('accounts.add.back')}
                      </Button>
                    ) : (
                      <span />
                    )}
                    <Button
                      disabled={!key.trim() || add.isPending || setKey.isPending}
                      onClick={saveKey}
                    >
                      {t('accounts.add.saveKey')}
                    </Button>
                  </div>
                </div>
              ) : !login ? (
                <div className="flex justify-between gap-2">
                  {!signIn ? (
                    <Button variant="ghost" onClick={() => setStep(1)}>
                      {t('accounts.add.back')}
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button disabled={add.isPending} onClick={beginLogin}>
                    <LogIn aria-hidden />
                    {t('accounts.add.openLogin', { agent: AGENT_LABELS[kind] })}
                  </Button>
                </div>
              ) : login.done ? (
                <motion.div
                  initial={reduced ? false : { scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={SPRING.settle}
                  className="grid justify-items-center gap-3 py-4 text-center"
                >
                  <span
                    className={cn(
                      'acct-stamp acct-stamp-press text-sm',
                      login.ok ? 'acct-stamp-duty' : 'acct-stamp-out',
                    )}
                  >
                    {login.ok ? t('accounts.add.stampOk') : t('accounts.add.stampFail')}
                  </span>
                  <p className="text-sm">
                    {login.ok
                      ? t('accounts.add.signedInAs', {
                          who: login.identity?.email ?? AGENT_LABELS[kind],
                        })
                      : t('accounts.add.loginFailed')}
                  </p>
                  {!login.ok && login.output && (
                    <pre className="max-h-32 w-full overflow-auto rounded-control bg-terminal p-2 text-left text-2xs text-background/80">
                      {login.output.slice(-800)}
                    </pre>
                  )}
                  <div className="flex gap-2">
                    {!login.ok && (
                      <Button variant="outline" onClick={beginLogin}>
                        {t('accounts.add.tryAgain')}
                      </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>{t('accounts.add.done')}</Button>
                  </div>
                </motion.div>
              ) : (
                <div className="grid gap-3">
                  <LoadStage
                    steps={[
                      { at: 0, text: t('accounts.add.stage.open') },
                      { at: 3, text: t('accounts.add.stage.browser') },
                      { at: 40, text: t('accounts.add.stage.still') },
                    ]}
                  />
                  {login.url ? (
                    <div className="grid gap-2 rounded-surface border border-hairline bg-card/60 p-3">
                      <p className="text-xs text-muted-foreground">{t('accounts.add.openThis')}</p>
                      <div className="flex items-center gap-2">
                        <code className="min-w-0 flex-1 truncate rounded-control bg-muted px-2 py-1 text-2xs">
                          {login.url}
                        </code>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={t('accounts.add.copy')}
                          onClick={() => {
                            void navigator.clipboard.writeText(login.url!);
                            setCopied(true);
                            toastCopied();
                            window.setTimeout(() => setCopied(false), 1600);
                          }}
                        >
                          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                        </Button>
                        <Button asChild size="sm">
                          <a href={login.url} target="_blank" rel="noreferrer noopener">
                            <ExternalLink aria-hidden />
                            {t('accounts.add.openLink')}
                          </a>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">{t('accounts.add.waitingLink')}</p>
                  )}
                  {login.wantsCode && (
                    <form
                      className="flex items-end gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendCode();
                      }}
                    >
                      <label className="grid flex-1 gap-1 text-sm">
                        <span className="text-muted-foreground">{t('accounts.add.pasteCode')}</span>
                        <Input
                          autoComplete="off"
                          value={code}
                          placeholder={t('accounts.add.codePlaceholder')}
                          onChange={(e) => setCode(e.target.value)}
                        />
                      </label>
                      <Button type="submit" disabled={!code.trim()}>
                        {t('accounts.add.sendCode')}
                      </Button>
                    </form>
                  )}
                </div>
              )}
              {error && <p className="text-sm text-destructive">{error}</p>}
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
