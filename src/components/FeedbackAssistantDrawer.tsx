import React, { useState } from 'react';
import {
  CheckCircle2,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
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
  const { currentUser, userProfile, tier } = useAuth();
  const [mode, setMode] = useState<'feedback' | 'help'>('feedback');
  const [category, setCategory] = useState<string>(FEEDBACK_CATEGORIES[0]);
  const [feedbackText, setFeedbackText] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState('');
  const [errorText, setErrorText] = useState('');

  // Help Q&A chat state
  const [helpMessages, setHelpMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([
    {
      role: 'assistant',
      text: 'Hi! I am Zulora Help & Feedback Assistant. Ask me anything about Zulora AI (Pro plans, Drive sync, 3D games, Video grid analysis) or switch to "Send Feedback" to tell Shiven Panwar & team what to fix or improve.',
    },
  ]);
  const [helpInput, setHelpInput] = useState('');
  const [helpBusy, setHelpBusy] = useState(false);

  if (!open) return null;

  const userEmail = currentUser?.email || userProfile?.email || guestEmail.trim() || 'guest@zulora.in';

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = feedbackText.trim();
    if (!text) return;
    setSubmitting(true);
    setErrorText('');
    setSubmittedNotice('');

    const now = Date.now();
    const dateKey = new Date(now).toISOString().slice(0, 10);
    const topicKey = normalizeFeedbackTopicKey(text, category);
    const record = {
      userId: currentUser?.uid || 'guest',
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
      // Save local backup if Firestore rules/network delay occurs
      try {
        const key = 'zulora_feedback_submissions_local';
        const prev = JSON.parse(localStorage.getItem(key) || '[]');
        localStorage.setItem(key, JSON.stringify([{ id: `fb_${now}`, ...record }, ...(Array.isArray(prev) ? prev : [])].slice(0, 100)));
      } catch { /* ignore */ }
    }

    setFeedbackText('');
    setSubmittedNotice(`Feedback logged (${category}) under ${userEmail}. Thank you for helping make Zulora AI better!`);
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
      const prompt = `[ZULORA HELP & SUPPORT ASSISTANT]
Answer clearly about Zulora AI (zulora.in, built by Shiven Panwar):
- Plans: Free (₹0, 60 chats/4h, 70k tokens/4h, 40s video, 5 Swarm runs/day), Pro (₹299/mo, 120 chats/4h, 200k tokens/4h, 60s video, 15x Swarm), Ultra Pro Max (₹599/mo, 300 chats/4h, 8M tokens/4h).
- Features: Unified Zulora Drive (drive.zulora.in), Image Studio, Video Contact-Sheet Grid & Highlight Clipper, Projects & Artifacts Workspaces, Direct PDF Download, Personal Brain & Vault.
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
      setHelpMessages(prev => [...prev, { role: 'assistant', text: String(res?.text || 'Please switch to Send Feedback if you would like the team to look into this directly!') }]);
    } catch {
      setHelpMessages(prev => [...prev, { role: 'assistant', text: 'I had trouble reaching the help engine just now — you can still submit your feedback directly in the Send Feedback tab!' }]);
    } finally {
      setHelpBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end justify-end bg-slate-950/40 p-2 backdrop-blur-xs sm:p-5"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Zulora Feedback & Help Assistant"
        className="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-3xl border border-white/80 bg-gradient-to-br from-[#f8fdff] via-white to-[#edf7ff] shadow-2xl dark:border-slate-700 dark:from-[#0a1526] dark:via-[#0b1220] dark:to-[#101b2f] sm:max-w-md"
      >
        <div className="flex items-center justify-between gap-3 border-b border-sky-100 px-4 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <ZuloraLogo variant="star" className="h-8 w-8 rounded-xl shadow-xs" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Zulora Feedback &amp; Help</h2>
              <p className="text-[10px] text-slate-500">Report dislikes, bugs, or ask product questions</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Feedback Assistant"
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-slate-200/70 bg-white/70 p-2 dark:border-slate-800 dark:bg-slate-900/60">
          <button
            type="button"
            onClick={() => setMode('feedback')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
              mode === 'feedback'
                ? 'bg-sky-500 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" /> Send Feedback
          </button>
          <button
            type="button"
            onClick={() => setMode('help')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
              mode === 'help'
                ? 'bg-sky-500 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <HelpCircle className="h-3.5 w-3.5" /> Ask Help AI
          </button>
        </div>

        {mode === 'feedback' ? (
          <form onSubmit={handleSubmitFeedback} className="flex-1 space-y-3.5 overflow-y-auto p-4">
            <div className="rounded-2xl border border-sky-100 bg-sky-50/70 p-3 text-xs text-slate-700 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-slate-300">
              Tell us honestly what you dislike, what feels slow, or what feature you want next. Every report goes straight to the Admin Feedback dashboard.
            </div>

            {!currentUser?.email && (
              <div>
                <label className="mb-1 block text-[11px] font-bold text-slate-700 dark:text-slate-300">Your Gmail / Email</label>
                <input
                  type="email"
                  value={guestEmail}
                  onChange={e => setGuestEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-[11px] font-bold text-slate-700 dark:text-slate-300">Category</label>
              <div className="flex flex-wrap gap-1.5">
                {FEEDBACK_CATEGORIES.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      category === cat
                        ? 'bg-sky-500 text-white shadow-xs'
                        : 'border border-slate-200 bg-white text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {cat === 'What I Dislike' && <ThumbsDown className="mr-1 inline h-3 w-3" />}
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-700 dark:text-slate-300">Your Feedback / Query</label>
              <textarea
                required
                rows={4}
                value={feedbackText}
                onChange={e => setFeedbackText(e.target.value)}
                placeholder="Describe what happened, what you disliked, or what change you want..."
                className="w-full rounded-2xl border border-slate-200 bg-white p-3 text-xs text-slate-900 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            {submittedNotice && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <span>{submittedNotice}</span>
              </div>
            )}
            {errorText && <p className="text-xs text-rose-500">{errorText}</p>}

            <button
              type="submit"
              disabled={submitting || !feedbackText.trim()}
              className="flex w-full items-center justify-center gap-2 rounded-xl azure-gradient-btn py-2.5 text-xs font-bold text-white shadow-sm disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Submit Feedback
            </button>
          </form>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {helpMessages.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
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
                <div className="inline-flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs text-slate-500 dark:bg-slate-900">
                  <Sparkles className="h-3.5 w-3.5 animate-pulse text-sky-500" /> Replying...
                </div>
              )}
            </div>
            <form onSubmit={handleSendHelpQuery} className="flex gap-2 border-t border-slate-200 p-3 dark:border-slate-800">
              <input
                value={helpInput}
                onChange={e => setHelpInput(e.target.value)}
                placeholder="Ask a question about Zulora..."
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={helpBusy || !helpInput.trim()}
                className="rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
