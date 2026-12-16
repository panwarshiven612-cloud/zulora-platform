import React from 'react';
import { ArrowLeft, KeyRound, Mail, Phone, Scale, ShieldCheck } from 'lucide-react';

interface TermsPageProps {
  onNavigate?: (path: string, replace?: boolean) => void;
}

const SECTIONS = [
  {
    id: 'agreement',
    title: '1. Agreement & Account Eligibility',
    paragraphs: [
      'By accessing or using Zulora AI (zulora.in), including the web workspace, mobile experiences, AI studios, or the Zulora Developer API Gateway, you agree to be bound by these Terms & Conditions and our Privacy Policy.',
      'Zulora AI is founded and operated by Shiven Panwar. You must safeguard your sign-in credentials and API keys, provide accurate account details, and remain responsible for all activity occurring under your account.'
    ]
  },
  {
    id: 'acceptable-use',
    title: '2. Acceptable Use Policy',
    paragraphs: [
      'You may use Zulora AI only for lawful creative, engineering, educational, and commercial workflows. You agree not to misuse the platform or connected APIs.'
    ],
    bullets: [
      'Do not generate or distribute malware, exploit kits, phishing material, fraud, harassment, hate speech, non-consensual imagery, or unlawful content.',
      'Do not attempt to probe, bypass authentication or quota controls, scrape services, automate bulk abuse, or interfere with cluster availability.',
      'Do not upload copyrighted media, private documents, or personal data belonging to others without proper authorization.',
      'Users accessing Zulora AI through the Android / Google Play application or zulora.in web studio must comply with all local laws and platform safety standards.'
    ]
  },
  {
    id: 'api-gateway',
    title: '3. Zulora Developer API Gateway, Keys & Quotas',
    paragraphs: [
      'External integrations accessing endpoints such as /api/v1/models and /api/v1/chat/completions using zl_live_* bearer tokens or x-api-key headers are governed by strict rate limits and tier rules:'
    ],
    bullets: [
      'Key Security & Single-Active-Key Rule: Generated zl_live_* secrets are hashed server-side using SHA-256 and shown once at creation. Free accounts may store up to 3 keys (Pro up to 5), with strictly ONE active key allowed per account at any time. Creating or activating a key automatically deactivates previously active keys.',
      'Free Tier API Quotas: Free API keys support zulora-3.5-flash-lite (10 req/min, 100 responses/day, 200,000 combined tokens/day), zulora-3.6-lite (10 req/min, 50 responses/day, 200,000 combined tokens/day), and zulora-turbo-lpu.',
      'Pro Tier API Quotas: Active Zulora Pro subscriptions unlock zulora-3.8-flash and zulora-4-hydrogen with integrated live web search (up to 50 searches/day per model).',
      'No Reselling or Quota Evasion: Creating multiple accounts or rotating suspended keys to evade free-tier quotas is prohibited and may result in immediate key suspension.'
    ]
  },
  {
    id: 'plans',
    title: '4. Free vs. Pro Subscriptions, Usage Limits & Changes',
    paragraphs: [
      'Zulora AI offers Free tier access alongside paid Pro / Ultra subscriptions and optional Ad-to-Pro rewards. Pro upgrade requests submitted via UPI/UTR or Google Play billing are verified before Pro status activation (30-day cycles). Model access, daily allowances (such as Zulora 4 Hydrogen daily caps or 40s Free / 60s Pro video upload limits), and pricing may evolve over time.',
      'For billing verification, refunds for verified technical billing errors, or subscription inquiries on Web or Google Play Android, email zulora.help@gmail.com within 7 days of purchase. Material updates to pricing, quotas, or these Terms will be reflected in-app or on zulora.in.'
    ]
  },
  {
    id: 'content-ip',
    title: '5. User Content, Outputs & Intellectual Property',
    paragraphs: [
      'You retain ownership of original prompts, code, documents, images, and videos you submit. You grant Zulora AI a limited technical license to transmit, transform, and store that content solely to fulfill requested AI features, abuse prevention, and user-enabled workspace sync.',
      'Zulora AI retains all rights to its platform software, brand marks, Pearl & Azure interface, documentation, and infrastructure. AI-generated text, code, 3D scenes, or media may require independent human verification before commercial deployment.'
    ]
  },
  {
    id: 'third-party',
    title: '6. AI Model Disclaimers & Third-Party Infrastructure',
    paragraphs: [
      'AI responses can occasionally be inaccurate, incomplete, or unsuitable for specialized domains. Zulora AI does not provide licensed legal, medical, tax, or financial advice.',
      'Cloud authentication, storage, search grounding, and inference routing rely on underlying third-party cloud providers and AI inference clusters whose uptime and policies may apply alongside these Terms.'
    ]
  },
  {
    id: 'liability',
    title: '7. Suspension, Termination & Limitation of Liability',
    paragraphs: [
      'We may suspend or revoke API keys or user accounts involved in suspected abuse, unpaid balances, security threats, or Terms violations. You may stop using Zulora AI or delete stored API keys and account data at any time.',
      'To the maximum extent permitted by applicable law, Zulora AI is provided "as is" and "as available" without implied warranties of merchantability, fitness for a particular purpose, or uninterrupted uptime. Zulora AI and its operator shall not be liable for indirect, incidental, consequential, or lost-profit damages arising out of platform or API use.'
    ]
  }
];

