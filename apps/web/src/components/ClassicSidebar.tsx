import { useTranslation } from 'react-i18next';
import { NavLink, useLocation } from 'react-router';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { AiStatusButton } from '@/components/AiCheck';
import { BatonChip } from '@/components/agent/BatonChip';
import { RelayUpdatePill } from '@/components/relayBuild/RelayUpdate';
import { DownloadPill } from '@/voice/DownloadPill';
import { AppVersion } from '@/components/AppVersion';
import { CommandButton } from '@/components/CommandPalette';
import { ConnectionIndicator } from '@/components/ConnectionIndicator';
import { ContinueTesting } from '@/components/ContinueTesting';
import { NotificationBell } from '@/components/NotificationBell';
import { NotificationToggle } from '@/components/NotificationToggle';
import { LangToggle } from '@/components/LangToggle';
import { SoundToggle } from '@/components/SoundToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import { XpChip } from '@/components/XpChip';
import { Button } from '@/components/ui/button';
import type { NavItem } from '@/components/nav';
import { navLabel } from '@/i18n/labels';
import { APP_VERSION } from '@/lib/version';
import { formatCombo, useBinding } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/store/ui';
import { useCockpitLayout } from '@/store/cockpitLayout';

/**
 * The classic layout's sidebar. On wide screens it folds to an icon rail (button or ⌘S / Ctrl+S, rebindable in
 * Settings), and the choice is kept in this browser. On narrow screens it stays the top bar.
 */
export function ClassicSidebar({ items }: { items: NavItem[] }) {
  const { t } = useTranslation();
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const focusLayout = useCockpitLayout((s) => s.layout === 'focus');
  const onCockpit = useLocation().pathname.startsWith('/cockpit');
  const focusCockpit = focusLayout && onCockpit;
  const toggle = useUiStore((s) => s.toggleSidebar);
  const combo = formatCombo(useBinding('toggleSidebar'));
  const toggleLabel = collapsed
    ? t('shell.sidebar.expand', { combo })
    : t('shell.sidebar.collapse', { combo });

  return (
    <aside
      data-collapsed={collapsed || undefined}
      className={cn(
        'relative z-10 flex shrink-0 flex-col border-b border-hairline bg-background/85 backdrop-blur-sm md:sticky md:top-0 md:h-screen md:overflow-x-hidden md:border-r md:border-b-0 md:bg-transparent md:backdrop-blur-none md:transition-[width] md:duration-200 md:ease-out motion-reduce:transition-none',
        collapsed ? 'md:w-14' : 'md:w-60',
      )}
    >
      <div
        className={cn(
          'flex items-center justify-between gap-2 px-4 py-3',
          collapsed ? 'md:flex-col md:px-2 md:pt-5 md:pb-3' : 'md:px-6 md:pt-6 md:pb-5',
        )}
      >
        <NavLink to="/overview" className="min-w-0 type-micro text-foreground">
          <span className={cn('truncate', collapsed && 'md:hidden')}>Relay</span>
          {collapsed ? (
            <span aria-hidden title={APP_VERSION} className="hidden md:inline">
              R
            </span>
          ) : null}
        </NavLink>
        <Button
          variant="ghost"
          size="icon"
          className={cn('hidden size-8 md:inline-flex', !collapsed && '-mr-2')}
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!collapsed}
          onClick={toggle}
        >
          {collapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
        </Button>
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto md:hidden">
          <CommandButton compact />
          <ConnectionIndicator />
          <AiStatusButton compact />
          <NotificationBell />
          <NotificationToggle compact />
          <SoundToggle compact />
          <LangToggle compact />
          <ThemeToggle />
        </div>
      </div>
      <XpChip
        className={cn(
          'px-4 pb-3 md:px-6',
          collapsed && 'md:hidden',
          // The Focus Cockpit on a phone gives the chat this row.
          focusCockpit && 'max-md:hidden',
        )}
      />
      <div className={cn('hidden pb-4', collapsed ? 'md:flex md:justify-center' : 'px-4 md:block')}>
        <CommandButton compact={collapsed} />
      </div>
      <nav
        aria-label={t('nav.main')}
        className="flex gap-0 overflow-x-auto px-2 pb-2 md:flex-1 md:flex-col md:overflow-y-auto md:px-0 md:pb-4"
      >
        {items.map(({ to, label, end, icon: Icon }, i) => {
          const name = navLabel(t, to, label);
          return (
            <NavLink
              key={to}
              to={to}
              data-tour={`nav:${to}`}
              {...(end ? { end } : {})}
              {...(collapsed ? { title: name } : {})}
              className={({ isActive }) =>
                cn(
                  'group relative flex items-baseline gap-3 px-3 py-2 type-micro whitespace-nowrap transition-colors md:border-t md:border-hairline md:py-2.5',
                  collapsed ? 'md:items-center md:justify-center md:px-0' : 'md:px-6',
                  isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {collapsed ? (
                    <Icon aria-hidden className="hidden size-4 shrink-0 md:block" />
                  ) : (
                    <span className="hidden w-6 tabular-nums md:inline">
                      ({String(i + 1).padStart(2, '0')})
                    </span>
                  )}
                  <span className={cn('flex-1', collapsed && 'md:sr-only')}>{name}</span>
                  <span
                    aria-hidden
                    className={cn(
                      'hidden size-1.5 self-center rounded-full bg-foreground transition-transform duration-300 md:inline-block',
                      collapsed && 'md:hidden',
                      isActive ? 'scale-100' : 'scale-0 group-hover:scale-50',
                    )}
                  />
                  {collapsed && isActive ? (
                    <span
                      aria-hidden
                      className="absolute left-0 hidden h-5 w-0.5 bg-foreground md:block"
                    />
                  ) : null}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>
      <div className="md:hidden">
        <ContinueTesting variant="chips" />
      </div>
      {collapsed ? null : (
        <>
          <div className="hidden md:block">
            <ContinueTesting variant="rail" />
          </div>
          <div className="hidden border-t border-hairline px-4 pt-3 md:block">
            <NotificationToggle />
          </div>
        </>
      )}
      {collapsed ? (
        <div className="hidden flex-col items-center gap-1 border-t border-hairline py-3 md:flex">
          <AiStatusButton compact />
          <NotificationBell />
          <NotificationToggle compact />
          <SoundToggle compact />
          <LangToggle compact />
        </div>
      ) : (
        <div className="hidden flex-col gap-2 px-6 py-4 md:flex">
          <div className="flex flex-col gap-0.5">
            <ConnectionIndicator />
            <AiStatusButton />
            <BatonChip className="mt-1" />
          </div>
          <div className="-mx-2.5 flex items-center gap-1">
            <NotificationBell />
            <SoundToggle />
            <LangToggle />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="type-micro text-muted-foreground">{t('shell.localOnly')}</span>
            <AppVersion />
          </div>
          <RelayUpdatePill className="self-start" />
          <DownloadPill className="self-start" />
        </div>
      )}
    </aside>
  );
}
