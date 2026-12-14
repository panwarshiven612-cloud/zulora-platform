import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Paperclip,
  Plug,
  RefreshCw,
  Search,
  Trash2,
  Unplug,
  Upload,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { driveAuth } from '../../config/firebaseDrive';
import { zuloraDriveService } from '../../services/zuloraDriveService';

const formatBytes = (bytes: number) => {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[index]}`;
};

export default function ZuloraDriveModal({
  open,
  onClose,
  onAttachDriveFile,
}: {
  open: boolean;
  onClose: () => void;
  onAttachDriveFile?: (file: File, driveRecord: any) => void;
}) {
  const [driveUser, setDriveUser] = useState(driveAuth.currentUser);
  const [files, setFiles] = useState<any[]>([]);
  const [usage, setUsage] = useState<{ usedBytes: number; filesCount: number }>({ usedBytes: 0, filesCount: 0 });
  const [queryText, setQueryText] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    if (!driveAuth.currentUser) {
      setFiles([]);
      setUsage({ usedBytes: 0, filesCount: 0 });
      return;
    }
    setBusy('loading');
    try {
      const [allFiles, stats] = await Promise.all([
        zuloraDriveService.listAllDriveFiles(),
        zuloraDriveService.getStorageUsage(),
      ]);
      setFiles(Array.isArray(allFiles) ? allFiles : []);
      setUsage({ usedBytes: stats?.usedBytes || 0, filesCount: stats?.filesCount || 0 });
    } catch (err: any) {
      setNotice(err?.message || 'Could not load Zulora Drive files.');
    } finally {
      setBusy('');
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const unsub = onAuthStateChanged(driveAuth, user => {
      setDriveUser(user);
      refresh();
    });
    refresh();
    return () => unsub();
  }, [open, refresh]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return files;
    return files.filter(f =>
      `${f.name || f.fileName || ''} ${f.folderPath || ''} ${f.type || f.fileType || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [files, queryText]);

  if (!open) return null;

  const handleConnectToggle = async () => {
    setBusy('auth');
    setNotice('');
    try {
      if (driveUser) {
        await zuloraDriveService.disconnect();
      } else {
        await zuloraDriveService.connect();
      }
      await refresh();
    } catch (err: any) {
      setNotice(err?.message || 'Drive connection failed.');
    } finally {
      setBusy('');
    }
  };

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files || []);
    event.target.value = '';
    if (!picked.length) return;
    setBusy('upload');
    setNotice('');
    try {
      for (const file of picked) {
        await zuloraDriveService.uploadFileToDrive(file, 'Zulora Workspace');
      }
      await refresh();
      setNotice(`Uploaded ${picked.length} file${picked.length === 1 ? '' : 's'} to Zulora Drive.`);
    } catch (err: any) {
      setNotice(err?.message || 'Upload to Zulora Drive failed.');
    } finally {
      setBusy('');
    }
  };

  const handleAttach = async (record: any) => {
    if (!record?.downloadURL && !record?.fileUrl) {
      setNotice('This Drive file has no download link available.');
      return;
    }
    const url = record.downloadURL || record.fileUrl;
    const name = record.name || record.fileName || 'drive-file';
    const mime = record.type || record.fileType || 'application/octet-stream';
    setBusy(`attach:${record.id}`);
    setNotice('');
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const file = new File([blob], name, { type: blob.type || mime });
      onAttachDriveFile?.(file, record);
      onClose();
    } catch (err: any) {
      setNotice(err?.message || 'Could not import file into chat. Try opening it directly.');
    } finally {
      setBusy('');
    }
  };

  const handleDelete = async (record: any) => {
    const name = record.name || record.fileName || 'this file';
    if (!window.confirm(`Delete "${name}" from Zulora Drive?`)) return;
    setBusy(`delete:${record.id}`);
    try {
      await zuloraDriveService.deleteDriveFile(record.id);
      await refresh();
    } catch (err: any) {
      setNotice(err?.message || 'Could not delete Drive file.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Unified Zulora Drive"
        className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[1.75rem] border border-white/75 bg-gradient-to-br from-[#f8fdff] via-white to-[#edf7ff] shadow-2xl dark:border-slate-700 dark:from-[#0a1526] dark:via-[#0b1220] dark:to-[#101b2f] sm:max-w-3xl sm:rounded-[1.75rem]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-sky-100/80 px-5 py-4 dark:border-slate-800">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
              <Cloud className="h-3 w-3" /> Unified Zulora Ecosystem
            </div>
            <div className="mt-1 flex items-center gap-3">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white sm:text-xl">Zulora Drive</h2>
              <a
                href="https://drive.zulora.in"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-bold text-sky-600 hover:underline dark:text-sky-400"
              >
                drive.zulora.in <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Import files, images, videos &amp; PDFs directly into Zulora AI, or save generated creations straight back to Drive.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Zulora Drive"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white/80 text-slate-500 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-100 bg-white/90 p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900/75">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  driveUser
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}>
                  {driveUser ? <><Check className="h-3 w-3" /> Connected</> : 'Not Connected'}
                </span>
                {driveUser?.email && <span className="truncate text-xs font-medium text-slate-600 dark:text-slate-300">{driveUser.email}</span>}
              </div>
              {driveUser && (
                <p className="mt-1 text-[11px] text-slate-500">
                  {usage.filesCount} files indexed · {formatBytes(usage.usedBytes)} used
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {driveUser && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3 py-2 text-xs font-bold text-white shadow-xs hover:bg-sky-600 disabled:opacity-50"
                  >
                    {busy === 'upload' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    Upload File
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={refresh}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busy === 'loading' ? 'animate-spin' : ''}`} />
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={handleConnectToggle}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-50 ${
                  driveUser
                    ? 'border border-slate-200 bg-white text-slate-600 hover:border-rose-200 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    : 'bg-gradient-to-r from-sky-600 to-blue-600 text-white shadow-md'
                }`}
              >
                {busy === 'auth' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : driveUser ? <Unplug className="h-3.5 w-3.5" /> : <Plug className="h-3.5 w-3.5" />}
                {driveUser ? 'Disconnect' : 'Connect Zulora Drive'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleUpload}
                accept="image/*,video/*,audio/*,.pdf,.txt,.md,.csv,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
              />
            </div>
          </div>

          {notice && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs font-medium text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
              {notice}
            </div>
          )}

          {driveUser && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={queryText}
                  onChange={e => setQueryText(e.target.value)}
                  placeholder="Search files in your Zulora Drive..."
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-800 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              {filtered.length === 0 ? (
                <div className="rounded-2xl border border-slate-200/80 bg-white/75 p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                  {busy === 'loading' ? 'Loading Drive files...' : 'No files found in Zulora Drive yet. Upload files above or save artifacts directly from chat.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {filtered.map(item => {
                    const name = item.name || item.fileName || 'Untitled';
                    const mime = String(item.type || item.fileType || '').toLowerCase();
                    const isImg = mime.startsWith('image/');
                    const isVid = mime.startsWith('video/');
                    return (
                      <div key={item.id} className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white/90 p-2.5 dark:border-slate-800 dark:bg-slate-900/75">
                        {isImg && item.downloadURL ? (
                          <img src={item.downloadURL} alt={name} className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                        ) : (
                          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
                            {isVid ? <Film className="h-4 w-4" /> : isImg ? <ImageIcon className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <a href={item.downloadURL} target="_blank" rel="noreferrer" className="block truncate text-xs font-bold text-slate-800 hover:text-sky-600 dark:text-slate-100">
                            {name}
                          </a>
                          <p className="truncate text-[10px] text-slate-500">
                            {formatBytes(item.size || item.fileSize || 0)} · {item.folderPath || 'My Drive'}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {onAttachDriveFile && (
                            <button
                              type="button"
                              disabled={Boolean(busy)}
                              onClick={() => handleAttach(item)}
                              title="Import into active chat"
                              className="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-2.5 py-1.5 text-[10px] font-bold text-white hover:bg-sky-600 disabled:opacity-50"
                            >
                              {busy === `attach:${item.id}` ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Paperclip className="h-3 w-3" />}
                              Use
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => handleDelete(item)}
                            title="Delete from Drive"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
