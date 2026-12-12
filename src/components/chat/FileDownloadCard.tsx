import React, { useState } from 'react';
import { Download, FileSpreadsheet, FileText, Presentation, BarChart3, FileCheck2, Eye, X, Cloud, Check, Loader2 } from 'lucide-react';
import { downloadArtifactBlob, type GeneratedExportArtifact } from '../../lib/files/generator';
import { uploadGeneratedAssetToDrive } from '../../services/zuloraDriveService';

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
  const [previewOpen, setPreviewOpen] = useState(false);
  const [savingDrive, setSavingDrive] = useState(false);
  const [driveSaved, setDriveSaved] = useState(false);
  const [driveErr, setDriveErr] = useState('');

  if (!artifact?.objectUrl && !artifact?.blob) return null;
  const Icon = ICONS[artifact.kind] || FileText;
  const kb = Math.max(1, Math.round((artifact.byteSize || 0) / 1024));

  const handleSaveToDrive = async () => {
    if (savingDrive || driveSaved) return;
    setSavingDrive(true);
    setDriveErr('');
    try {
      await uploadGeneratedAssetToDrive({
        blob: artifact.blob,
        url: artifact.objectUrl,
        type: artifact.kind,
        fileName: artifact.filename
      });
      setDriveSaved(true);
      window.dispatchEvent(new CustomEvent('zulora-toast', {
        detail: { title: 'Saved to Zulora Drive', message: `${artifact.filename} uploaded to drive.zulora.in`, category: 'pdf' }
      }));
    } catch (err: any) {
      setDriveErr(err?.message || 'Connect Zulora Drive in Connectors to save.');
    } finally {
      setSavingDrive(false);
    }
  };

  return (
    <>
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
          <div className="flex flex-wrap items-center gap-2">
            {artifact.kind === 'pdf' && artifact.objectUrl && (
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Eye className="h-3.5 w-3.5" />
                Preview
              </button>
            )}
            <button
              type="button"
              onClick={handleSaveToDrive}
              disabled={savingDrive}
              className={`inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                driveSaved
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-sky-200 bg-sky-50/70 text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300'
              }`}
            >
              {savingDrive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : driveSaved ? <Check className="h-3.5 w-3.5" /> : <Cloud className="h-3.5 w-3.5" />}
              {driveSaved ? 'Saved to Drive' : 'Save to Drive'}
            </button>
            <button
              type="button"
              onClick={() => downloadArtifactBlob(artifact)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition"
            >
              <Download className="h-3.5 w-3.5" /> Download {artifact.kind.toUpperCase()}
            </button>
          </div>
        </div>
        {driveErr && (
          <div className="border-t border-amber-200/70 bg-amber-50/80 px-4 py-1.5 text-[11px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
            {driveErr}
          </div>
        )}
      </div>

      {previewOpen && artifact.objectUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewOpen(false)}
          className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/75 p-3 sm:p-6 backdrop-blur-md"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{artifact.filename}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadArtifactBlob(artifact)}
                  className="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
                >
                  <Download className="h-3.5 w-3.5" /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <iframe src={artifact.objectUrl} title={artifact.filename} className="w-full flex-1 bg-slate-100" />
          </div>
        </div>
      )}
    </>
  );
}
