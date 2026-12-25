import { Check, Copy, ExternalLink, CalendarPlus, KeyRound, Link2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { MeetLink, MeetLinkMaker, MeetLinkProvider } from '@relay/shared';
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
import { Spinner } from '@/components/loading';
import { ApiError, describeError } from '@/lib/api';
import {
  useConnectCalendarAccount,
  useCreateMeetLink,
  useMeetLinks,
  useRenameMeetLink,
} from '@/lib/calendarApi';
import { useConnect } from '@/lib/oauthApi';
import {
  copyText,
  dropTab,
  FALLBACK_URL,
  pickedMaker,
  sendTab,
  useMeetStore,
  type MeetAsk,
  type MeetAskOptions,
} from './meetStore';
import { toastCopied } from '@/components/toast';

/**
 * Carries out "Create a link for later" and "Start an instant meeting", from wherever they were asked. Picks the
 * account (the one used last time, else the first that can), makes the link, copies it, and for an instant meeting
 * points the tab opened on click at the call. When no account can make links yet it says why and offers the fix:
 * allow the account (Relay goes on by itself once allowed), or the provider's own page in the browser.
 */

type Phase =
  | { kind: 'idle' }
  | { kind: 'working'; ask: MeetAsk; silent: boolean }
  | { kind: 'done'; ask: MeetAsk; link: MeetLink; blocked: boolean }
  | { kind: 'allow'; ask: MeetAsk; maker: MeetLinkMaker; waiting: boolean }
  | { kind: 'fallback'; ask: MeetAsk; service: MeetLinkProvider }
  | { kind: 'failed'; ask: MeetAsk; maker: MeetLinkMaker; error: unknown };

/** The account to use: the one picked last time when it can, else the first that can. */
export function chooseMaker(makers: readonly MeetLinkMaker[]): MeetLinkMaker | undefined {
  const picked = pickedMaker();
  return (
    makers.find((m) => m.id === picked && m.ready) ??
    makers.find((m) => m.ready) ??
    makers.find((m) => m.id === picked) ??
    makers[0]
  );
}

export function MeetLinkHost() {
  const { t } = useTranslation();
  const ask = useMeetStore((s) => s.ask);
  const done = useMeetStore((s) => s.done);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const waiting = phase.kind === 'allow' && phase.waiting;
  const links = useMeetLinks(ask !== null || phase.kind !== 'idle', waiting);
  const create = useCreateMeetLink();
  const handled = useRef(0);
  // The latest ask's options: a name for the link, and a field to fill instead of showing the result.
  const opts = useRef<MeetAskOptions>({});
  const setFilling = useMeetStore((s) => s.setFilling);

  const make = (kind: MeetAsk, maker: MeetLinkMaker) => {
    const fill = opts.current.fill;
    setPhase({ kind: 'working', ask: kind, silent: !!fill });
    if (fill) setFilling(true);
    create.mutate(
      {
        maker: maker.id,
        name: opts.current.name?.trim() || null,
        instant: kind === 'instant',
        title: t('meetings.make.instantTitleDefault'),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      {
        onSettled: () => setFilling(false),
        onSuccess: ({ link }) => {
          if (fill) {
            fill(link.uri);
            setPhase({ kind: 'idle' });
            return;
          }
          void copyText(link.uri).catch(() => undefined);
          const opened = kind === 'instant' ? sendTab(link.uri) : true;
          setPhase({ kind: 'done', ask: kind, link, blocked: !opened });
        },
        onError: (error) => {
          dropTab();
          if (error instanceof ApiError && error.code === 'meet_link_allow') {
            setPhase({ kind: 'allow', ask: kind, maker, waiting: false });
          } else {
            setPhase({ kind: 'failed', ask: kind, maker, error });
          }
        },
      },
    );
  };

  // A new ask: decide once the accounts are known.
  useEffect(() => {
    if (!ask || handled.current === ask.seq || !links.data) return;
    handled.current = ask.seq;
    opts.current = { name: ask.name ?? null, ...(ask.fill ? { fill: ask.fill } : {}) };
    done();
    const maker = chooseMaker(links.data.makers);
    if (maker?.ready) {
      make(ask.kind, maker);
      return;
    }
    if (maker) {
      dropTab();
      setPhase({ kind: 'allow', ask: ask.kind, maker, waiting: false });
      return;
    }
    // No account at all: the provider's own page makes the room in the browser.
    if (ask.kind === 'instant' && !sendTab(FALLBACK_URL.meet)) {
      window.open(FALLBACK_URL.meet, '_blank', 'noopener');
    }
    setPhase({ kind: 'fallback', ask: ask.kind, service: 'meet' });
  }, [ask, links.data, done]);

  // Allowed in the other tab: go on by itself.
  useEffect(() => {
    if (phase.kind !== 'allow' || !phase.waiting) return;
    const now = links.data?.makers.find((m) => m.id === phase.maker.id);
    if (now?.ready) make(phase.ask, now);
  }, [phase, links.data]);

  const close = () => setPhase({ kind: 'idle' });
  const open = phase.kind !== 'idle' && !(phase.kind === 'working' && phase.silent);

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? null : close())}>
      <DialogContent className="max-w-lg">
        {phase.kind === 'working' ? (
          <DialogHeader>
            <DialogTitle>{t('meetings.make.working')}</DialogTitle>
            <DialogDescription className="flex items-center gap-2">
              <Spinner className="size-4" />
              {t(phase.ask === 'instant' ? 'meetings.make.instant' : 'meetings.make.later')}
            </DialogDescription>
          </DialogHeader>
        ) : null}
        {phase.kind === 'done' ? (
          <LinkResult
            link={phase.link}
            instant={phase.ask === 'instant'}
            blocked={phase.blocked}
            onDone={close}
          />
        ) : null}
        {phase.kind === 'allow' ? (
          <AllowStep
            maker={phase.maker}
            waiting={phase.waiting}
            onWaiting={() => setPhase({ ...phase, waiting: true })}
            onClose={close}
          />
        ) : null}
        {phase.kind === 'fallback' ? (
          <Fallback ask={phase.ask} service={phase.service} onClose={close} />
        ) : null}
        {phase.kind === 'failed' ? (
          <Failed
            maker={phase.maker}
            error={phase.error}
            onRetry={() => make(phase.ask, phase.maker)}
            onClose={close}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() =>
        void copyText(text).then(() => {
          setCopied(true);
          toastCopied();
          setTimeout(() => setCopied(false), 1_500);
        })
      }
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {copied ? t('meetings.make.copied') : label}
    </Button>
  );
}

