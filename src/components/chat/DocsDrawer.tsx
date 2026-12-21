import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookOpen,
  Check,
  Cloud,
  Copy,
  Download,
  FileText,
  FolderPlus,
  List,
  Maximize2,
  Minimize2,
  X
} from 'lucide-react';
import { downloadArtifactBlob, generateExportArtifact, saveGeneratedArtifactRecord } from '../../lib/files/generator';
import { firestoreService } from '../../services/firestoreService';
import { driveAuth } from '../../config/firebaseDrive';
import { uploadGeneratedAssetToDrive, zuloraDriveService } from '../../services/zuloraDriveService';

interface DocHeading {
  id: string;
  level: number;
  text: string;
}

interface DocsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  content: string;
  model?: string;
  uid?: string;
}

function extractHeadings(markdownText: string): DocHeading[] {
  const headings: DocHeading[] = [];
  const lines = String(markdownText || '').split(/\r?\n/);
  let inFence = false;
  lines.forEach((line, idx) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (match) {
      const clean = match[2].replace(/[`*_~[\]]/g, '').trim();
      if (clean) {
        headings.push({
          id: `doc-sec-${idx}-${clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}`,
          level: match[1].length,
          text: clean
        });
      }
    }
  });
  return headings;
}

export default function DocsDrawer({
  isOpen,
  onClose,
  title = 'Zulora Technical Document',
  content = '',
  model = 'Zulora AI',
  uid
}: DocsDrawerProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const headings = useMemo(() => extractHeadings(content), [content]);
  const stats = useMemo(() => {
    const words = String(content || '').trim().split(/\s+/).filter(Boolean).length;
    const minutes = Math.max(1, Math.ceil(words / 220));
    return { words, minutes, sections: headings.length };
  }, [content, headings.length]);

  if (!isOpen) return null;

  const cleanTitle = String(title || 'Zulora Document').replace(/[#*`]/g, '').trim().slice(0, 72) || 'Zulora Document';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore clipboard restriction */ }
  };

  const handleExport = async (kind: 'pdf' | 'docx' | 'md') => {
    setBusyAction(kind);
    setStatusNote('');
    try {
      if (kind === 'md') {
        const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
        const objectUrl = URL.createObjectURL(blob);
        try {
          await downloadArtifactBlob({
            blob,
            objectUrl,
            filename: `${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'zulora-doc'}.md`,
            mimeType: 'text/markdown'
          });
        } finally {
          setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
        }
        setStatusNote('Downloaded Markdown (.md).');
      } else {
        const art = await generateExportArtifact(kind, cleanTitle, content);
        saveGeneratedArtifactRecord(art, cleanTitle, uid);
        await downloadArtifactBlob(art);
        setStatusNote(`Downloaded ${art.filename}.`);
      }
    } catch (err: any) {
      setStatusNote(err?.message || `Could not export ${kind.toUpperCase()}.`);
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveToProjects = async () => {
    if (!uid) {
      setStatusNote('Sign in to save documents into your Projects workspace.');
      return;
    }
    setBusyAction('project');
    setStatusNote('');
    try {
      await firestoreService.saveCodeProject(uid, {
        title: cleanTitle,
        prompt: cleanTitle,
        code: content,
        kind: 'doc',
        model,
        updatedAt: Date.now()
      });
      setStatusNote('Saved to Projects -> Docs & Specs.');
    } catch (err: any) {
      setStatusNote(err?.message || 'Could not save document to Projects.');
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveToDrive = async () => {
    setBusyAction('drive');
    setStatusNote('');
    try {
      if (!driveAuth.currentUser) await zuloraDriveService.connect();
      const art = await generateExportArtifact('pdf', cleanTitle, content);
      const file = art.blob
        ? new File([art.blob], art.filename, { type: 'application/pdf' })
        : new File([content], `${cleanTitle}.md`, { type: 'text/markdown' });
      const saved = await uploadGeneratedAssetToDrive({
        file,
        name: file.name,
        folderPath: 'Zulora Docs'
      });
      setStatusNote(`Synced "${saved.fileName || file.name}" to Zulora Drive.`);
    } catch (err: any) {
      setStatusNote(err?.message || 'Could not save to Zulora Drive.');
    } finally {
      setBusyAction('');
    }
  };

  let runningHeadingCursor = 0;

  return (
    <div
      className="fixed inset-0 z-[122] flex justify-end bg-slate-950/50 backdrop-blur-xs"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Zulora Document Reader"
        className={`flex h-full w-full flex-col overflow-hidden border-l border-white/60 bg-gradient-to-br from-[#fafdff] via-white to-[#f0f7ff] shadow-2xl transition-all dark:border-slate-800 dark:from-[#070d18] dark:via-[#0b1220] dark:to-[#0e172a] ${
          expanded ? 'max-w-6xl' : 'max-w-3xl'
        }`}
      >
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-100 px-5 py-3.5 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
                <BookOpen className="h-3 w-3" /> Document Reader
              </span>
              <span className="text-[11px] text-slate-400">
                {stats.words.toLocaleString()} words · {stats.minutes} min read · {stats.sections} sections
              </span>
            </div>
            <h2 className="mt-1 truncate text-base font-extrabold text-slate-900 dark:text-white">
              {cleanTitle}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-sky-600 disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => handleExport('docx')}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <FileText className="h-3.5 w-3.5" /> DOCX
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => handleExport('md')}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              .MD
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={handleSaveToProjects}
              className="inline-flex items-center gap-1 rounded-xl border border-sky-200 bg-sky-50/80 px-2.5 py-1.5 text-[11px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"
            >
              <FolderPlus className="h-3.5 w-3.5" /> Save Project
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={handleSaveToDrive}
              className="inline-flex items-center gap-1 rounded-xl border border-sky-200 bg-sky-50/80 px-2.5 py-1.5 text-[11px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"
            >
              <Cloud className="h-3.5 w-3.5" /> Drive
            </button>
            <button
              type="button"
              onClick={() => setExpanded(v => !v)}
              aria-label={expanded ? 'Compact Docs panel' : 'Expand Docs panel'}
              className="hidden sm:inline-flex rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Docs view"
              className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {statusNote && (
          <div className="border-b border-sky-100 bg-sky-50/90 px-5 py-2 text-xs font-semibold text-sky-700 dark:border-slate-800 dark:bg-sky-950/40 dark:text-sky-300">
            {statusNote}
          </div>
        )}

        {/* Body with optional Outline sidebar */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {headings.length >= 2 && (
            <nav
              aria-label="Document Outline"
              className="hidden w-56 shrink-0 overflow-y-auto border-r border-sky-100/80 bg-white/60 p-4 dark:border-slate-800 dark:bg-slate-900/40 md:block"
            >
              <div className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <List className="h-3 w-3" /> Contents
              </div>
              <ul className="space-y-1">
                {headings.map(h => (
                  <li key={h.id}>
                    <button
                      type="button"
                      onClick={() => document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                      className={`block w-full truncate rounded-lg px-2 py-1 text-left text-xs transition hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-slate-800 dark:hover:text-sky-300 ${
                        h.level === 1
                          ? 'font-bold text-slate-800 dark:text-slate-100'
                          : h.level === 2
                            ? 'pl-3 font-semibold text-slate-600 dark:text-slate-300'
                            : 'pl-5 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {h.text}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <div className="min-w-0 flex-1 overflow-y-auto px-5 py-6 sm:px-9 sm:py-8">
            <article className="mx-auto max-w-3xl prose prose-slate prose-sm sm:prose-base dark:prose-invert prose-headings:scroll-mt-6 prose-headings:font-extrabold prose-table:block prose-table:overflow-x-auto">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  h1: ({ children }) => {
                    const item = headings[runningHeadingCursor++];
                    return <h1 id={item?.id}>{children}</h1>;
                  },
                  h2: ({ children }) => {
                    const item = headings[runningHeadingCursor++];
                    return <h2 id={item?.id}>{children}</h2>;
                  },
                  h3: ({ children }) => {
                    const item = headings[runningHeadingCursor++];
                    return <h3 id={item?.id}>{children}</h3>;
                  },
                  table: ({ children }) => (
                    <div className="my-4 w-full overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-700/70">
                      <table className="w-full text-left text-xs sm:text-sm">{children}</table>
                    </div>
                  )
                }}
              >
                {content}
              </ReactMarkdown>
            </article>
          </div>
        </div>
      </aside>
    </div>
  );
}
