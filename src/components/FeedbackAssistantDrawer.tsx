import React, { useState } from 'react';
import {
  CheckCircle2,
  Headset,
  HelpCircle,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minus,
  Send,
  Sparkles,
  ThumbsDown,
  X,
} from 'lucide-react';
import { addDoc, collection } from 'firebase/firestore';
import { db } from '../services/firebase';
import { useAuth } from '../context/AuthContext';
import { apiRouter } from '../services/apiRouter';
import ZuloraLogo from './ZuloraLogo';

export const FEEDBACK_CATEGORIES = [
  'Bug / Glitch',
  'UI / Design',
  'AI Response Quality',
  'Speed / Performance',
  'Feature Request',
  'What I Dislike',
] as const;

export function normalizeFeedbackTopicKey(message: string, category: string): string {
  const words = String(message || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !['the', 'and', 'for', 'with', 'not', 'this', 'that', 'when', 'very', 'please', 'fix', 'have', 'from'].includes(w))
    .slice(0, 4)
    .sort();
  return `${String(category || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${words.join('-') || 'general'}`;
}

export default function FeedbackAssistantDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { currentUser, userProfile, tier, usage, limits } = useAuth();
  const [minimized, setMinimized] = useState(false);
  const [mode, setMode] = useState<'help' | 'feedback'>('help');
  const [category, setCategory] = useState<string>(FEEDBACK_CATEGORIES[0]);
  const [feedbackText, setFeedbackText] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState('');

  const [helpMessages, setHelpMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([
    {
      role: 'assistant',
      text: 'Hi! I am Zulora Support. Ask me about your account ID, plan, live token usage, Drive sync, or switch to "Send Feedback" to report a bug or suggestion.',
    },
  ]);
  const [helpInput, setHelpInput] = useState('');
  const [helpBusy, setHelpBusy] = useState(false);

  if (!open) return null;

  const userEmail = currentUser?.email || userProfile?.email || guestEmail.trim() || 'guest@zulora.in';
  const accountId = currentUser?.uid || 'guest-session';
  const tokenUsed = Number(usage?.tokenUsed || 0);
  const tokenLimit = tier === 'ultra' ? 8_000_000 : tier === 'pro' ? 200_000 : 70_000;
  const tokensLeft = Math.max(0, tokenLimit - tokenUsed);
  const expiresMs = userProfile?.proExpiresAt ? Date.parse(String(userProfile.proExpiresAt)) : 0;
  const daysLeft = (tier === 'pro' || tier === 'ultra') && Number.isFinite(expiresMs) && expiresMs > Date.now()
    ? Math.max(1, Math.ceil((expiresMs - Date.now()) / 86_400_000))
    : null;

  if (minimized) {
    return (
      <div className="fixed bottom-4 right-4 z-[130] flex items-center gap-1.5 rounded-2xl border border-sky-200/90 bg-white/95 px-3.5 py-2 shadow-2xl backdrop-blur-xl dark:border-slate-700 dark:bg-slate-900/95">
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="flex items-center gap-2 text-xs font-bold text-slate-800 hover:text-sky-600 dark:text-white dark:hover:text-sky-400"
          title="Expand Zulora Support"
        >
          <Headset className="h-4 w-4 text-sky-500" />
          <span>Zulora Support</span>
          <Maximize2 className="h-3 w-3 text-slate-400" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Zulora Support"
          className="ml-1 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = feedbackText.trim();
    if (!text) return;
    setSubmitting(true);
    setSubmittedNotice('');

    const now = Date.now();
    const dateKey = new Date(now).toISOString().slice(0, 10);
    const topicKey = normalizeFeedbackTopicKey(text, category);
    const record = {
      userId: accountId,
      userEmail,
      category,
      message: text,
      topicKey,
      dateKey,
      createdAt: now,
      tier: String(tier || 'free'),
      status: 'open',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 140) : '',
    };

    try {
      await addDoc(collection(db, 'feedback_submissions'), record);
    } catch {
      try {
        const key = 'zulora_feedback_submissions_local';
        const prev = JSON.parse(localStorage.getItem(key) || '[]');
        localStorage.setItem(key, JSON.stringify([{ id: `fb_${now}`, ...record }, ...(Array.isArray(prev) ? prev : [])].slice(0, 100)));
      } catch { /* ignore */ }
    }

    setFeedbackText('');
    setSubmittedNotice(`Support ticket logged (${category}) under ${userEmail}.`);
    setSubmitting(false);
  };

  const handleSendHelpQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = helpInput.trim();
    if (!q || helpBusy) return;
    setHelpInput('');
    const nextHistory = [...helpMessages, { role: 'user' as const, text: q }];
    setHelpMessages(nextHistory);
    setHelpBusy(true);
    try {
      const prompt = `[ZULORA SUPPORT ASSISTANT — LIVE USER TELEMETRY]
Account UID: ${accountId}
Email: ${userEmail}
Plan: ${String(tier || 'free').toUpperCase()} (${daysLeft !== null ? `${daysLeft} days left` : 'Free tier'})
Usage: ${tokenUsed.toLocaleString()} used / ${tokensLeft.toLocaleString()} remaining of ${tokenLimit.toLocaleString()} rolling 4h tokens; Chats limit: ${limits?.chat || 60}
Pricing: Free ₹0, Pro ₹299/month, Ultra Pro Max ₹599/month
Answer helpfully and concisely about the user's account, plan, usage, Drive sync, or Zulora AI features.
User question: ${q}`;
      const res = await apiRouter.generateChat(
        prompt,
        nextHistory.slice(-6).map(m => ({ role: m.role, content: m.text })),
        {
          model: 'gemini-3.5-flash-lite',
          effortLevel: 'low',
          simpleQuery: true,
          currentUser,
          maxTokens: 600,
        }
      );
      setHelpMessages(prev => [...prev, { role: 'assistant', text: String(res?.text || 'Switch to "Send Feedback" anytime to log an issue directly with Shiven Panwar & team.') }]);
    } catch {
      setHelpMessages(prev => [...prev, { role: 'assistant', text: `Account ID: ${accountId} · Plan: ${String(tier || 'free').toUpperCase()} · ${tokensLeft.toLocaleString()} tokens left. Use "Send Feedback" to log any issue.` }]);
    } finally {
      setHelpBusy(false);
    }
  };

  return (
    <aside
      role="dialog"
      aria-label="Zulora Support Assistant"
      className="fixed bottom-4 right-4 z-[130] flex max-h-[78dvh] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-sky-200/80 bg-gradient-to-br from-[#f8fdff] via-white to-[#edf7ff] shadow-2xl dark:border-slate-700 dark:from-[#0a1526] dark:via-[#0b1220] dark:to-[#101b2f]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-sky-100 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <ZuloraLogo variant="star" className="h-8 w-8 shrink-0 rounded-xl shadow-xs" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-slate-900 dark:text-white">Zulora Support</h2>
            <p className="truncate text-[10px] text-slate-500">{userEmail} · {String(tier || 'free').toUpperCase()}</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMinimized(true)}
            aria-label="Minimize Zulora Support"
            title="Minimize"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Zulora Support"
            title="Close"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5 border-b border-slate-200/70 bg-white/70 p-2 dark:border-slate-800 dark:bg-slate-900/60">
        <button
          type="button"
          onClick={() => setMode('help')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-bold transition ${
            mode === 'help'
              ? 'bg-sky-500 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <HelpCircle className="h-3.5 w-3.5" /> Support Chat
        </button>
        <button
          type="button"
          onClick={() => setMode('feedback')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-bold transition ${
            mode === 'feedback'
              ? 'bg-sky-500 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <MessageSquarePlus className="h-3.5 w-3.5" /> Send Feedback
        </button>
      </div>

      {mode === 'feedback' ? (
        <form onSubmit={handleSubmitFeedback} className="flex-1 space-y-3 overflow-y-auto p-3.5">
          {!currentUser?.email && (
            <input
              type="email"
              value={guestEmail}
              onChange={e => setGuestEmail(e.target.value)}
              placeholder="Your Gmail / Email (optional)"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          )}

          <div className="flex flex-wrap gap-1">
            {FEEDBACK_CATEGORIES.map(cat => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-full px-2.5 py-1 text-[10px] font-semibold transition ${
                  category === cat
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'border border-slate-200 bg-white text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {cat === 'What I Dislike' && <ThumbsDown className="mr-1 inline h-2.5 w-2.5" />}
                {cat}
              </button>
            ))}
          </div>

          <textarea
            required
            rows={4}
            value={feedbackText}
            onChange={e => setFeedbackText(e.target.value)}
            placeholder="Share bugs, dislikes, or feature requests..."
            className="w-full rounded-2xl border border-slate-200 bg-white p-3 text-xs text-slate-900 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />

          {submittedNotice && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
              <span>{submittedNotice}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !feedbackText.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl azure-gradient-btn py-2.5 text-xs font-bold text-white shadow-sm disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Submit Feedback
          </button>
        </form>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
            {helpMessages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-sky-500 text-white'
                      : 'border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}
            {helpBusy && (
              <div className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs text-slate-500 dark:bg-slate-900">
                <Sparkles className="h-3.5 w-3.5 animate-pulse text-sky-500" /> Checking account &amp; docs...
              </div>
            )}
          </div>
          <form onSubmit={handleSendHelpQuery} className="flex gap-2 border-t border-slate-200 p-2.5 dark:border-slate-800">
            <input
              value={helpInput}
              onChange={e => setHelpInput(e.target.value)}
              placeholder="Ask about your ID, plan, usage, or features..."
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={helpBusy || !helpInput.trim()}
              className="rounded-xl bg-sky-500 px-3 py-2 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </aside>
  );
}
