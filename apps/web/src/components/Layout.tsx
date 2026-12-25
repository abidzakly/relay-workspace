import { Outlet } from 'react-router';
import { AiCheckDialog } from '@/components/AiCheck';
import { ClassicSidebar } from '@/components/ClassicSidebar';
import { CommandPalette } from '@/components/CommandPalette';
import { MeetingAlert } from '@/components/MeetingAlert';
import { MeetLinkHost } from '@/meetings/MeetLinkHost';
import { ModelFallbackAlert } from './ModelFallbackAlert';
import { Toaster } from './toast/Toaster';
import { AccountSwitchAlert } from './agent/AccountSwitchAlert';
import { AgentBubble } from '@/agentBubble/AgentBubble';
import { VoiceHost } from '@/voice/VoiceHost';
import { WhatsNewNotice } from '@/changelog/WhatsNewNotice';
import { OnboardingDialog } from '@/components/OnboardingDialog';
import { ShowcaseDialog } from '@/components/ShowcaseDialog';
import { RelayUpdateDialog } from '@/components/relayBuild/RelayUpdate';
import { CodeViewerHost } from '@/review/viewer/CodeViewer';
import { PageSwap } from '@/components/PageSwap';
import { PaperGrid } from '@/components/PaperGrid';
import { RewardLayer } from '@/components/RewardLayer';
import { ThemeSync } from '@/components/ThemeSync';
import { LangSync } from '@/i18n/LangSync';
import { FloatingThemeSwitch } from '@/components/FloatingThemeSwitch';
import { useServiceWorkerNavigation } from '@/lib/push';
import { useEnabledNav } from '@/lib/features';
import { useEventStream } from '@/lib/sse';
import { useUiStore } from '@/store/ui';
import { WorkspaceShell } from '@/workspace/WorkspaceShell';

export function Layout() {
  // The one live stream of the page: pushes invalidations into TanStack Query.
  useEventStream();
  // A click on a push notification asks this tab to open the right view.
  useServiceWorkerNavigation();
  const homeMode = useUiStore((s) => s.homeMode);
  const nav = useEnabledNav();
  if (homeMode === 'scene') {
    return (
      <>
        <ThemeSync />
        <LangSync />
        <CommandPalette />
        <AiCheckDialog />
        <OnboardingDialog />
        <ShowcaseDialog />
        <RelayUpdateDialog />
        <CodeViewerHost />
        <RewardLayer />
        <MeetingAlert />
        <MeetLinkHost />
        <ModelFallbackAlert />
        <Toaster />
        <AccountSwitchAlert />
        <AgentBubble />
        <VoiceHost />
        <WhatsNewNotice />
        <WhatsNewNotice />
        <WorkspaceShell>
          <Outlet />
        </WorkspaceShell>
      </>
    );
  }
  const items = nav.filter((n) => !n.sceneOnly);
  return (
    <div className="relative flex min-h-screen flex-col md:flex-row">
      <PaperGrid />
      <ThemeSync />
      <LangSync />
      <CommandPalette />
      <AiCheckDialog />
      <OnboardingDialog />
      <ShowcaseDialog />
      <RelayUpdateDialog />
      <CodeViewerHost />
      <RewardLayer />
      <MeetingAlert />
      <MeetLinkHost />
      <ModelFallbackAlert />
      <Toaster />
      <AccountSwitchAlert />
      <AgentBubble />
      <VoiceHost />
      <ClassicSidebar items={items} />
      <PageSwap enabled>
        <main className="relative z-[1] min-w-0 flex-1 px-4 pt-6 pb-28 md:px-10 md:pt-10">
          <Outlet />
        </main>
      </PageSwap>
      <FloatingThemeSwitch />
    </div>
  );
}
