import { lazy, Suspense, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { DemoBanner } from './demo/DemoParts.tsx';
import { DEMO } from './demo/mode.ts';
import { MorningBriefing } from './hud/Briefing.tsx';
import { CameraHud } from './hud/CameraHud.tsx';
import { ConnectBanner } from './hud/ConnectBanner.tsx';
import { CrashAsk } from './hud/CrashAsk.tsx';
import { ChatView } from './hud/chat/ChatView.tsx';
import { Dialogs } from './hud/Dialogs.tsx';
import { Feed } from './hud/Feed.tsx';
import { Labels } from './hud/Labels.tsx';
import { Loader, OfficeFailed, SlowOffice } from './hud/Loader.tsx';
import { FirstJob } from './hud/onboarding/FirstJob.tsx';
import { ReplayBar } from './hud/ReplayBar.tsx';
import { RoomRail } from './hud/RoomRail.tsx';
import { ShareRecording } from './hud/share/ShareRecording.tsx';
import { Toasts } from './hud/Toasts.tsx';
import { SafetyBanner, TopBar } from './hud/TopBar.tsx';
import { useAutopilot } from './hud/useAutopilot.ts';
import { useHotkeys } from './hud/useHotkeys.ts';
import { startConnection } from './net/connection.ts';
import { watchReactions } from './state/reactions.ts';
import { settingsStore } from './state/settings.ts';
import { selectAgent, worldStore } from './state/worldStore.ts';
import { ErrorBoundary } from './ui/ErrorBoundary.tsx';
import { softwareDrawing } from './ui/webgl.ts';
import { Scene } from './world/Scene.tsx';

// Loaded when first needed: the agent card (chat, settings) and the owner's terminal (xterm).
const AgentCard = lazy(() => import('./hud/AgentCard.tsx').then((m) => ({ default: m.AgentCard })));
const OwnerTerminal = lazy(() =>
  import('./hud/OwnerTerminal.tsx').then((m) => ({ default: m.OwnerTerminal })),
);

export function App() {
  const card = useStore(worldStore, (s) => s.selectedAgentId !== null);
  const terminal = useStore(worldStore, (s) => s.terminalOpen);
  const editing = useStore(worldStore, (s) => s.editingAgent);
  // The Chat view replaces the office (the demo is the office).
  const chat = useStore(settingsStore, (s) => s.view === 'chat') && !DEMO;
  const [officeDown, setOfficeDown] = useState(false);
  // Without a graphics card the office waits for the owner's word (see SlowOffice).
  const askFirst = useStore(settingsStore, (s) => !s.slowOffice) && softwareDrawing();
  useEffect(() => {
    if (!DEMO) return startConnection();
    // The web demo: a sample company's day, played in the browser (no daemon).
    let stop = () => {};
    void import('./demo/source.ts').then((m) => {
      stop = m.startDemo();
    });
    return () => stop();
  }, []);
  useEffect(() => watchReactions(), []);
  useHotkeys();
  useAutopilot();
  return (
    <div className={`app${chat ? ' view-chat' : ''}`}>
      {chat ? (
        <ErrorBoundary name="chat view">
          <ChatView />
        </ErrorBoundary>
      ) : askFirst ? (
        <SlowOffice />
      ) : (
        <>
          <ErrorBoundary
            name="office"
            fallback={(retry) => <OfficeFailed retry={retry} onShown={setOfficeDown} />}
          >
            <Scene />
          </ErrorBoundary>
          {!officeDown && <Labels />}
        </>
      )}
      <TopBar />
      <SafetyBanner />
      {!chat && (
        <>
          <RoomRail />
          <Feed />
          <CameraHud />
          <ReplayBar />
        </>
      )}
      {terminal && (
        <ErrorBoundary name="terminal" onClose={() => worldStore.setState({ terminalOpen: false })}>
          <Suspense fallback={null}>
            <OwnerTerminal />
          </Suspense>
        </ErrorBoundary>
      )}
      {DEMO && <DemoBanner />}
      {/* In the Chat view the conversation is already there: the card only opens for its settings. */}
      {card && (!chat || editing) && (
        <ErrorBoundary name="agent card" onClose={() => selectAgent(null)}>
          <Suspense fallback={null}>
            <AgentCard />
          </Suspense>
        </ErrorBoundary>
      )}
      <Toasts />
      {!DEMO && <MorningBriefing />}
      <ShareRecording />
      <ConnectBanner />
      {!DEMO && <CrashAsk />}
      {!DEMO && <FirstJob />}
      <ErrorBoundary name="panel" onClose={() => worldStore.setState({ dialog: null })}>
        <Dialogs />
      </ErrorBoundary>
      <Loader />
    </div>
  );
}
