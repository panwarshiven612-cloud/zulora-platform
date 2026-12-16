import React from 'react';
import { ArrowLeft, Cpu, Globe, KeyRound, Mail, Phone, Rocket, ShieldCheck, Sparkles } from 'lucide-react';
import ZuloraLogo from '../components/ZuloraLogo';

interface AboutPageProps {
  onNavigate?: (path: string, replace?: boolean) => void;
}

const CAPABILITIES = [
  {
    icon: Sparkles,
    title: 'Multi-Engine AI Chat & Swarm',
    desc: 'Adaptive routing across flagship Zulora 4 Hydrogen and Zulora 3.8 Flash models with autonomous 13-agent Swarm execution and checkpoint resume.'
  },
  {
    icon: Cpu,
    title: 'Mobile-First 3D Games, Apps & Web',
    desc: 'Full HTML5, Three.js WebGL, and responsive interactive builds engineered cleanly for both Android touchscreens and desktop browsers.'
  },
  {
    icon: Globe,
    title: 'Multimodal Video, Image & PDF Suite',
    desc: 'Upload clips for transcript-first analysis and direct video editing, generate studio images, export real PDFs, and sync assets to Zulora Drive.'
  },
  {
    icon: KeyRound,
    title: 'Developer API Gateway',
    desc: 'OpenAI-compatible /api/v1/chat/completions and /api/v1/models endpoints powered by SHA-256 hashed zl_live_* keys with transparent live quotas.'
  }
];

export default function AboutPage({ onNavigate }: AboutPageProps) {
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
            <a href="/privacy" onClick={handleNav('/privacy')} className="hover:text-sky-600 transition-colors">Privacy Policy</a>
            <span className="text-slate-300">·</span>
            <a href="/terms" onClick={handleNav('/terms')} className="hover:text-sky-600 transition-colors">Terms &amp; Conditions</a>
            <span className="text-slate-300">·</span>
            <a href="/dashboard" onClick={handleNav('/dashboard')} className="hover:text-sky-600 transition-colors">Workspace</a>
          </div>
        </div>

        <header className="rounded-3xl border border-white/90 bg-white/85 p-7 shadow-[0_22px_65px_rgba(43,87,145,0.10)] backdrop-blur-xl sm:p-10">
          <div className="flex items-center gap-3">
            <ZuloraLogo className="h-10 w-10" variant="brand" />
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-sky-700">
              <Rocket className="h-3.5 w-3.5" />
              About Zulora AI
            </div>
          </div>
          <h1 className="mt-5 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
            Built for Fast Creation, Learning &amp; Engineering
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
            Zulora AI (<a href="https://zulora.in" className="font-semibold text-sky-600 underline underline-offset-2">zulora.in</a>) is an all-in-one AI studio created by Indian young entrepreneur <strong>Shiven Panwar</strong>, unifying flagship conversational AI, autonomous multi-agent coding, live web search, video/image tools, and Zulora Drive for creators, students, and developers across web and Android.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-slate-500">
            <span><strong>Founder &amp; Operator:</strong> Shiven Panwar</span>
            <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Web &amp; Android Ready</span>
            <a href="https://drive.zulora.in" target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-600 hover:underline">Zulora Drive Ecosystem</a>
          </div>
        </header>

        <section className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {CAPABILITIES.map(cap => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
                className="rounded-2xl border border-sky-100/90 bg-white/85 p-5 shadow-sm backdrop-blur-md sm:p-6"
              >
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                  <Icon className="h-4.5 w-4.5" />
                </div>
                <h2 className="mt-3 text-base font-extrabold text-slate-900">{cap.title}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{cap.desc}</p>
              </div>
            );
          })}
        </section>

        <section className="mt-6 rounded-2xl border border-sky-200/80 bg-sky-50/70 p-6 backdrop-blur-md sm:p-7">
          <h2 className="text-lg font-extrabold text-slate-900">Official Publisher &amp; Support Details</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Zulora AI &amp; Zulora Drive are published and maintained by <strong>Shiven Panwar</strong> at <strong>zulora.in</strong>. Need assistance with your account, Pro subscription verification, API keys, or data rights? Contact us anytime:
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-700">
            <a href="mailto:zulora.help@gmail.com" className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3.5 py-2 hover:border-sky-300 hover:text-sky-600">
              <Mail className="h-3.5 w-3.5 text-sky-500" />
              zulora.help@gmail.com
            </a>
            <a href="https://wa.me/916395211325" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3.5 py-2 hover:border-sky-300 hover:text-sky-600">
              <Phone className="h-3.5 w-3.5 text-emerald-500" />
              WhatsApp +91 6395211325
            </a>
            <a href="/privacy" onClick={handleNav('/privacy')} className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3.5 py-2 hover:border-sky-300 hover:text-sky-600">
              Read Privacy Policy
            </a>
            <a href="/terms" onClick={handleNav('/terms')} className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-3.5 py-2 hover:border-sky-300 hover:text-sky-600">
              Read Terms &amp; Conditions
            </a>
          </div>
        </section>

        <footer className="mt-8 flex flex-wrap items-center justify-center gap-4 border-t border-sky-200/60 pt-6 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} Zulora AI · Shiven Panwar</span>
          <a href="/" onClick={handleNav('/')} className="hover:text-sky-600">Home</a>
          <a href="/privacy" onClick={handleNav('/privacy')} className="hover:text-sky-600">Privacy Policy</a>
          <a href="/terms" onClick={handleNav('/terms')} className="hover:text-sky-600">Terms &amp; Conditions</a>
          <a href="/dashboard" onClick={handleNav('/dashboard')} className="hover:text-sky-600">AI Workspace</a>
        </footer>
      </div>
    </div>
  );
}
