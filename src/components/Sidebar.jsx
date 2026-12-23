import React, { useState, useEffect } from 'react';
import { 
  Plus, 
  MessageSquare, 
  Search, 
  Trash2, 
  Edit3, 
  Check, 
  X, 
  Zap, 
  Sparkles, 
  Film, 
  Clock, 
  HelpCircle, 
  ChevronLeft, 
  ChevronRight,
  ExternalLink,
  MessageCircle,
  Brain,
  Database,
  FolderOpen,
  FolderKanban,
  Layers,
  KeyRound,
  Shield,
  Gift,
  BarChart2,
  RefreshCw
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SidePanelAdSlot } from './ads/SidePanelAdSlot';
import { firestoreService, TIERS } from '../services/firestoreService';
import { requestLimits } from '../services/generationApi';

export const Sidebar = ({ 
  currentChatId, 
  onSelectChat, 
  onNewChat, 
  onUpdateSession,
  isMobileOpen, 
  onCloseMobile,
  setActiveTab,
  onOpenRewards,
  onOpenAdDashboard
}) => {
  const { 
    currentUser, 
    isPro,
    tier, 
    limits, 
    usage, 
    setIsUsageModalOpen, 
    setIsPricingModalOpen 
  } = useAuth();

  const safeUsage = usage && typeof usage === 'object' ? usage : {};
  const safeLimits = limits && typeof limits === 'object' ? limits : {};

  const [sessions, setSessions] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [resetCountdown, setResetCountdown] = useState('');
  const [serverUsage, setServerUsage] = useState(null);
  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const [clockNow, setClockNow] = useState(Date.now());

  const refreshUsagePanel = async () => {
    if (!currentUser) return;
    setRefreshingUsage(true);
    try {
      const value = await requestLimits(currentUser);
      if (value) setServerUsage(value);
    } finally {
      setRefreshingUsage(false);
    }
  };

  useEffect(() => {
    if (!currentUser) return undefined;
    let active = true;
    let lastFetchAt = 0;
    const refresh = async (event) => {
      if (event?.detail && Number.isFinite(Number(event.detail.usedTokens))) {
        setServerUsage(prev => ({ ...(prev || {}), ...event.detail }));
      }
      const nowMs = Date.now();
      if (event && nowMs - lastFetchAt < 2_500) return;
      lastFetchAt = nowMs;
      const value = await requestLimits(currentUser);
      if (active && value) setServerUsage(value);
    };
    refresh();
    window.addEventListener('zulora-usage-updated', refresh);
    const interval = window.setInterval(() => refresh(), 20_000);
    return () => {
      active = false;
      window.removeEventListener('zulora-usage-updated', refresh);
      window.clearInterval(interval);
    };
  }, [currentUser?.uid]);

  // Real-time cross-device chat session sync via Firestore onSnapshot
  useEffect(() => {
    if (!currentUser?.uid) {
      setSessions([]);
      return;
    }
    const unsubscribe = firestoreService.listenChatSessions(currentUser.uid, (list) => {
      setSessions(Array.isArray(list) ? list.filter(s => s && typeof s === 'object') : []);
    });
    return () => unsubscribe();
  }, [currentUser?.uid]);

  // Credit balance reset uses the earliest active event in the rolling four-hour window.
  useEffect(() => {
    const updateCountdown = () => {
      const serverReset = Date.parse(serverUsage?.resetAt || '');
      const localReset = Number(safeUsage.tokenResetAt) || (Number(safeUsage.tokenWindowStart) ? Number(safeUsage.tokenWindowStart) + 4 * 60 * 60 * 1000 : 0);
      const resetAt = Number.isFinite(serverReset) && serverReset > 0 ? serverReset : localReset;
      const msLeft = Math.max(0, resetAt - Date.now());
      const tokenCount = Math.max(0, Number(serverUsage?.usedTokens ?? safeUsage.tokenUsed) || 0);
      if (!resetAt || tokenCount === 0) {
        setResetCountdown('');
        return;
      }

      if (msLeft === 0) {
        setResetCountdown('Refreshing now');
        return;
      }

      const hours = Math.floor(msLeft / (1000 * 60 * 60));
      const minutes = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((msLeft % (1000 * 60)) / 1000);

      setResetCountdown(hours > 0 ? `${hours}h ${minutes}m ${seconds}s` : `${minutes}m ${seconds}s`);
    };

    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [safeUsage.tokenResetAt, safeUsage.tokenWindowStart, safeUsage.tokenUsed, serverUsage?.resetAt, serverUsage?.usedTokens]);

  useEffect(() => {
    const interval = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const handleStartRename = (session, e) => {
    e.stopPropagation();
    setEditingId(session.id);
    setEditTitle(session.title || 'Untitled Chat');
  };

  const handleSaveRename = async (sessionId, e) => {
    e?.stopPropagation();
    if (!currentUser?.uid || !sessionId || !editTitle.trim()) return;
    const title = editTitle.trim();
    try {
      await firestoreService.renameChatSession(currentUser.uid, sessionId, title);
      setSessions(previous => previous.map(session => session.id === sessionId ? { ...session, title, updatedAt: Date.now() } : session));
      const activeSession = sessions.find(session => session.id === sessionId);
      if (activeSession) onUpdateSession?.({ ...activeSession, title });
      setEditingId(null);
    } catch (error) {
      console.warn('Could not rename chat session:', error);
    }
  };

  const handleDelete = async (sessionId, e) => {
    e.stopPropagation();
    if (!currentUser?.uid || !sessionId) return;
    try {
      if (confirm('Delete this chat session?')) {
        await firestoreService.deleteChatSession(currentUser.uid, sessionId);
        if (currentChatId === sessionId) {
          onNewChat?.();
        }
      }
    } catch (error) {
      console.warn('Could not delete chat session:', error);
    }
  };

  // Group sessions by date
  const now = Date.now();
  const oneDay = 24 * 60 * 60 * 1000;
  const sevenDays = 7 * oneDay;

  const todaySessions = sessions.filter(s => now - (s.updatedAt || 0) < oneDay);
  const weekSessions = sessions.filter(s => {
    const diff = now - (s.updatedAt || 0);
    return diff >= oneDay && diff < sevenDays;
  });
  const olderSessions = sessions.filter(s => now - (s.updatedAt || 0) >= sevenDays);
  const defaultTokenCap = tier === TIERS.ULTRA ? 8_000_000 : (tier === TIERS.PRO || isPro) ? 200_000 : 70_000;
  const tokenCap = Number(serverUsage?.tokenLimit) || defaultTokenCap;
  const tokenWindowStart = Number(safeUsage.tokenWindowStart) || clockNow;
  const tokenWindowExpired = clockNow - tokenWindowStart >= 4 * 60 * 60 * 1000 || tokenWindowStart > clockNow;
  const tokenUsed = Math.max(0, Number(serverUsage?.usedTokens ?? (tokenWindowExpired ? 0 : safeUsage.tokenUsed)) || 0);
  const tokensRemaining = Math.max(0, tokenCap - tokenUsed);
  const tokenPercent = Number.isFinite(Number(serverUsage?.usedPercent))
    ? Math.max(0, Math.min(100, Number(serverUsage.usedPercent)))
    : tokenWindowExpired ? 0 : Math.max(0, Math.min(100, Math.floor(((Number(safeUsage.tokenUsed) || 0) / tokenCap) * 100)));
  const chatLimit = Number(serverUsage?.chatLimit ?? safeLimits.chat) || ((tier === TIERS.PRO || isPro) ? 120 : tier === TIERS.ULTRA ? 300 : 60);
  const chatCount = Number(serverUsage?.chatCount ?? safeUsage.chatCount ?? safeUsage.textUsed) || 0;
  const chatRemaining = Math.max(0, Number(serverUsage?.chatRemaining ?? chatLimit - chatCount));

  const renderSessionItem = (session) => {
    const isSelected = currentChatId === session.id;
    const isEditing = editingId === session.id;

    return (
      <div
        key={session.id}
        onClick={async () => {
          let fullSession = null;
          try {
            fullSession = currentUser?.uid
              ? await firestoreService.getChatSession(currentUser.uid, session.id)
              : null;
          } catch (error) {
            console.warn('Could not load chat session details:', error);
          }
          onSelectChat(fullSession || session);
          if (onCloseMobile) onCloseMobile();
        }}
        className={`group relative flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-all ${
          isSelected
            ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/80 shadow-sm'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {session.mode === 'search' ? (
            <Search className="w-3.5 h-3.5 text-sky-500 shrink-0" />
          ) : (
            <MessageSquare className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-500 shrink-0" />
          )}

          {isEditing ? (
            <div className="flex items-center gap-1 flex-1" onClick={e => e.stopPropagation()}>
              <input
                type="text"
                value={editTitle}
                onChange={e => setEditTitle(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSaveRename(session.id);
                  if (e.key === 'Escape') setEditingId(null);
                }}
                className="w-full px-2 py-0.5 rounded bg-white dark:bg-slate-900 text-xs border border-sky-500 focus:outline-none"
                autoFocus
              />
              <button
                onClick={e => handleSaveRename(session.id, e)}
                className="p-1 text-emerald-500 hover:text-emerald-600"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                onClick={e => {
                  e.stopPropagation();
                  setEditingId(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <span className="truncate flex-1">{session.title || 'Untitled Chat'}</span>
          )}
        </div>

        {/* Action icons on hover */}
        {!isEditing && (
          <div className="hidden group-hover:flex items-center gap-1 shrink-0 ml-1">
            <button
              onClick={e => handleStartRename(session, e)}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded"
              title="Rename chat"
            >
              <Edit3 className="w-3 h-3" />
            </button>
            <button
              onClick={e => handleDelete(session.id, e)}
              className="p-1 text-slate-400 hover:text-red-500 rounded"
              title="Delete chat"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white/70 dark:bg-slate-950/70 backdrop-blur-xl border-r border-slate-200/80 dark:border-slate-800/80">
      
      {/* Top action: New Chat Button */}
      <div className="p-3 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center gap-2">
        <button
          onClick={() => {
            onNewChat();
            if (onCloseMobile) onCloseMobile();
          }}
          className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs text-white azure-gradient-btn shadow-md group"
        >
          <Plus className="w-4 h-4 group-hover:rotate-90 transition-transform duration-200" />
          <span>New Chat & Search</span>
        </button>
        {onCloseMobile && (
          <button
            onClick={onCloseMobile}
            className="md:hidden p-2 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
            title="Close sidebar"
            aria-label="Close sidebar"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        )}
      </div>

      {/* Studios Quick Navigator */}
      <div className="p-3 pb-1 border-b border-slate-200/60 dark:border-slate-800/60">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-2 mb-1.5 block">
          Creative Studios
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => {
              setActiveTab('image');
              if (onCloseMobile) onCloseMobile();
            }}
            className="flex items-center gap-2 p-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-500" />
            <span>Image Studio</span>
          </button>
          <button
            onClick={() => {
              setActiveTab('video');
              if (onCloseMobile) onCloseMobile();
            }}
            className="flex items-center gap-2 p-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 transition-colors"
          >
            <Film className="w-3.5 h-3.5 text-indigo-500" />
            <span>Video Studio</span>
          </button>
          <button
            onClick={() => {
              setActiveTab('projects');
              if (onCloseMobile) onCloseMobile();
            }}
            className="flex items-center gap-2 p-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 transition-colors"
          >
            <FolderKanban className="w-3.5 h-3.5 text-cyan-500" />
            <span>Projects</span>
          </button>
          <button
            onClick={() => {
              setActiveTab('artifacts');
              if (onCloseMobile) onCloseMobile();
            }}
            className="flex items-center gap-2 p-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 transition-colors"
          >
            <Layers className="w-3.5 h-3.5 text-emerald-500" />
            <span>Artifacts</span>
          </button>
        </div>
        <button
          onClick={() => {
            setActiveTab('api-keys');
            if (onCloseMobile) onCloseMobile();
          }}
          className="mt-2 flex w-full items-center gap-2 rounded-xl border border-sky-200/70 bg-white/80 p-2.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50 dark:border-sky-900/60 dark:bg-slate-950/30 dark:text-slate-300 dark:hover:bg-sky-950/40"
        >
          <KeyRound className="h-4 w-4 text-sky-500" />
          <span>Generate Your API Keys</span>
        </button>
        <button
          onClick={() => {
            setActiveTab('brain');
            if (onCloseMobile) onCloseMobile();
          }}
          className="mt-2 flex w-full items-center gap-2 rounded-xl border border-sky-200/70 bg-sky-50/70 p-2.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-100/80 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-slate-300 dark:hover:bg-sky-950/60"
        >
          <Brain className="h-4 w-4 text-sky-500" />
          <span>AI Training &amp; Personal Brain</span>
        </button>
        <button
          onClick={() => {
            setActiveTab('vault');
            if (onCloseMobile) onCloseMobile();
          }}
          className="mt-1 flex w-full items-center gap-2 rounded-xl border border-indigo-200/70 bg-indigo-50/70 p-2.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-100/80 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-slate-300 dark:hover:bg-indigo-950/60"
        >
          <Database className="h-4 w-4 text-indigo-500" />
          <span>Zulora AI Vault</span>
        </button>
        
        
        <button
          type="button"
          onClick={() => {
            onOpenRewards?.();
            if (onCloseMobile) onCloseMobile();
          }}
          className="mt-1 flex w-full items-center gap-2 rounded-xl border border-amber-200/70 bg-amber-50/70 p-2.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:border-amber-300 hover:bg-amber-100/80 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-slate-300 dark:hover:bg-amber-950/60"
        >
          <Gift className="h-4 w-4 text-amber-500" />
          <span>Earn Free Pro (Rewards)</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenAdDashboard?.();
            if (onCloseMobile) onCloseMobile();
          }}
          className="mt-1 flex w-full items-center gap-2 rounded-xl border border-sky-200/70 bg-sky-50/70 p-2.5 text-left text-xs font-semibold text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-100/80 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-slate-300 dark:hover:bg-sky-950/60"
        >
          <BarChart2 className="h-4 w-4 text-sky-500" />
          <span>My Ad Campaigns</span>
        </button>

        {/* Sidebar Ad Banner for Free Users */}
        <SidePanelAdSlot userId={currentUser?.uid || 'guest'} tier={tier} />
      </div>

      {/* History List */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 space-y-4">
        {sessions.length === 0 ? (
          <div className="text-center py-10 px-4">
            <MessageSquare className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700 mb-2" />
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">No chat history yet</p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
              Start asking questions or searching the web!
            </p>
          </div>
        ) : (
          <>
            {todaySessions.length > 0 && (
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-2 mb-1.5 block">
                  Today
                </span>
                <div className="space-y-1">
                  {todaySessions.map(renderSessionItem)}
                </div>
              </div>
            )}

            {weekSessions.length > 0 && (
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-2 mb-1.5 block">
                  Previous 7 Days
                </span>
                <div className="space-y-1">
                  {weekSessions.map(renderSessionItem)}
                </div>
              </div>
            )}

            {olderSessions.length > 0 && (
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-2 mb-1.5 block">
                  Older
                </span>
                <div className="space-y-1">
                  {olderSessions.map(renderSessionItem)}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Usage & Credit Summary Card */}
      <div className="p-3 border-t border-slate-200/80 dark:border-slate-800/80">
        <div className="p-3 rounded-2xl glass-pearl dark:glass-dark border border-slate-200 dark:border-slate-800/80 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-sky-500" />
              <span>Usage Limits</span>
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold flex items-center gap-1">
                <Clock className="w-3 h-3 text-slate-400" />
                <span>{tokenUsed > 0 ? `${resetCountdown}` : '4h window'}</span>
              </span>
              <button
                type="button"
                onClick={refreshUsagePanel}
                disabled={refreshingUsage}
                title="Refresh live token usage"
                aria-label="Refresh usage"
                className="p-1 rounded-md text-slate-400 hover:text-sky-500 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${refreshingUsage ? 'animate-spin text-sky-500' : ''}`} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5" aria-label="Usage counters">
            {[
              { label: 'Chats left', used: chatRemaining, limit: chatLimit },
              { label: 'Images', used: safeUsage.imageCount ?? safeUsage.imageUsed ?? 0, limit: safeLimits.image },
              { label: 'Videos', used: safeUsage.videoCount ?? safeUsage.videoUsed ?? 0, limit: safeLimits.video }
            ].map(counter => (
              <div key={counter.label} className="rounded-lg bg-slate-50 px-2 py-1.5 text-center dark:bg-slate-900/70">
                <p className="text-[9px] font-medium text-slate-500 dark:text-slate-400">{counter.label}</p>
                <p className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                  {Number(counter.used) || 0}{Number(counter.limit) > 0 ? ` / ${Number(counter.limit)}` : ''}
                </p>
              </div>
            ))}
          </div>

          {/* Rolling four-hour AI credit allocation */}
          <div>
            <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 mb-1">
              <span>{tokenCap.toLocaleString()} Credits / 4 Hours</span>
              <span>{tokenPercent}% used</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div 
                className={`h-full rounded-full transition-all duration-300 ${tokenPercent >= 90 ? 'bg-amber-500' : 'bg-sky-500'}`}
                style={{ width: `${tokenPercent}%` }}
              />
            </div>
            <p className="mt-1 text-right text-[9px] text-slate-500 dark:text-slate-400">{tokensRemaining.toLocaleString()} credits remaining</p>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={() => setIsUsageModalOpen(true)}
              className="flex-1 py-1.5 px-2 rounded-xl text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors text-center"
            >
              Details
            </button>
            {!isPro && tier === TIERS.FREE ? (
              <button
                onClick={() => setIsPricingModalOpen(true)}
                className="flex-1 py-1.5 px-2 rounded-xl text-[11px] font-bold text-white azure-gradient-btn text-center"
              >
                Upgrade 2x
              </button>
            ) : (
              <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400 px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-200/60 dark:border-sky-800/50">
                {tier === TIERS.ULTRA ? 'Ultra Pro Max · Active' : 'Pro Plan · Active'}
              </span>
            )}
          </div>
        </div>

        {/* WhatsApp & Email Help shortcuts */}
        <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-1">
          <a
            href="https://wa.me/916395211325"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 hover:text-emerald-500 transition-colors"
          >
            <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
            <span>WA Help</span>
          </a>
          <a
            href="mailto:zulora.help@gmail.com"
            className="hover:text-sky-500 transition-colors"
          >
            Email Support
          </a>
        </div>
      </div>

    </div>
  );

  return (
    <>
      {/* Desktop Sidebar Rail */}
      <aside 
        className={`hidden md:block min-h-0 shrink-0 transition-all duration-300 h-full ${
          isCollapsed ? 'w-16' : 'w-72'
        }`}
      >
        {isCollapsed ? (
          <div className="flex h-full min-h-0 flex-col items-center space-y-4 overflow-y-auto py-4 bg-white/70 dark:bg-slate-950/70 border-r border-slate-200 dark:border-slate-800">
            <button
              onClick={() => setIsCollapsed(false)}
              className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
              title="Expand Sidebar"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
            <button
              onClick={onNewChat}
              className="p-3 rounded-xl azure-gradient-btn text-white shadow-md"
              title="New Chat"
            >
              <Plus className="w-5 h-5" />
            </button>
            <button
              onClick={() => setActiveTab('image')}
              className="p-2.5 rounded-xl text-slate-600 dark:text-slate-400 hover:text-sky-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Image Studio"
            >
              <Sparkles className="w-5 h-5" />
            </button>
            <button
              onClick={() => setActiveTab('video')}
              className="p-2.5 rounded-xl text-slate-600 dark:text-slate-400 hover:text-indigo-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Video Studio"
            >
              <Film className="w-5 h-5" />
            </button>
            <button
              onClick={() => setActiveTab('api-keys')}
              className="p-2.5 rounded-xl text-slate-600 dark:text-slate-400 hover:text-sky-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Generate Your API Keys"
            >
              <KeyRound className="w-5 h-5" />
            </button>
            <button
              onClick={() => setActiveTab('vault')}
              className="p-2.5 rounded-xl text-slate-600 dark:text-slate-400 hover:text-indigo-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Zulora AI Vault"
            >
              <Database className="w-5 h-5" />
            </button>
            
            <button
              onClick={() => setIsUsageModalOpen(true)}
              className="p-2.5 rounded-xl text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Usage Limits"
            >
              <Zap className="w-5 h-5" />
            </button>
          </div>
        ) : (
          <div className="relative h-full">
            {sidebarContent}
            <button
              onClick={() => setIsCollapsed(true)}
              className="absolute -right-3 top-5 p-1 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-sky-500 shadow-md z-10"
              title="Collapse sidebar"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Drawer Overlay */}
      {isMobileOpen && (
        <div className="fixed inset-x-0 bottom-0 top-14 z-[70] flex md:hidden">
          <div 
            className="fixed inset-x-0 bottom-0 top-14 bg-slate-900/60 backdrop-blur-sm transition-opacity"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full max-h-full w-[min(20rem,88vw)] max-w-[calc(100vw-1rem)] shadow-2xl animate-slide-right">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
};

export default Sidebar;



