import React, { Suspense, lazy, useState, useCallback, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import Sidebar from '../components/Sidebar';
import ChatInterface from '../components/ChatInterface';
import ImageGenerator from '../components/ImageGenerator';
import VideoGenerator from '../components/VideoGenerator';
import AiBrain from '../components/AiBrain';
import UserVault from '../components/UserVault';
import Library from '../components/Library';
import DeveloperApiPortal from '../components/DeveloperApiPortal';
import ProjectsWorkspace from '../components/workspace/ProjectsWorkspace';
import ArtifactsWorkspace from '../components/workspace/ArtifactsWorkspace';
import UsageLimitsModal from '../components/UsageLimitsModal';
import PricingModal from '../components/PricingModal';
import AccountSettings from './AccountSettings';
import VoiceAgentModal from '../components/VoiceAgentModal';
import GuestGateModal from '../components/GuestGateModal';
import { RewardModal } from '../components/ads/RewardModal';
import { UserAdDashboard } from '../components/ads/UserAdDashboard';
import { firestoreService } from '../services/firestoreService';
import { checkAndTrigger24HourReminder, requestNotificationPermission, subscribeForegroundNotifications } from '../lib/firebase/notifications';
import { db } from '../services/firebase';

const AIStudio = lazy(() => import('./AIStudio'));

// ─────────────────────────────────────────────────────────────
// DashboardErrorBoundary — catches any crash inside a workspace
// tab and silently resets the chat session state so the user
// always sees the clean starter-cards screen instead of a crash.
// ─────────────────────────────────────────────────────────────
class DashboardErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error('[Dashboard] Caught render error — purging session and recovering:', error, info);
    // Purge any corrupted active-chat keys from localStorage
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('zulora_active_chat') || k === 'zulora_active_chat')) keys.push(k);
      }
      keys.forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
    } catch (e) {
      console.warn('[Dashboard] Could not clear localStorage on error:', e);
    }
    // Auto-reset after 80 ms — re-renders the tab with null session
    setTimeout(() => this.setState({ hasError: false }), 80);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="status"
          aria-live="polite"
          className="flex-1 min-h-0 grid place-items-center bg-[#f8fafc] dark:bg-[#070b14]"
        >
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
        </div>
      );
    }
    return this.props.children;
  }
}