/** The link made: copy it, copy an invite, open the call, name it, or schedule a meeting with it. */
function LinkResult({
  link,
  instant,
  blocked,
  onDone,
}: {
  link: MeetLink;
  instant: boolean;
  blocked: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const openSchedule = useMeetStore((s) => s.openSchedule);
  const rename = useRenameMeetLink();
  const [name, setName] = useState(link.name ?? '');
  const saveName = () => {
    const next = name.trim() || null;
    if (next !== link.name) rename.mutate({ id: link.id, name: next });
  };
  const invite = name.trim()
    ? t('meetings.make.invite', { name: name.trim(), link: link.uri })
    : t('meetings.make.inviteNoName', { link: link.uri });

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>
          {instant ? t('meetings.make.instantTitle') : t('meetings.make.laterTitle')}
        </DialogTitle>
        <DialogDescription>
          {instant
            ? blocked
              ? t('meetings.make.popupBlocked')
              : t('meetings.make.instantLede')
            : t('meetings.make.laterLede')}
        </DialogDescription>
      </DialogHeader>
      <div className="flex items-center gap-3 rounded-control border border-hairline bg-muted/40 px-3 py-2.5">
        <Link2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <a
          href={link.uri}
          target="_blank"
          rel="noopener noreferrer"
          className="min-w-0 flex-1 truncate font-mono text-sm text-foreground hover:underline"
        >
          {link.uri.replace(/^https:\/\//, '')}
        </a>
        <span className="shrink-0 text-xs text-muted-foreground">
          {t(`meetings.make.provider.${link.provider}`)}
          {link.account ? ` · ${link.account}` : ''}
        </span>
      </div>
      {!instant ? (
        <div className="grid gap-1.5">
          <Label htmlFor="ml-name">{t('meetings.make.name')}</Label>
          <Input
            id="ml-name"
            value={name}
            maxLength={120}
            autoComplete="off"
            placeholder={t('meetings.make.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveName();
            }}
          />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <CopyButton text={link.uri} label={t('meetings.make.copy')} />
        <CopyButton text={invite} label={t('meetings.make.copyInvite')} />
        <Button asChild variant={blocked ? 'default' : 'outline'} size="sm">
          <a href={link.uri} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-4" aria-hidden />
            {t('meetings.make.join')}
          </a>
        </Button>
        {!instant ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              saveName();
              openSchedule({ joinUrl: link.uri, ...(name.trim() ? { title: name.trim() } : {}) });
              onDone();
              void navigate('/meetings');
            }}
          >
            <CalendarPlus className="size-4" aria-hidden />
            {t('meetings.make.scheduleWith')}
          </Button>
        ) : null}
      </div>
      <DialogFooter>
        <Button
          type="button"
          onClick={() => {
            saveName();
            onDone();
          }}
        >
          {t('meetings.make.done')}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** The account has not allowed links yet: one click opens its sign-in; Relay goes on once it is allowed. */
function AllowStep({
  maker,
  waiting,
  onWaiting,
  onClose,
}: {
  maker: MeetLinkMaker;
  waiting: boolean;
  onWaiting: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const main = useConnect('google', (s) => s.google.features.includes('meet'));
  const extra = useConnectCalendarAccount();
  const service = t(`meetings.make.provider.${maker.provider}`);
  const error = main.start.error ?? extra.error;
  const allow = () => {
    if (maker.accountId === null) {
      main.start.mutate('meet', { onSuccess: onWaiting });
      return;
    }
    extra.mutate(
      {
        provider: maker.provider === 'meet' ? 'google' : 'microsoft',
        accountId: maker.accountId,
        meet: true,
      },
      {
        onSuccess: ({ url }) => {
          window.open(url, '_blank', 'noopener');
          onWaiting();
        },
      },
    );
  };
  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t('meetings.make.allowTitle')}</DialogTitle>
        <DialogDescription>
          {t('meetings.make.allowLede', { account: maker.account ?? service, service })}
        </DialogDescription>
      </DialogHeader>
      {waiting ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner className="size-4" />
          {t('meetings.make.waiting')}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(error)}
        </p>
      ) : null}
      <a
        href={FALLBACK_URL[maker.provider]}
        target="_blank"
        rel="noopener noreferrer"
        className="justify-self-start text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        {t('meetings.make.openInstead', { service })}
      </a>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t('meetings.add.cancel')}
        </Button>
        <Button type="button" disabled={main.start.isPending || extra.isPending} onClick={allow}>
          <KeyRound className="size-4" aria-hidden />
          {t('meetings.make.allow')}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** No account here can make links: the browser does it on the provider's own page. */
function Fallback({
  ask,
  service,
  onClose,
}: {
  ask: MeetAsk;
  service: MeetLinkProvider;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const name = t(`meetings.make.provider.${service}`);
  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t('meetings.make.fallbackTitle')}</DialogTitle>
        <DialogDescription>
          {ask === 'instant'
            ? t('meetings.make.fallbackLede', { service: name })
            : t('meetings.make.noMaker', { service: name })}
        </DialogDescription>
      </DialogHeader>
      <button
        type="button"
        className="justify-self-start text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
        onClick={() => {
          onClose();
          void navigate('/settings#google');
        }}
      >
        {t('meetings.make.openSettings')}
      </button>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t('meetings.make.done')}
        </Button>
        <Button asChild variant={ask === 'instant' ? 'outline' : 'default'}>
          <a href={FALLBACK_URL[service]} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-4" aria-hidden />
            {t('meetings.make.openInstead', { service: name })}
          </a>
        </Button>
      </DialogFooter>
    </div>
  );
}