export default function TermsPage({ onNavigate }: TermsPageProps) {
  const handleBack = (e: React.MouseEvent) => {
    if (onNavigate) {
      e.preventDefault();
      onNavigate('/', false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#f9fcff] via-[#edf6ff] to-[#f8faff] text-slate-900">
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <a
            href="/"
            onClick={handleBack}
            className="inline-flex items-center gap-2 rounded-xl border border-sky-200/80 bg-white/85 px-3.5 py-2 text-xs font-bold text-slate-700 shadow-xs backdrop-blur-md transition hover:border-sky-300 hover:text-sky-600"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Zulora AI
          </a>

          <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
            <a href="/privacy" onClick={e => { if (onNavigate) { e.preventDefault(); onNavigate('/privacy', false); } }} className="hover:text-sky-600 transition-colors">Privacy Policy</a>
            <span className="text-slate-300">·</span>
            <a href="/about" onClick={e => { if (onNavigate) { e.preventDefault(); onNavigate('/about', false); } }} className="hover:text-sky-600 transition-colors">About</a>
            <span className="text-slate-300">·</span>
            <a href="/dashboard" onClick={e => { if (onNavigate) { e.preventDefault(); onNavigate('/dashboard', false); } }} className="hover:text-sky-600 transition-colors">Workspace</a>
          </div>
        </div>

        <header className="rounded-3xl border border-white/90 bg-white/85 p-7 shadow-[0_22px_65px_rgba(43,87,145,0.10)] backdrop-blur-xl sm:p-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-sky-700">
            <Scale className="h-3.5 w-3.5" />
            Legal & Developer API Terms
          </div>
          <h1 className="mt-4 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
            Zulora AI Terms & Conditions
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
            These Terms govern your use of Zulora AI (<a href="https://zulora.in" className="font-semibold text-sky-600 underline underline-offset-2">zulora.in</a>), AI Chat &amp; Media Studios, Pro subscriptions, and the Zulora Developer API Gateway.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-slate-500">
            <span><strong>Effective Date:</strong> December 7, 2026</span>
            <span className="inline-flex items-center gap-1"><KeyRound className="h-3.5 w-3.5 text-sky-500" /> Includes Developer API Gateway Terms</span>
            <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Privacy &amp; Security Compliant</span>
          </div>
        </header>

        <main className="mt-6 space-y-4">
          {SECTIONS.map(sec => (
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
            <h2 className="text-lg font-extrabold text-slate-900">8. Contact Information</h2>
            <p className="mt-2 text-sm text-slate-600">
              For legal notices, API gateway questions, billing help, or account deletion requests, contact Zulora AI support directly:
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
          <a href="/" onClick={handleBack} className="hover:text-sky-600">Home</a>
          <a href="/privacy" onClick={e => { if (onNavigate) { e.preventDefault(); onNavigate('/privacy', false); } }} className="hover:text-sky-600">Privacy Policy</a>
          <a href="/about" onClick={e => { if (onNavigate) { e.preventDefault(); onNavigate('/about', false); } }} className="hover:text-sky-600">About</a>
          <a href="/dashboard" onClick={e => { if (onNavigate) { e.preventDefault(); onNavigate('/dashboard', false); } }} className="hover:text-sky-600">AI Workspace</a>
        </footer>
      </div>
    </div>
  );
}
