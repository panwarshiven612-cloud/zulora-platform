import React, { useState } from 'react';
import {
  Cloud,
  CloudLightning,
  CloudRain,
  Droplets,
  ExternalLink,
  GitCompare,
  Sparkles,
  Sun,
  Thermometer,
  Wind,
  Snowflake,
  CheckCircle2,
  MapPin,
  Info,
  Lightbulb,
  AlertTriangle
} from 'lucide-react';

export interface WeatherForecastRow {
  time: string;
  condition: string;
  temp: string;
  precip?: string;
  wind?: string;
}

export interface WeatherPayload {
  location: string;
  updatedAt?: string;
  temperature: string;
  condition: string;
  feelsLike?: string;
  high?: string;
  low?: string;
  humidity?: string;
  wind?: string;
  precipitation?: string;
  summary?: string;
  forecast?: WeatherForecastRow[];
}

export interface ProductCardItem {
  name: string;
  subtitle?: string;
  price?: string;
  badge?: string;
  rating?: string;
  imageUrl?: string;
  url?: string;
  highlights?: string[];
}

export interface ProductCardsPayload {
  title?: string;
  items: ProductCardItem[];
}

export interface CalloutPayload {
  tone?: 'info' | 'tip' | 'warning' | 'summary';
  title?: string;
  content: string;
}

function pickWeatherIcon(condition = '') {
  const c = String(condition || '').toLowerCase();
  if (/(thunder|storm|lightning)/i.test(c)) return CloudLightning;
  if (/(rain|drizzle|shower)/i.test(c)) return CloudRain;
  if (/(snow|sleet|hail|frost)/i.test(c)) return Snowflake;
  if (/(sun|clear|bright)/i.test(c)) return Sun;
  return Cloud;
}