/** The provider refused: say why, and offer the fix that fits (Settings, try again, or the provider's own page). */
function Failed({
  maker,
  error,
  onRetry,
  onClose,
}: {
  maker: MeetLinkMaker;
  error: unknown;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const code = error instanceof ApiError ? error.code : '';
  const settingsFix = /meet_link_(signin|api_off|not_supported|gone)/.test(code);
  const service = t(`meetings.make.provider.${maker.provider}`);
  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t('meetings.make.failedTitle')}</DialogTitle>
        <DialogDescription role="alert">{describeError(error)}</DialogDescription>
      </DialogHeader>
      <a
        href={FALLBACK_URL[maker.provider]}
        target="_blank"
        rel="noopener noreferrer"
        className="justify-self-start text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        {t('meetings.make.openInstead', { service })}
      </a>
      <DialogFooter>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('meetings.add.cancel')}
          </Button>
          {settingsFix ? (
            <Button
              type="button"
              onClick={() => {
                onClose();
                void navigate(maker.accountId ? '/settings#calendar-accounts' : '/settings#google');
              }}
            >
              {code === 'meet_link_signin'
                ? t('meetings.make.signIn')
                : t('meetings.make.openSettings')}
            </Button>
          ) : (
            <Button type="button" onClick={onRetry}>
              {t('meetings.make.retry')}
            </Button>
          )}
        </div>
      </DialogFooter>
    </div>
  );
}
