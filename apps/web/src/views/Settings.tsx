import {
  Fragment,
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  ViewTransition,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Trans, useTranslation } from 'react-i18next';
import { settingsGroupLabel, settingsSectionTitle } from '@/i18n/labels';
import { ChevronsDownUp, ChevronsUpDown, Search, X } from 'lucide-react';
import { PlanningCard } from '@/settings/PlanningCard';
import { AiPromptsCard } from '@/settings/AiPromptsCard';
import { VoiceCard } from '@/voice/VoiceCard';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api';
import type { GlobalConfigPublic } from '@relay/shared';
import { useSettings } from '@/lib/settingsApi';
import { AppearanceCard } from '@/settings/AppearanceCard';
import { AboutCard } from '@/settings/AboutCard';
import { ShortcutsCard } from '@/settings/ShortcutsCard';
import { VisualsCard } from '@/settings/VisualsCard';
import { BackupCard } from '@/settings/BackupCard';
import { AiCard } from '@/settings/AiCard';
import { AccountsCard } from '@/settings/accounts/AccountsCard';
import { toDriveDraft } from '@/settings/DriveCard';
import { GoogleCard } from '@/settings/GoogleCard';
import { CalendarAccountsCard } from '@/settings/CalendarAccountsCard';
import { CalendarFeedsCard } from '@/settings/CalendarFeedsCard';
import { GitlabCard, toGitlabDraft } from '@/settings/GitlabCard';
import { NotificationsCard } from '@/settings/NotificationsCard';
import { NotionCard, toNotionDraft } from '@/settings/NotionCard';
import { FeaturesCard } from '@/settings/FeaturesCard';
import { ReposCard } from '@/settings/ReposCard';
import { ReviewerCard } from '@/settings/ReviewerCard';
import { ScriptsCard } from '@/settings/ScriptsCard';
import { MentionFoldersCard } from '@/settings/MentionFoldersCard';
import { SafetyCard } from '@/settings/SafetyCard';
import { StorageCard } from '@/settings/StorageCard';
import { WebhookHealthCard } from '@/settings/WebhookHealthCard';
import { WorkspacesCard } from '@/settings/WorkspacesCard';
import { SectionView } from '@/settings/SectionCard';
import { useSetupCheck } from '@/settings/setupCheck';
import { IgnoredSetupFooter, SetupStrip } from '@/settings/SetupChecklist';
import { SettingsTabs, panelId, tabId } from '@/settings/SettingsTabs';
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  groupOfHash,
  matchesQuery,
  sectionOfHash,
  type SettingsGroupId,
} from '@/settings/sections';
import { PageTitle, SectionLabel } from '@/components/PageTitle';
import { useUiStore } from '@/store/ui';
import { useReducedMotion } from '@/workspace/useMedia';
import { PageLoader } from '@/components/loading';

/** Each section's card. Order inside a group comes from `SETTINGS_SECTIONS`. */
function cards(s: GlobalConfigPublic): Record<string, ReactNode> {
  return {
    features: <FeaturesCard settings={s} />,
    safety: <SafetyCard settings={s} />,
    notifications: <NotificationsCard settings={s} />,
    about: <AboutCard />,
    // Keyed on each section's own server values: saving one section never wipes another's unsaved edits.
    gitlab: <GitlabCard key={`gl:${JSON.stringify(toGitlabDraft(s))}`} settings={s} />,
    reviewer: <ReviewerCard settings={s} />,
    notion: <NotionCard key={`nt:${JSON.stringify(toNotionDraft(s))}`} settings={s} />,
    google: (
      <GoogleCard key={`gg:${JSON.stringify(toDriveDraft(s))}:${s.google.authMode}`} settings={s} />
    ),
    'calendar-accounts': <CalendarAccountsCard settings={s} />,
    'calendar-feeds': <CalendarFeedsCard settings={s} />,
    ai: <AiCard settings={s} />,
    'ai-accounts': <AccountsCard settings={s} />,
    'ai-prompts': <AiPromptsCard settings={s} />,
    repos: <ReposCard settings={s} />,
    workspaces: <WorkspacesCard />,
    'mention-folders': <MentionFoldersCard />,
    scripts: <ScriptsCard />,
    webhooks: <WebhookHealthCard settings={s} />,
    planning: <PlanningCard settings={s} />,
    storage: <StorageCard settings={s} />,
    backup: <BackupCard />,
    appearance: <AppearanceCard />,
    shortcuts: <ShortcutsCard />,
    voice: <VoiceCard />,
    visuals: <VisualsCard />,
  };
}

