import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FastForward,
  Send,
  Sparkles
} from 'lucide-react';

export interface ClarifyingOptionChoice {
  label: string;
  description?: string;
}

export interface ClarifyingQuestionItem {
  id: string;
  question: string;
  multiSelect?: boolean;
  options: ClarifyingOptionChoice[];
}

export interface ClarifyingOptionsPayload {
  title?: string;
  subtitle?: string;
  questions: ClarifyingQuestionItem[];
}

function normalizeQuestionItem(q: any, idx: number): ClarifyingQuestionItem | null {
  if (!q || typeof q !== 'object') return null;
  const questionText = String(q.question || q.prompt || q.title || '').trim();
  const rawOptions = Array.isArray(q.options) ? q.options : [];
  const options: ClarifyingOptionChoice[] = rawOptions
    .map((opt: any) => {
      if (typeof opt === 'string') return { label: opt.trim() };
      if (opt && typeof opt === 'object' && opt.label) {
        return {
          label: String(opt.label).trim(),
          ...(opt.description ? { description: String(opt.description).trim() } : {})
        };
      }
      return null;
    })
    .filter((o: ClarifyingOptionChoice | null): o is ClarifyingOptionChoice => Boolean(o && o.label));

  if (!questionText || options.length === 0) return null;
  return {
    id: String(q.id || `q_${idx + 1}`),
    question: questionText,
    multiSelect: Boolean(q.multiSelect),
    options: options.slice(0, 6)
  };
}

export function detectClarifyingOptions(rawText = ''): {
  hasOptions: boolean;
  cleanedText: string;
  payload: ClarifyingOptionsPayload | null;
} {
  const source = String(rawText || '');
  const fenceRegex = /```(?:zulora-options|clarifying-options|options-json)\s*\r?\n([\s\S]*?)```/i;
  const match = source.match(fenceRegex);
  if (!match?.[1]) {
    return { hasOptions: false, cleanedText: source, payload: null };
  }

  try {
    const parsed = JSON.parse(match[1].trim());
    const rawQuestions = Array.isArray(parsed?.questions)
      ? parsed.questions
      : Array.isArray(parsed)
        ? parsed
        : [];
    const questions = rawQuestions
      .map(normalizeQuestionItem)
      .filter((q: ClarifyingQuestionItem | null): q is ClarifyingQuestionItem => Boolean(q));

    if (!questions.length) {
      return { hasOptions: false, cleanedText: source, payload: null };
    }

    const cleanedText = source.replace(fenceRegex, '').trim();
    return {
      hasOptions: true,
      cleanedText,
      payload: {
        title: parsed?.title ? String(parsed.title) : 'Quick Project Setup',
        subtitle: parsed?.subtitle ? String(parsed.subtitle) : 'Pick your preferences so Zulora builds everything accurately on the first pass.',
        questions
      }
    };
  } catch {
    return { hasOptions: false, cleanedText: source, payload: null };
  }
}

interface ClarifyingOptionsCardProps {
  payload: ClarifyingOptionsPayload;
  onSubmit: (formattedAnswer: string) => void;
  disabled?: boolean;
}

