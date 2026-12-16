import React from 'react';
import { ArrowLeft, Database, Lock, Mail, Phone, ShieldCheck, Trash2 } from 'lucide-react';

interface PrivacyPageProps {
  onNavigate?: (path: string, replace?: boolean) => void;
}

const PRIVACY_SECTIONS = [
  {
    id: 'overview',
    title: '1. Overview & App Identity',
    paragraphs: [
      'Zulora AI (zulora.in and the Zulora AI Android application) is operated by Shiven Panwar. This Privacy Policy explains how we collect, process, store, and protect your data when you use our AI chat workspace, media creation studios, Autonomous Multi-Agent Swarm, Developer API Gateway, or Zulora Drive.',
      'By creating an account or using the Zulora AI web or Android app, you consent to the data practices described below.'
    ]
  },
  {
    id: 'collection',
    title: '2. Information We Collect',
    paragraphs: [
      'We collect only the minimum information required to run requested AI, cloud storage, and subscription features reliably:'
    ],
    bullets: [
      'Account & Identity Data: Name, email address, profile photo URL, and Firebase Authentication UID when you sign in with Google or email.',
      'Prompts, Chats & Media Inputs: Text queries, uploaded images, videos (up to 40s Free / 60s Pro), PDFs/documents, voice transcripts, and user-configured Personal Brain / Zulora Vault instructions stored under your account.',
      'Cloud Media Persistence (30-Day Lifecycle): Uploaded chat images and videos may be hosted on Cloudinary (secured TLS URLs) with a 30-day automatic lifecycle expiry or stored in your Zulora Drive folder.',
      'Subscription & Payment Requests: Plan tier selections, 12-digit UTR / transaction IDs, contact email, or mobile number submitted voluntarily for manual Pro approval in the Admin queue.',
      'Developer API Telemetry: SHA-256 hashed zl_live_* API keys, per-minute/daily request counts, and token totals used strictly to enforce quota fairness and prevent abuse.'
    ]
  },
  {
    id: 'usage',
    title: '3. How We Use Your Data',
    paragraphs: [
      'Your prompts, media uploads, and preferences are processed solely to deliver requested answers, build code/3D apps/PDFs, analyze or edit your uploaded media, authenticate your workspace, verify Pro upgrades, and maintain platform security.',
      'We never sell, rent, or trade your personal information or uploaded media to data brokers or third-party advertisers.'
    ]
  },
  {
    id: 'providers',
    title: '4. AI Inference, Cloud & Analytics Partners',
    paragraphs: [
      'To execute requested actions, specific prompt payloads and attachments are transmitted securely over HTTPS to infrastructure and model providers including Google Firebase (Auth, Firestore, Storage), Cloudinary (media hosting & video processing), and AI/search compute providers.',
      'Zulora AI adheres to applicable Google Play User Data policies and never grants third parties permission to send unsolicited marketing communications to your email.'
    ]
  },
  {
    id: 'permissions',
    title: '5. Android & Device Permissions',
    paragraphs: [
      'When running on Android or mobile browsers, optional hardware permissions are requested only at the moment you trigger the corresponding feature:'
    ],
    bullets: [
      'Microphone (Optional): Used solely during Live Voice conversations or voice-to-text prompts while active.',
      'Photos, Videos & Files (Optional): Used only when you manually select images, videos, or documents to attach or export.',
      'Notifications (Optional): Used strictly for user-scheduled reminders, alarms, or completed background task alerts.'
    ]
  },
  {
    id: 'retention',
    title: '6. Data Retention, Controls & Account Deletion',
    paragraphs: [
      'You stay in full control of your chats, Vault memories, API keys, and files:'
    ],
    bullets: [
      'In-App Deletion: Delete individual chat sessions, clear Personal Brain / Vault memories, revoke API keys, or remove saved assets directly inside Settings & Library.',
      'Cloudinary Uploaded Chat Media: Uploaded chat videos and images expire automatically after 30 days unless saved permanently in your Zulora Drive.',
      'Full Account Deletion Request: Request complete permanent deletion of your account profile, chat history, Pro records, and stored data anytime by emailing zulora.help@gmail.com from your registered email (processed within 7 business days).'
    ]
  },
  {
    id: 'children',
    title: '7. Children’s Privacy & Age Requirement',
    paragraphs: [
      'Zulora AI is intended for users aged 13 and older (or the minimum digital consent age in your jurisdiction). We do not knowingly collect personal data from children under 13. Contact zulora.help@gmail.com immediately if you believe a child under 13 has created an account so we can remove it promptly.'
    ]
  }
];

