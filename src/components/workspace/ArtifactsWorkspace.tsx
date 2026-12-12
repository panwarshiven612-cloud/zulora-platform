import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  Download,
  Eye,
  FileImage,
  FileSpreadsheet,
  FileText,
  Film,
  Layers,
  LoaderCircle,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { driveAuth } from '../../config/firebaseDrive';
import { firestoreService } from '../../services/firestoreService';
import { uploadGeneratedAssetToDrive, zuloraDriveService } from '../../services/zuloraDriveService';
import { downloadArtifactBlob } from '../../lib/files/generator';

interface UnifiedArtifact {
  id: string;
  kind: string;
  title: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  url: string;
  previewSvg?: string;
  createdAt: number;
  category: 'docs' | 'decks' | 'apps' | 'media';
}

const categorizeArtifact = (kind: string, mime: string): 'docs' | 'decks' | 'apps' | 'media' => {
  const k = kind.toLowerCase();
  const m = mime.toLowerCase();
  if (m.startsWith('image/') || m.startsWith('video/') || k === 'image' || k === 'video') return 'media';
  if (k === 'xlsx' || k === 'pptx' || m.includes('spreadsheet') || m.includes('presentation')) return 'decks';
  if (k === 'svg' || k === 'html' || m.includes('html') || m.includes('svg')) return 'apps';
  return 'docs';
};