export const Dashboard = ({
  initialTab = 'chat',
  onNavigate,
  guestMode = false
}) => {
  const {
    currentUser,
    userProfile,
    isAuthenticated,
    loading,
    isUsageModalOpen,
    setIsUsageModalOpen,
    isPricingModalOpen,
    setIsPricingModalOpen
  } = useAuth();

  const [activeTab, setActiveTab] = useState(() =>
    ['chat', 'image', 'video', 'projects', 'artifacts', 'brain', 'vault', 'studio', 'library', 'api-keys'].includes(initialTab) ? initialTab : 'chat'
  );
  const [activeSession, setActiveSession] = useState(null);
  const [pendingLibraryAsset, setPendingLibraryAsset] = useState(null);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
  const [isRewardModalOpen, setIsRewardModalOpen] = useState(false);
  const [isAdDashboardOpen, setIsAdDashboardOpen] = useState(false);
  const [showGuestUpgrade, setShowGuestUpgrade] = useState(false);

  const safeDisplayName = currentUser?.displayName || userProfile?.displayName || (guestMode ? 'Guest' : 'Shiven');

  // 24-Hour automated re-engagement reminder check + FCM registration & foreground toast listener
  useEffect(() => {
    if (!currentUser?.uid || guestMode) return undefined;
    const name = safeDisplayName || 'Explorer';
    checkAndTrigger24HourReminder(currentUser.uid, name, 'your web app project').catch(() => {});
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      requestNotificationPermission(currentUser.uid, db).catch(() => {});
    }
    let unsubscribe = () => {};
    let active = true;
    subscribeForegroundNotifications(({ title, body }) => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('zulora-toast', { detail: { title, message: body } }));
      }
    }).then(fn => {
      if (active) unsubscribe = fn;
      else fn?.();
    }).catch(() => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, [currentUser?.uid, guestMode, safeDisplayName]);


  useEffect(() => {
    if (['chat', 'image', 'video', 'projects', 'artifacts', 'brain', 'vault', 'studio', 'library', 'api-keys'].includes(initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    const switchToChat = () => {
      setActiveTab('chat');
      if (onNavigate && typeof window !== 'undefined' && !['/dashboard', '/chat'].includes(window.location.pathname)) {
        onNavigate('/dashboard');
      }
    };
    window.addEventListener('zulora-insert-studio-image', switchToChat);
    return () => window.removeEventListener('zulora-insert-studio-image', switchToChat);
  }, [onNavigate]);

  // Load / Restore active chat session — with full defensive guards
  useEffect(() => {
    if (!currentUser?.uid) return;
    let active = true;
    const activeChatKey = `zulora_active_chat_${currentUser.uid}`;
    let sessionId = null;
    try {
      sessionId = localStorage.getItem(activeChatKey);
    } catch (e) {
      console.warn('LocalStorage read error:', e);
    }

    // Validate sessionId to avoid Firestore path-injection or corrupt values
    if (sessionId && typeof sessionId === 'string' && sessionId.length <= 150 && !sessionId.includes('/') && !sessionId.startsWith('{')) {
      firestoreService.getChatSession(currentUser.uid, sessionId).then(session => {
        if (
          active &&
          session &&
          typeof session === 'object' &&
          typeof session.id === 'string'
        ) {
          setActiveSession({
            ...session,
            messages: Array.isArray(session.messages)
              ? session.messages.filter(m => m && typeof m === 'object' && typeof m.role === 'string')
              : []
          });
        }
      }).catch(err => {
        console.warn('Could not restore chat session:', err);
        // Clear invalid key so next load starts fresh
        try { localStorage.removeItem(activeChatKey); } catch (e) { /* ignore */ }
      });
    } else if (sessionId) {
      // Invalid value — remove it
      try { localStorage.removeItem(activeChatKey); } catch (e) { /* ignore */ }
    }
    return () => { active = false; };
  }, [currentUser?.uid]);

  // Real-time cloud sync for open chat session across mobile & computer
  useEffect(() => {
    if (!currentUser?.uid || !activeSession?.id) return;
    const unsubscribe = firestoreService.listenChatSession(currentUser.uid, activeSession.id, (remoteSession) => {
      setActiveSession(previous => {
        if (!previous || previous.id !== remoteSession.id) return previous;
        // Never let a stale Firestore snapshot overwrite an active local generation or image edit
        if (previous.pending === true || previous.generationState === 'generating') return previous;
        const localCount = Array.isArray(previous.messages) ? previous.messages.length : 0;
        const remoteCount = Array.isArray(remoteSession.messages) ? remoteSession.messages.length : 0;
        if (Number(remoteSession.updatedAt || 0) > Number(previous.updatedAt || 0) || remoteCount > localCount) {
          return {
            ...previous,
            ...remoteSession,
            messages: Array.isArray(remoteSession.messages)
              ? remoteSession.messages.filter(m => m && typeof m === 'object' && typeof m.role === 'string')
              : previous.messages || []
          };
        }
        return previous;
      });
    });
    return () => unsubscribe();
  }, [currentUser?.uid, activeSession?.id]);

  const handleNewChat = useCallback(() => {
    const prevSession = activeSession;
    const prevUid = currentUser?.uid;
    if (prevUid && prevSession?.id && Array.isArray(prevSession?.messages) && prevSession.messages.length > 0) {
      firestoreService.saveChatSession(prevUid, prevSession.id, prevSession).catch(err => {
        console.warn('Auto-save previous chat failed:', err);
      });
    }

    const newChatId = `chat_${Date.now()}`;
    const freshSession = {
      id: newChatId,
      title: 'New Chat',
      messages: [],
      updatedAt: Date.now()
    };

    if (prevUid) {
      try {
        localStorage.setItem(`zulora_active_chat_${prevUid}`, newChatId);
      } catch (e) { /* ignore */ }
    }
    setActiveSession(freshSession);
    setActiveTab('chat');
    onNavigate?.('/dashboard');
  }, [currentUser?.uid, activeSession, onNavigate]);

  const handleSelectChat = useCallback((session) => {
    if (!session || typeof session !== 'object') return;
    if (currentUser?.uid && session?.id) {
      firestoreService.getChatSession(currentUser.uid, String(session.id)).then(fresh => {
        if (fresh && typeof fresh === 'object' && fresh.id === session.id) {
          setActiveSession(prev => prev?.id === fresh.id && Number(fresh.updatedAt || 0) >= Number(prev.updatedAt || 0) ? fresh : prev);
        }
      }).catch(() => {});
    }
    if (currentUser?.uid && session?.id) {
      try {
        localStorage.setItem(`zulora_active_chat_${currentUser.uid}`, String(session.id));
      } catch (e) { /* ignore */ }
    }
    setActiveSession({
      ...session,
      messages: Array.isArray(session.messages)
        ? session.messages.filter(m => m && typeof m === 'object')
        : []
    });
    setActiveTab('chat');
    onNavigate?.('/dashboard');
  }, [currentUser?.uid, onNavigate]);

  const handleUpdateSession = useCallback((updatedSession) => {
    if (!updatedSession || typeof updatedSession !== 'object') return;
    if (currentUser?.uid && updatedSession?.id) {
      try {
        localStorage.setItem(`zulora_active_chat_${currentUser.uid}`, String(updatedSession.id));
      } catch (e) { /* ignore */ }
    }
    setActiveSession(previous => previous?.id === updatedSession.id ? { ...previous, ...updatedSession } : previous || updatedSession);
  }, [currentUser?.uid]);

  const handleSidebarSessionUpdate = useCallback((updatedSession) => {
    if (!updatedSession || typeof updatedSession !== 'object') return;
    setActiveSession(previous =>
      previous?.id === updatedSession.id ? { ...previous, ...updatedSession } : previous
    );
  }, []);

  const handleSelectTab = useCallback((tab) => {
    if (guestMode && tab !== 'chat') {
      setShowGuestUpgrade(true);
      return;
    }
    setActiveTab(tab);
    const routeByTab = {
      chat: '/dashboard',
      image: '/image',
      video: '/video',
      projects: '/projects',
      artifacts: '/artifacts',
      brain: '/brain',
      vault: '/vault',
      studio: '/studio',
      library: '/library',
      'api-keys': '/api-keys',
      admin: '/admin'
    };
    if (onNavigate) onNavigate(routeByTab[tab] || '/dashboard');
  }, [guestMode, onNavigate]);

  if (loading && !isAuthenticated) {
    return <div role="status" className="min-h-screen grid place-items-center bg-slate-50 text-slate-700 dark:bg-[#070b14] dark:text-slate-200"><span className="h-10 w-10 animate-spin rounded-full border-4 border-sky-500 border-t-transparent" /></div>;
  }
  if (!guestMode && (!isAuthenticated || !currentUser)) {
    return <div role="status" className="min-h-screen grid place-items-center bg-slate-50 text-slate-700 dark:bg-[#070b14] dark:text-slate-200">Returning to Zulora AI…</div>;
  }

  return (
    <div className="h-dvh min-h-0 flex flex-col overflow-hidden bg-[#f8fafc] dark:bg-[#070b14] text-slate-900 dark:text-slate-100 transition-colors duration-200">
      {/* Top Navigation Bar */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={handleSelectTab}
        onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onNewChat={handleNewChat}
        onOpenVoiceAssistant={guestMode ? undefined : () => setIsVoiceModalOpen(true)}
        guestMode={guestMode}
        onSignIn={() => onNavigate?.('/login')}
      />

      {/* Main Workspace Layout */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Sidebar Drawer */}
        <Sidebar
          currentChatId={activeSession?.id}
          onSelectChat={handleSelectChat}
          onNewChat={handleNewChat}
          onUpdateSession={handleSidebarSessionUpdate}
          isMobileOpen={isMobileSidebarOpen}
          onCloseMobile={() => setIsMobileSidebarOpen(false)}
          setActiveTab={handleSelectTab}
          onOpenRewards={() => setIsRewardModalOpen(true)}
          onOpenAdDashboard={() => setIsAdDashboardOpen(true)}
        />

        {/* Main Interactive Area — wrapped in DashboardErrorBoundary */}
        <DashboardErrorBoundary>
          <main aria-label={`${safeDisplayName}'s Zulora AI workspace`} className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden relative">
            {/* Keep ChatInterface mounted across tab switches so background generations never abort */}
            <div className={activeTab === 'chat' ? 'flex-1 min-w-0 min-h-0 flex flex-col h-full' : 'hidden'}>
              <ChatInterface
                activeSession={activeSession}
                onUpdateSession={handleUpdateSession}
                onNewChat={handleNewChat}
                onOpenVoiceAssistant={guestMode ? undefined : () => setIsVoiceModalOpen(true)}
                pendingLibraryAsset={pendingLibraryAsset}
                onLibraryAssetConsumed={() => setPendingLibraryAsset(null)}
                guestMode={guestMode}
                onNavigate={onNavigate}
                onOpenRewards={() => setIsRewardModalOpen(true)}
              />
            </div>

            {activeTab === 'image' && <ImageGenerator />}
            {activeTab === 'video' && <VideoGenerator />}
            {activeTab === 'projects' && (
              <ProjectsWorkspace
                onOpenChatSession={handleSelectChat}
                onOpenCodeStudio={() => handleSelectTab('studio')}
                onNewChat={handleNewChat}
              />
            )}
            {activeTab === 'artifacts' && <ArtifactsWorkspace />}
            {activeTab === 'brain' && <AiBrain />}
            {activeTab === 'vault' && <UserVault />}
            {activeTab === 'library' && <Library onInsertIntoChat={asset => { setPendingLibraryAsset(asset); handleSelectTab('chat'); }} />}
            {activeTab === 'api-keys' && <DeveloperApiPortal />}

            {activeTab === 'studio' && (
              <Suspense fallback={<div className="min-h-full grid place-items-center bg-[#070914] text-slate-300">Loading AI Studio...</div>}>
                <AIStudio onExitDashboard={() => handleSelectTab('chat')} />
              </Suspense>
            )}
          </main>
        </DashboardErrorBoundary>
      </div>

      {/* Voice Assistant Modal Overlay */}
      {!guestMode && <VoiceAgentModal
        isOpen={isVoiceModalOpen}
        onClose={() => setIsVoiceModalOpen(false)}
        currentUser={currentUser}
        sessionMessages={activeSession?.messages || []}
        videoContext={activeSession?.videoContext || null}
        onNewTurn={turn => {
          if (currentUser?.uid) {
            const sid = activeSession?.id || `chat_${Date.now()}`;
            const updated = {
              ...(activeSession || { id: sid, title: 'Voice Chat' }),
              messages: [
                ...(Array.isArray(activeSession?.messages) ? activeSession.messages : []),
                { id: Date.now().toString(), role: 'user', content: turn?.user || '', timestamp: Date.now() },
                { id: (Date.now() + 1).toString(), role: 'assistant', content: turn?.assistant || '', timestamp: Date.now(), model: 'Zulora Live Voice' }
              ],
              updatedAt: Date.now()
            };
            handleUpdateSession(updated);
            firestoreService.saveChatSession(currentUser.uid, sid, updated).catch(console.warn);
          }
        }}
      />}

      {/* Modals */}
      <UsageLimitsModal isOpen={isUsageModalOpen} onClose={() => setIsUsageModalOpen(false)} />
      <PricingModal isOpen={isPricingModalOpen} onClose={() => setIsPricingModalOpen(false)} />
      {isSettingsOpen && <AccountSettings onClose={() => setIsSettingsOpen(false)} />}

      {/* Self-Serve User Ad Dashboard Modal */}
      {!guestMode && isAdDashboardOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md animate-fade-slide"
        >
          <div className="relative w-full max-w-2xl h-[85vh] rounded-3xl border border-white/70 dark:border-slate-800 bg-white dark:bg-[#0c1222] shadow-2xl overflow-hidden">
            <UserAdDashboard onClose={() => setIsAdDashboardOpen(false)} />
          </div>
        </div>
      )}

      {/* Ad Reward Modal */}
      {!guestMode && (
        <RewardModal
          isOpen={isRewardModalOpen}
          onClose={() => setIsRewardModalOpen(false)}
        />
      )}

      {guestMode && showGuestUpgrade && <GuestGateModal
        onSignIn={() => { setShowGuestUpgrade(false); onNavigate?.('/login'); }}
        onClose={() => setShowGuestUpgrade(false)}
        reason="sign in with Google to unlock this workspace tool"
        featureName="unlimited Zulora AI"
      />}
    </div>
  );
};

export default Dashboard;