export function WeatherSummaryCard({ data }: { data: WeatherPayload }) {
  const WeatherIcon = pickWeatherIcon(data.condition);
  const forecast = Array.isArray(data.forecast) ? data.forecast.slice(0, 8) : [];

  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-sky-200/80 bg-gradient-to-br from-white/95 via-sky-50/70 to-indigo-50/50 p-4 shadow-sm backdrop-blur-xl dark:border-sky-800/60 dark:from-slate-900/90 dark:via-sky-950/35 dark:to-slate-900/80">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-sky-600 dark:text-sky-400">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{data.location}</span>
            {data.updatedAt && (
              <span className="font-normal normal-case text-slate-400 dark:text-slate-500">
                · {data.updatedAt}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex items-baseline gap-3">
            <span className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {data.temperature}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-100/90 px-2.5 py-0.5 text-xs font-semibold text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
              {data.condition}
            </span>
          </div>
          {data.summary && (
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {data.summary}
            </p>
          )}
        </div>

        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-md">
          <WeatherIcon className="h-6 w-6" />
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(data.high || data.low) && (
          <div className="rounded-xl border border-slate-200/70 bg-white/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-slate-400">
              <Thermometer className="h-3 w-3 text-amber-500" />
              High / Low
            </div>
            <div className="mt-0.5 text-xs font-bold text-slate-800 dark:text-slate-200">
              {data.high || '—'} / {data.low || '—'}
            </div>
          </div>
        )}
        {data.feelsLike && (
          <div className="rounded-xl border border-slate-200/70 bg-white/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-slate-400">
              <Sun className="h-3 w-3 text-sky-500" />
              Feels Like
            </div>
            <div className="mt-0.5 text-xs font-bold text-slate-800 dark:text-slate-200">
              {data.feelsLike}
            </div>
          </div>
        )}
        {(data.precipitation || data.humidity) && (
          <div className="rounded-xl border border-slate-200/70 bg-white/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-slate-400">
              <Droplets className="h-3 w-3 text-sky-500" />
              {data.precipitation ? 'Precip' : 'Humidity'}
            </div>
            <div className="mt-0.5 text-xs font-bold text-slate-800 dark:text-slate-200">
              {data.precipitation || data.humidity}
            </div>
          </div>
        )}
        {data.wind && (
          <div className="rounded-xl border border-slate-200/70 bg-white/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-slate-400">
              <Wind className="h-3 w-3 text-cyan-500" />
              Wind
            </div>
            <div className="mt-0.5 text-xs font-bold text-slate-800 dark:text-slate-200">
              {data.wind}
            </div>
          </div>
        )}
      </div>

      {forecast.length > 0 && (
        <div className="mt-3.5 overflow-x-auto rounded-xl border border-slate-200/70 bg-white/80 dark:border-slate-800 dark:bg-slate-950/50">
          <table className="w-full min-w-[380px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200/70 bg-sky-50/70 text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-sky-950/40 dark:text-slate-400">
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Condition</th>
                <th className="px-3 py-2">Temp</th>
                <th className="px-3 py-2">Precip / Wind</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
              {forecast.map((row, idx) => (
                <tr key={`${row.time}-${idx}`} className="text-slate-700 dark:text-slate-300">
                  <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">{row.time}</td>
                  <td className="px-3 py-2">{row.condition}</td>
                  <td className="px-3 py-2 font-bold text-sky-600 dark:text-sky-400">{row.temp}</td>
                  <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                    {[row.precip, row.wind].filter(Boolean).join(' · ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ProductShowcaseGrid({
  data,
  inlineImages = [],
  onQuickPrompt
}: {
  data: ProductCardsPayload;
  inlineImages?: Array<{ url?: string; thumbnailUrl?: string; title?: string; sourceUrl?: string }>;
  onQuickPrompt?: (text: string) => void;
}) {
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});
  const items = Array.isArray(data.items) ? data.items.slice(0, 8) : [];

  if (!items.length) return null;

  const toggleSelect = (name: string) => {
    setSelectedNames(prev =>
      prev.includes(name)
        ? prev.filter(item => item !== name)
        : prev.length >= 3
          ? [...prev.slice(1), name]
          : [...prev, name]
    );
  };

  const resolveThumb = (item: ProductCardItem, idx: number) => {
    const direct = item.imageUrl && /^https?:\/\//i.test(item.imageUrl) && !brokenUrls[item.imageUrl]
      ? item.imageUrl
      : '';
    if (direct) return direct;
    const words = String(item.name || '').toLowerCase().split(/\W+/).filter(w => w.length > 2);
    const matched = inlineImages.find(img =>
      img?.url &&
      !brokenUrls[img.thumbnailUrl || img.url] &&
      words.some(w => `${img.title || ''}`.toLowerCase().includes(w))
    );
    if (matched) return matched.thumbnailUrl || matched.url || '';
    const indexed = inlineImages[idx];
    if (indexed && !brokenUrls[indexed.thumbnailUrl || indexed.url || '']) {
      return indexed.thumbnailUrl || indexed.url || '';
    }
    return '';
  };

  return (
    <div className="my-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wide text-sky-600 dark:text-sky-400">
          {data.title || 'Top Picks & Quick Actions'}
        </div>
        {selectedNames.length >= 2 && onQuickPrompt && (
          <button
            type="button"
            onClick={() =>
              onQuickPrompt(
                `Create a detailed side-by-side comparison table and final recommendation between: ${selectedNames.join(' vs ')}`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-3 py-1 text-[11px] font-bold text-white shadow-sm hover:opacity-95 transition"
          >
            <GitCompare className="h-3.5 w-3.5" />
            Compare {selectedNames.length} Selected
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((item, idx) => {
          const thumb = resolveThumb(item, idx);
          const isSelected = selectedNames.includes(item.name);
          const highlights = Array.isArray(item.highlights) ? item.highlights.slice(0, 4) : [];
          return (
            <div
              key={`${item.name}-${idx}`}
              className={`flex flex-col justify-between rounded-2xl border p-3.5 shadow-xs transition ${
                isSelected
                  ? 'border-sky-400 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-950/30'
                  : 'border-slate-200/80 bg-white/85 dark:border-slate-800 dark:bg-slate-900/75'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-slate-200/80 bg-gradient-to-br from-sky-50 to-slate-100 dark:border-slate-700 dark:from-slate-800 dark:to-slate-900 flex items-center justify-center">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={item.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenUrls(prev => ({ ...prev, [thumb]: true }))}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Sparkles className="h-5 w-5 text-sky-500" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.badge && (
                      <span className="rounded-md bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
                        {item.badge}
                      </span>
                    )}
                    {item.rating && (
                      <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                        ★ {item.rating}
                      </span>
                    )}
                  </div>
                  <h4 className="mt-1 truncate text-sm font-bold text-slate-900 dark:text-white">
                    {item.name}
                  </h4>
                  {item.subtitle && (
                    <p className="line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                      {item.subtitle}
                    </p>
                  )}
                  {item.price && (
                    <div className="mt-1 text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
                      {item.price}
                    </div>
                  )}
                </div>
              </div>

              {highlights.length > 0 && (
                <ul className="mt-2.5 space-y-1 border-t border-slate-200/60 pt-2 text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                  {highlights.map((h, hIdx) => (
                    <li key={hIdx} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-sky-500" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800">
                {onQuickPrompt && (
                  <button
                    type="button"
                    onClick={() => onQuickPrompt(`Give me a deeper breakdown, pros/cons, and buyer verdict for ${item.name}`)}
                    className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 transition"
                  >
                    Inspect Details
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => toggleSelect(item.name)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    isSelected
                      ? 'border-sky-500 bg-sky-500 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {isSelected ? 'Selected' : '+ Compare'}
                </button>
                {item.url && /^https?:\/\//i.test(item.url) && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                  >
                    Visit
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function StructuredCalloutCard({ data }: { data: CalloutPayload }) {
  const tone = data.tone || 'info';
  const styles =
    tone === 'tip'
      ? 'border-emerald-200/80 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-100'
      : tone === 'warning'
        ? 'border-amber-200/80 bg-amber-50/70 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100'
        : 'border-sky-200/80 bg-sky-50/70 text-slate-800 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-slate-100';

  const Icon = tone === 'tip' ? Lightbulb : tone === 'warning' ? AlertTriangle : Info;

  return (
    <div className={`my-3 rounded-2xl border p-3.5 ${styles}`}>
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
        <div className="min-w-0">
          {data.title && <div className="text-xs font-bold uppercase tracking-wide">{data.title}</div>}
          <p className="mt-0.5 text-xs leading-relaxed opacity-90">{data.content}</p>
        </div>
      </div>
    </div>
  );
}

export interface BentoCardItem {
  title: string;
  metric?: string;
  badge?: string;
  description: string;
  url?: string;
  imageUrl?: string;
}

export interface BentoPayload {
  title?: string;
  items: BentoCardItem[];
}

export function BentoGridCards({ data }: { data: BentoPayload }) {
  const items = Array.isArray(data.items) ? data.items.slice(0, 6) : [];
  if (!items.length) return null;

  return (
    <div className="my-3.5 space-y-2.5">
      {data.title && (
        <div className="text-xs font-bold uppercase tracking-wide text-sky-600 dark:text-sky-400">
          {data.title}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((item, idx) => (
          <div
            key={`${item.title}-${idx}`}
            className="flex flex-col justify-between rounded-2xl border border-sky-200/70 bg-gradient-to-br from-white/95 via-sky-50/40 to-white/90 p-3.5 shadow-xs backdrop-blur-lg dark:border-sky-900/50 dark:from-slate-900/90 dark:via-sky-950/25 dark:to-slate-900/80"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">{item.title}</h4>
                {item.badge && (
                  <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
                    {item.badge}
                  </span>
                )}
              </div>
              {item.metric && (
                <div className="mt-1 text-xl font-black tracking-tight text-sky-600 dark:text-sky-400">
                  {item.metric}
                </div>
              )}
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {item.description}
              </p>
            </div>
            {item.url && /^https?:\/\//i.test(item.url) && (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-bold text-sky-600 hover:underline dark:text-sky-400"
              >
                Open Link
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