/** The element that scrolls the page: the window in the classic layout, the scene frame's `main` otherwise. */
function scrollParent(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight)
      return p;
  }
  return document.scrollingElement as HTMLElement;
}

/** Scroll so `el` sits just under the stuck tab bar. */
function scrollUnderBar(el: HTMLElement, bar: HTMLElement, behavior: ScrollBehavior) {
  const scroller = scrollParent(bar);
  const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
  scroller.scrollBy({
    top: el.getBoundingClientRect().top - (top + bar.offsetHeight + 16),
    behavior,
  });
}

export function Settings() {
  const q = useSettings();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const active = groupOfHash(hash) ?? 'general';
  const [query, setQuery] = useState('');
  const { t } = useTranslation();
  const searching = query.trim() !== '';
  const searchRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const panelsRef = useRef<HTMLDivElement>(null);
  // The scroller's top padding. The bar sticks above it, at the scroller's edge, so cards never show above the bar.
  const [pad, setPad] = useState(0);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const measure = () => {
      const scroller = scrollParent(bar);
      setPad(
        scroller === document.scrollingElement
          ? 0
          : parseFloat(getComputedStyle(scroller).paddingTop) || 0,
      );
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const collapsed = useUiStore((s) => s.settingsCollapsed);
  const setCollapsed = useUiStore((s) => s.setSettingsCollapsed);

  const shownIds = useMemo(
    () =>
      new Set(
        SETTINGS_SECTIONS.filter((s) =>
          // The words on screen match too, in whichever language is shown.
          matchesQuery(
            {
              ...s,
              keywords: [
                ...s.keywords,
                settingsSectionTitle(t, s.id, s.title),
                settingsGroupLabel(t, s.group, ''),
              ],
            },
            query,
          ),
        ).map((s) => s.id),
      ),
    [query, t],
  );
  const view = useMemo(
    () => ({ shown: (id: string) => !searching || shownIds.has(id), forceOpen: searching }),
    [searching, shownIds],
  );

  const select = (g: SettingsGroupId) => {
    setQuery('');
    // A Transition, so the panel swap cross-fades like a page change (`page-swap` in index.css).
    startTransition(() => navigate({ hash: g }, { replace: true }));
  };

  // A tab switch while the bar is stuck: bring the new panel's top up under the bar (scroll anchoring is off on this
  // page, so the browser does not shift it again). Runs inside the swap, so the
  // cross-fade hides the jump.
  const lastActive = useRef(active);
  useLayoutEffect(() => {
    if (lastActive.current === active) return;
    lastActive.current = active;
    if (sectionOfHash(hash)) return;
    const bar = barRef.current;
    const panels = panelsRef.current;
    if (bar && panels && panels.getBoundingClientRect().top < bar.getBoundingClientRect().bottom) {
      scrollUnderBar(panels, bar, 'instant');
    }
  }, [active, hash]);

  // `#notion` and friends: open that card and glide to it once the settings are loaded.
  const loaded = q.data !== undefined;
  useEffect(() => {
    const section = sectionOfHash(hash);
    if (!section || !loaded) return;
    setCollapsed([section.id], false);
    const id = requestAnimationFrame(() => {
      const el = document.getElementById(section.id);
      if (el && barRef.current) scrollUnderBar(el, barRef.current, reduced ? 'instant' : 'smooth');
    });
    return () => cancelAnimationFrame(id);
  }, [hash, loaded, reduced, setCollapsed]);

  // `/` jumps to search, as on the Board.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName))) return;
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeIds = SETTINGS_SECTIONS.filter((s) => s.group === active).map((s) => s.id);
  const allFolded = activeIds.every((id) => collapsed[id]);
  const byId = q.data ? cards(q.data) : null;
  // A dot on each tab that holds something a feature needs (same list the import shows afterwards).
  const setup = useSetupCheck();
  const attention: Partial<Record<SettingsGroupId, string>> = {};
  for (const g of SETTINGS_GROUPS) {
    const needed = setup.items.filter((i) => i.group === g.id && i.level === 'needed');
    if (needed.length > 0)
      attention[g.id] = t('settings.notSet', { items: needed.map((i) => i.title).join(', ') });
  }

  return (
    <div className="mx-auto grid max-w-4xl grid-cols-1 gap-6 [overflow-anchor:none]">
      <PageTitle>{t('settings.title')}</PageTitle>

      <div className="relative w-full sm:w-80">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={searchRef}
          type="search"
          // Settings is full of password fields, and this is the first text box above them: browsers and password
          // managers took it for the username and filled in the saved login. It only ever holds what you type.
          name="settings-search"
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          data-form-type="other"
          aria-label={t('settings.searchLabel')}
          placeholder={t('settings.searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault();
              setQuery('');
            }
          }}
          className="pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label={t('settings.clearSearch')}
            onClick={() => {
              setQuery('');
              searchRef.current?.focus();
            }}
            className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-control text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>

      {q.data ? <SetupStrip /> : null}

      <div
        ref={barRef}
        style={{ top: -pad }}
        className="sticky top-0 z-20 -mx-1 flex items-center justify-between gap-3 border-b border-hairline bg-background/85 px-1 backdrop-blur-sm"
      >
        <SettingsTabs active={active} onSelect={select} dimmed={searching} attention={attention} />
        {!searching && byId && (
          <button
            type="button"
            onClick={() => setCollapsed(activeIds, !allFolded)}
            className="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:flex"
          >
            {allFolded ? (
              <ChevronsUpDown className="size-3.5" aria-hidden />
            ) : (
              <ChevronsDownUp className="size-3.5" aria-hidden />
            )}
            {allFolded ? t('settings.expandAll') : t('settings.collapseAll')}
          </button>
        )}
      </div>

      {q.isPending ? <PageLoader label={t('settings.loading')} skeleton="lines" count={3} /> : null}
      {q.isError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('settings.loadError')}</AlertTitle>
          <AlertDescription>
            {describeError(q.error)}.{' '}
            <Trans
              i18nKey="settings.loadErrorHint"
              components={[<code key="dev" />, <code key="key" />, <code key="env" />]}
            />
          </AlertDescription>
        </Alert>
      ) : null}

      {byId ? (
        <SectionView value={view}>
          <ViewTransition default="none" update={reduced ? 'none' : 'page-swap'}>
            <div ref={panelsRef} className="grid gap-6">
              {searching && shownIds.size === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('settings.noMatch', { query: query.trim() })}
                </p>
              ) : null}
              {SETTINGS_GROUPS.map((g) => {
                const ids = SETTINGS_SECTIONS.filter((s) => s.group === g.id).map((s) => s.id);
                const hidden = searching ? !ids.some((id) => shownIds.has(id)) : g.id !== active;
                return (
                  <section
                    key={g.id}
                    id={panelId(g.id)}
                    role={searching ? undefined : 'tabpanel'}
                    aria-labelledby={searching ? undefined : tabId(g.id)}
                    aria-label={searching ? settingsGroupLabel(t, g.id, g.label) : undefined}
                    hidden={hidden}
                    className="grid gap-4"
                  >
                    {searching && (
                      <SectionLabel>{settingsGroupLabel(t, g.id, g.label)}</SectionLabel>
                    )}
                    {ids.map((id) => (
                      <Fragment key={id}>{byId[id]}</Fragment>
                    ))}
                  </section>
                );
              })}
            </div>
          </ViewTransition>
        </SectionView>
      ) : null}
      {q.data ? <IgnoredSetupFooter /> : null}
    </div>
  );
}