export default function ArtifactsWorkspace() {
  const { currentUser } = useAuth();
  const [artifacts, setArtifacts] = useState<UnifiedArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'docs' | 'decks' | 'apps' | 'media'>('all');
  const [queryText, setQueryText] = useState('');
  const [previewItem, setPreviewItem] = useState<UnifiedArtifact | null>(null);
  const [driveBusyId, setDriveBusyId] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    const uid = currentUser?.uid || 'guest';
    const nextList: UnifiedArtifact[] = [];

    try {
      const rawArtifacts = localStorage.getItem(`zulora_artifacts_gallery_${uid}`);
      const parsed = rawArtifacts ? JSON.parse(rawArtifacts) : [];
      if (Array.isArray(parsed)) {
        parsed.forEach((item: any) => {
          if (!item?.filename) return;
          const kind = String(item.kind || 'pdf');
          const mime = String(item.mimeType || 'application/pdf');
          nextList.push({
            id: String(item.id || `${item.filename}-${item.createdAt}`),
            kind,
            title: String(item.title || item.filename),
            filename: String(item.filename),
            mimeType: mime,
            byteSize: Number(item.byteSize) || 0,
            url: String(item.objectUrl || ''),
            previewSvg: item.previewSvg,
            createdAt: Number(item.createdAt) || Date.now(),
            category: categorizeArtifact(kind, mime),
          });
        });
      }
    } catch { /* ignore */ }

    try {
      const rawImages = localStorage.getItem(`zulora_image_gallery_${uid}`);
      const parsedImages = rawImages ? JSON.parse(rawImages) : [];
      if (Array.isArray(parsedImages)) {
        parsedImages.forEach((img: any) => {
          if (!img?.url) return;
          nextList.push({
            id: String(img.id || img.url),
            kind: 'image',
            title: String(img.prompt || 'Generated Image'),
            filename: `zulora-image-${img.id || Date.now()}.png`,
            mimeType: 'image/png',
            byteSize: 0,
            url: String(img.url),
            createdAt: Number(img.createdAt) || Date.now(),
            category: 'media',
          });
        });
      }
    } catch { /* ignore */ }

    if (currentUser?.uid) {
      try {
        const assets = await firestoreService.getUserAssets(currentUser.uid);
        (Array.isArray(assets) ? assets : []).forEach((asset: any) => {
          const url = String(asset.url || asset.fileUrl || '');
          if (!url) return;
          const kind = String(asset.type || 'file');
          const mime = kind === 'video' ? 'video/mp4' : kind === 'image' ? 'image/png' : 'application/octet-stream';
          nextList.push({
            id: String(asset.id || url),
            kind,
            title: String(asset.fileName || asset.name || asset.prompt || 'Saved Media'),
            filename: String(asset.fileName || asset.name || `${kind}-${Date.now()}`),
            mimeType: mime,
            byteSize: Number(asset.fileSize) || 0,
            url,
            createdAt: Number(asset.createdAtMs || asset.createdAt || Date.now()),
            category: categorizeArtifact(kind, mime),
          });
        });
      } catch { /* ignore */ }
    }

    const deduped = new Map<string, UnifiedArtifact>();
    nextList.forEach(item => {
      const key = item.url || item.id;
      if (!deduped.has(key)) deduped.set(key, item);
    });
    setArtifacts([...deduped.values()].sort((a, b) => b.createdAt - a.createdAt));
    setLoading(false);
  }, [currentUser?.uid]);

  useEffect(() => {
    refresh();
    window.addEventListener('zulora-artifacts-updated', refresh);
    return () => window.removeEventListener('zulora-artifacts-updated', refresh);
  }, [refresh]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return artifacts.filter(item => {
      if (filter !== 'all' && item.category !== filter) return false;
      if (!q) return true;
      return `${item.title} ${item.filename} ${item.kind}`.toLowerCase().includes(q);
    });
  }, [artifacts, filter, queryText]);

  const handleSaveToDrive = async (item: UnifiedArtifact) => {
    if (!item.url) {
      setNotice('Re-generate this file inside Chat first to refresh its local download buffer.');
      return;
    }
    setDriveBusyId(item.id);
    setNotice('');
    try {
      if (!driveAuth.currentUser) await zuloraDriveService.connect();
      const res = await fetch(item.url);
      const blob = await res.blob();
      const file = new File([blob], item.filename, { type: item.mimeType || 'application/octet-stream' });
      const saved = await uploadGeneratedAssetToDrive({
        file,
        name: item.filename,
        folderPath: 'Zulora Artifacts',
      });
      setNotice(`Saved "${saved.fileName || item.filename}" to Zulora Drive.`);
      window.dispatchEvent(new CustomEvent('zulora-toast', {
        detail: {
          title: 'Saved to Zulora Drive',
          message: item.filename,
          category: 'connector',
        },
      }));
    } catch (err: any) {
      setNotice(err?.message || 'Could not save to Zulora Drive.');
    } finally {
      setDriveBusyId('');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-sky-100/90 bg-white/85 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
              <Layers className="h-3.5 w-3.5" /> Zulora Artifacts Vault
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Generated PDFs, Decks, Spreadsheets, Charts &amp; Media
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Preview, download on mobile or desktop, and sync any artifact straight to drive.zulora.in.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="https://drive.zulora.in"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2 text-xs font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"
            >
              <Cloud className="h-3.5 w-3.5" /> Open drive.zulora.in
            </a>
            <button
              type="button"
              onClick={refresh}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: `All (${artifacts.length})` },
              { id: 'docs', label: 'PDF & Docs' },
              { id: 'decks', label: 'Sheets & Decks' },
              { id: 'apps', label: 'SVG & Charts' },
              { id: 'media', label: 'Images & Videos' },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id as any)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  filter === tab.id
                    ? 'bg-sky-500 text-white shadow-sm'
                    : 'border border-slate-200 bg-white/80 text-slate-600 hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={queryText}
              onChange={e => setQueryText(e.target.value)}
              placeholder="Filter artifacts..."
              className="w-full rounded-xl border border-slate-200 bg-white/90 py-2 pl-9 pr-3 text-xs text-slate-800 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs font-medium text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
            {notice}
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="rounded-3xl border border-slate-200/80 bg-white/80 p-10 text-center dark:border-slate-800 dark:bg-slate-900/60">
            <Sparkles className="mx-auto h-8 w-8 text-sky-500" />
            <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-white">No artifacts created yet</h2>
            <p className="mt-1 text-xs text-slate-500">
              Ask Zulora AI to generate a PDF study guide, spreadsheet, presentation, or Flux image and it will appear here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map(item => {
              const Icon = item.kind === 'video' ? Film : item.kind === 'image' ? FileImage : item.category === 'decks' ? FileSpreadsheet : FileText;
              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between rounded-2xl border border-sky-100/90 bg-white/85 p-4 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      {item.mimeType.startsWith('image/') && item.url ? (
                        <img src={item.url} alt={item.title} className="h-12 w-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700" />
                      ) : (
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
                          <Icon className="h-5 w-5" />
                        </span>
                      )}
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {item.kind}
                      </span>
                    </div>
                    <h3 className="mt-3 line-clamp-1 text-sm font-bold text-slate-900 dark:text-white">{item.title}</h3>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{item.filename}</p>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {item.url && (
                      <button
                        type="button"
                        onClick={() => setPreviewItem(item)}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Eye className="h-3.5 w-3.5" /> Preview
                      </button>
                    )}
                    {item.url && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (item.url.startsWith('blob:')) {
                            const blob = await fetch(item.url).then(r => r.blob()).catch(() => undefined);
                            await downloadArtifactBlob({
                              blob,
                              objectUrl: item.url,
                              filename: item.filename,
                              mimeType: item.mimeType,
                            });
                          } else {
                            window.open(item.url, '_blank', 'noopener,noreferrer');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-sky-600"
                      >
                        <Download className="h-3.5 w-3.5" /> Download
                      </button>
                    )}
                    {item.url && (
                      <button
                        type="button"
                        disabled={driveBusyId === item.id}
                        onClick={() => handleSaveToDrive(item)}
                        className="ml-auto inline-flex items-center gap-1 rounded-xl border border-sky-200 bg-sky-50/70 px-2.5 py-1.5 text-[11px] font-bold text-sky-700 hover:bg-sky-100 disabled:opacity-60 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"
                      >
                        {driveBusyId === item.id ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
                        Drive
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {previewItem && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
          onMouseDown={e => { if (e.target === e.currentTarget) setPreviewItem(null); }}
        >
          <div className="flex h-[84dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-700 bg-white shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{previewItem.filename}</span>
              <button type="button" onClick={() => setPreviewItem(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
              {previewItem.mimeType.startsWith('image/') ? (
                <img src={previewItem.url} alt={previewItem.title} className="mx-auto max-h-full rounded-xl object-contain" />
              ) : previewItem.mimeType.startsWith('video/') ? (
                <video src={previewItem.url} controls className="mx-auto max-h-full w-full rounded-xl" />
              ) : (
                <iframe src={previewItem.url} title={previewItem.filename} className="h-full w-full rounded-xl border border-slate-200 bg-white" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