export default function PrivacyPage({ onNavigate }: PrivacyPageProps) {
  const handleNav = (path: string) => (e: React.MouseEvent) => {
    if (onNavigate) {
      e.preventDefault();
      onNavigate(path, false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#f9fcff] via-[#edf6ff] to-[#f8faff] text-slate-900">
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <a
            href="/"
            onClick={handleNav('/')}
            className="inline-flex items-center gap-2 rounded-xl border border-sky-200/80 bg-white/85 px-3.5 py-2 text-xs font-bold text-slate-700 shadow-xs backdrop-blur-md transition hover:border-sky-300 hover:text-sky-600"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Zulora AI
          </a>

          <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
            <a href="/terms" onClick={handleNav('/terms')} className="hover:text-sky-600 transition-colors">Terms &amp; Conditions</a>
            <span className="text-slate-300">·</span>
            <a href="/about" onClick={handleNav('/about')} className="hover:text-sky-600 transition-colors">About Zulora</a>
            <span className="text-slate-300">·</span>
            <a href="/dashboard" onClick={handleNav('/dashboard')} className="hover:text-sky-600 transition-colors">Workspace</a>
          </div>
        </div>

        <header className="rounded-3xl border border-white/90 bg-white/85 p-7 shadow-[0_22px_65px_rgba(43,87,145,0.10)] backdrop-blur-xl sm:p-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-sky-700">
            <Lock className="h-3.5 w-3.5" />
            Google Play &amp; Web Privacy Policy
          </div>
          <h1 className="mt-4 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
            Zulora AI Privacy Policy
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
            Clear transparency on how Zulora AI (<a href="https://zulora.in" className="font-semibold text-sky-600 underline underline-offset-2">zulora.in</a>) handles your account, uploaded media, AI requests, and deletion rights across web and Android.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-slate-500">
            <span><strong>Effective Date:</strong> December 16, 2026</span>
            <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> TLS Encrypted Transit</span>
            <span className="inline-flex items-center gap-1"><Database className="h-3.5 w-3.5 text-sky-500" /> Owner-Scoped Storage</span>
            <span className="inline-flex items-center gap-1"><Trash2 className="h-3.5 w-3.5 text-rose-500" /> Self-Serve &amp; Email Deletion</span>
          </div>
        </header>

        <main className="mt-6 space-y-4">
          {PRIVACY_SECTIONS.map(sec => (
            <section
              key={sec.id}
              id={sec.id}
              className="rounded-2xl border border-sky-100/90 bg-white/85 p-6 shadow-sm backdrop-blur-md sm:p-7"
            >
              <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
                {sec.title}
              </h2>
              <div className="mt-3 space-y-2.5 text-sm leading-relaxed text-slate-600">
                {sec.paragraphs.map((p, idx) => (
                  <p key={idx}>{p}</p>
                ))}
                {sec.bullets && (
                  <ul className="mt-2 list-disc space-y-2 pl-5 text-slate-600">
                    {sec.bullets.map((item, bIdx) => (
                      <li key={bIdx}>{item}</li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ))}

          <section className="rounded-2xl border border-sky-200/80 bg-sky-50/70 p-6 backdrop-blur-md sm:p-7">
            <h2 className="text-lg font-extrabold text-slate-900">8. Privacy &amp; Data Deletion Contact</h2>
            <p className="mt-2 text-sm text-slate-600">
              For privacy inquiries, Google Play data requests, or complete account deletion, reach our support team directly:
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-700">
              <a href="mailto:zulora.help@gmail.com" className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3.5 py-2 hover:border-sky-300 hover:text-sky-600">
                <Mail className="h-3.5 w-3.5 text-sky-500" />
                zulora.help@gmail.com
              </a>
              <a href="https://wa.me/916395211325" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3.5 py-2 hover:border-sky-300 hover:text-sky-600">
                <Phone className="h-3.5 w-3.5 text-emerald-500" />
                WhatsApp +91 6395211325
              </a>
            </div>
          </section>
        </main>

        <footer className="mt-8 flex flex-wrap items-center justify-center gap-4 border-t border-sky-200/60 pt-6 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} Zulora AI · Shiven Panwar</span>
          <a href="/" onClick={handleNav('/')} className="hover:text-sky-600">Home</a>
          <a href="/terms" onClick={handleNav('/terms')} className="hover:text-sky-600">Terms &amp; Conditions</a>
          <a href="/about" onClick={handleNav('/about')} className="hover:text-sky-600">About</a>
          <a href="/dashboard" onClick={handleNav('/dashboard')} className="hover:text-sky-600">AI Workspace</a>
        </footer>
      </div>
    </div>
  );
}
