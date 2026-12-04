import React from 'react';
import { Download, FileSpreadsheet, FileText, Presentation, BarChart3, FileCheck2 } from 'lucide-react';
import type { GeneratedExportArtifact } from '../../lib/files/generator';

export interface FileDownloadCardProps {
  artifact: GeneratedExportArtifact;
}

const ICONS = {
  docx: FileText,
  xlsx: FileSpreadsheet,
  pptx: Presentation,
  pdf: FileCheck2,
  chart: BarChart3
};

export default function FileDownloadCard({ artifact }: FileDownloadCardProps) {
  if (!artifact?.objectUrl) return null;
  const Icon = ICONS[artifact.kind] || FileText;
  const kb = Math.max(1, Math.round((artifact.byteSize || 0) / 1024));

  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-sky-200/80 bg-white/90 shadow-sm dark:border-sky-800/50 dark:bg-slate-900/80">
      {artifact.previewSvg && (
        <div className="border-b border-slate-200/70 bg-white p-3 dark:border-slate-800 overflow-x-auto">
          <div className="mx-auto max-w-2xl" dangerouslySetInnerHTML={{ __html: artifact.previewSvg }} />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
            <Icon className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-slate-900 dark:text-white">{artifact.filename}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase">{artifact.kind} · {kb} KB</p>
          </div>
        </div>
        <a
          href={artifact.objectUrl}
          download={artifact.filename}
          className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition"
        >
          <Download className="h-3.5 w-3.5" /> Download {artifact.kind.toUpperCase()}
        </a>
      </div>
    </div>
  );
}