export default function ClarifyingOptionsCard({ payload, onSubmit, disabled = false }: ClarifyingOptionsCardProps) {
  const questions = useMemo(
    () => (Array.isArray(payload?.questions) ? payload.questions : []),
    [payload]
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [customDraft, setCustomDraft] = useState('');
  const [submitted, setSubmitted] = useState(false);

  if (!questions.length) return null;

  const safeIndex = Math.min(Math.max(0, stepIndex), questions.length - 1);
  const currentQ = questions[safeIndex];
  const selectedForCurrent = answers[currentQ.id] || [];
  const totalCount = questions.length;
  const answeredCount = questions.filter(q => (answers[q.id]?.length || 0) > 0).length;

  const handleSelectOption = (label: string) => {
    if (submitted || disabled) return;
    setAnswers(prev => {
      const existing = prev[currentQ.id] || [];
      let next: string[];
      if (currentQ.multiSelect) {
        next = existing.includes(label)
          ? existing.filter(item => item !== label)
          : [...existing, label];
      } else {
        next = [label];
      }
      return { ...prev, [currentQ.id]: next };
    });

    if (!currentQ.multiSelect && safeIndex < totalCount - 1) {
      setTimeout(() => {
        setStepIndex(idx => Math.min(totalCount - 1, idx + 1));
        setCustomDraft('');
      }, 150);
    }
  };

  const handleApplyCustom = () => {
    const trimmed = customDraft.trim();
    if (!trimmed || submitted || disabled) return;
    setAnswers(prev => ({
      ...prev,
      [currentQ.id]: currentQ.multiSelect
        ? [...new Set([...(prev[currentQ.id] || []), trimmed])]
        : [trimmed]
    }));
    setCustomDraft('');
    if (!currentQ.multiSelect && safeIndex < totalCount - 1) {
      setStepIndex(idx => Math.min(totalCount - 1, idx + 1));
    }
  };

  const handleSkipQuestion = () => {
    if (submitted || disabled) return;
    setAnswers(prev => ({ ...prev, [currentQ.id]: ['Use recommended default'] }));
    setCustomDraft('');
    if (safeIndex < totalCount - 1) {
      setStepIndex(idx => Math.min(totalCount - 1, idx + 1));
    }
  };

  const submitAll = (skipAll = false) => {
    if (submitted || disabled) return;
    setSubmitted(true);
    if (skipAll) {
      onSubmit('Skip clarifying questions and build the complete, production-ready solution using smart recommended defaults across all features.');
      return;
    }

    const lines = questions.map((q, i) => {
      const chosen = answers[q.id];
      const val = chosen?.length ? chosen.join(', ') : 'Recommended default';
      return `${i + 1}. **${q.question}**: ${val}`;
    });

    onSubmit(
      `Here are my selected preferences:\n\n${lines.join('\n')}\n\nNow build the complete, polished, production-grade implementation cleanly without truncating.`
    );
  };

  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-sky-200/90 bg-white/90 shadow-[0_14px_40px_rgba(14,165,233,0.10)] backdrop-blur-xl dark:border-sky-800/60 dark:bg-slate-900/85">
      {/* Header & Step Counter */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-100 bg-sky-50/70 px-4 py-3 dark:border-sky-900/50 dark:bg-sky-950/35">
        <div className="flex items-center gap-2 min-w-0">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-xl bg-sky-500 text-white shadow-xs">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
              {payload.title || 'Customize Your Build'}
            </div>
            {payload.subtitle && (
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {payload.subtitle}
              </div>
            )}
          </div>
        </div>

        <span className="rounded-full border border-sky-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-sky-700 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-300">
          {safeIndex + 1} of {totalCount}
        </span>
      </div>

      {/* Progress Pills */}
      <div className="flex gap-1.5 px-4 pt-3">
        {questions.map((q, idx) => {
          const isCurrent = idx === safeIndex;
          const isAnswered = (answers[q.id]?.length || 0) > 0;
          return (
            <button
              key={q.id}
              type="button"
              disabled={submitted}
              onClick={() => { setStepIndex(idx); setCustomDraft(''); }}
              className={`h-1.5 flex-1 rounded-full transition-all ${
                isCurrent
                  ? 'bg-sky-500'
                  : isAnswered
                    ? 'bg-emerald-500'
                    : 'bg-slate-200 dark:bg-slate-700'
              }`}
              title={`Question ${idx + 1}: ${q.question}`}
            />
          );
        })}
      </div>

      {/* Active Question */}
      <div className="p-4 space-y-3">
        <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
          {currentQ.question}
          {currentQ.multiSelect && (
            <span className="ml-2 text-[11px] font-medium text-slate-400">(Select one or more)</span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {currentQ.options.map(opt => {
            const isSelected = selectedForCurrent.includes(opt.label);
            return (
              <button
                key={opt.label}
                type="button"
                disabled={submitted || disabled}
                onClick={() => handleSelectOption(opt.label)}
                className={`group flex items-start justify-between gap-2 rounded-xl border p-3 text-left transition-all ${
                  isSelected
                    ? 'border-sky-500 bg-sky-50/90 ring-2 ring-sky-400/25 dark:border-sky-500 dark:bg-sky-950/40'
                    : 'border-slate-200 bg-white/80 hover:border-sky-300 hover:bg-sky-50/40 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-sky-800'
                } disabled:cursor-default disabled:opacity-75`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {opt.label}
                  </div>
                  {opt.description && (
                    <div className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                      {opt.description}
                    </div>
                  )}
                </div>
                <span
                  className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                    isSelected
                      ? 'border-sky-500 bg-sky-500 text-white'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {isSelected && <Check className="h-2.5 w-2.5" />}
                </span>
              </button>
            );
          })}
        </div>

        {/* Custom Free-Text Input */}
        {!submitted && (
          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={customDraft}
              onChange={e => setCustomDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleApplyCustom();
                }
              }}
              placeholder="Or type your own custom answer..."
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 outline-none focus:border-sky-400 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            {customDraft.trim() && (
              <button
                type="button"
                onClick={handleApplyCustom}
                className="rounded-xl bg-sky-600 px-3 py-2 text-xs font-bold text-white hover:bg-sky-500"
              >
                Apply
              </button>
            )}
          </div>
        )}
      </div>

      {/* Footer Navigation & Submit */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safeIndex === 0 || submitted}
            onClick={() => { setStepIndex(idx => Math.max(0, idx - 1)); setCustomDraft(''); }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <ArrowLeft className="h-3 w-3" />
            Back
          </button>

          {safeIndex < totalCount - 1 ? (
            <button
              type="button"
              disabled={submitted}
              onClick={() => { setStepIndex(idx => Math.min(totalCount - 1, idx + 1)); setCustomDraft(''); }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              Next
              <ArrowRight className="h-3 w-3" />
            </button>
          ) : null}

          {!submitted && (
            <button
              type="button"
              onClick={handleSkipQuestion}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              Skip
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!submitted ? (
            <>
              <button
                type="button"
                disabled={disabled}
                onClick={() => submitAll(true)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <FastForward className="h-3 w-3" />
                Skip All & Build
              </button>
              <button
                type="button"
                disabled={disabled || answeredCount === 0}
                onClick={() => submitAll(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-3.5 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Send className="h-3 w-3" />
                Submit & Build ({answeredCount}/{totalCount})
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
              <Check className="h-3.5 w-3.5" />
              Preferences sent — building now
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
