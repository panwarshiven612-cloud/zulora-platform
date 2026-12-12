import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Code2,
  Edit3,
  ExternalLink,
  FolderKanban,
  Gamepad2,
  Globe,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { firestoreService } from '../../services/firestoreService';

interface ProjectRecord {
  id: string;
  title?: string;
  prompt?: string;
  code?: string;
  html?: string;
  model?: string;
  kind?: string;
  updatedAt?: number;
  timestamp?: number;
  category: 'game' | 'app' | 'search' | 'chat';
  messageCount?: number;
  raw?: any;
}

const detectCategory = (item: any): 'game' | 'app' | 'search' => {
  const hay = `${item?.title || ''} ${item?.prompt || ''} ${item?.code || ''}`.toLowerCase();
  if (/\b(game|three\.js|webgl|canvas|joystick|arcade|racing|shooter|puzzle|3d scene)\b/.test(hay)) return 'game';
  if (item?.kind === 'search') return 'search';
  return 'app';
};

export default function ProjectsWorkspace({
  onOpenChatSession,
  onOpenCodeStudio,
  onNewChat,
}: {
  onOpenChatSession?: (session: any) => void;
  onOpenCodeStudio?: () => void;
  onNewChat?: () => void;
}) {
  const { currentUser } = useAuth();
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'app' | 'game' | 'chat'>('all');
  const [queryText, setQueryText] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    if (!currentUser?.uid) {
      setProjects([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [codeProjects, chatSessions] = await Promise.all([
        firestoreService.getCodeProjects(currentUser.uid).catch(() => []),
        firestoreService.getChatSessions(currentUser.uid).catch(() => []),
      ]);

      const mappedCode: ProjectRecord[] = (Array.isArray(codeProjects) ? codeProjects : [])
        .filter(p => p && p.id && p.kind !== 'search')
        .map(p => ({
          id: p.id,
          title: p.title || 'Untitled App Project',
          prompt: p.prompt || '',
          code: p.code || p.html || '',
          html: p.html || '',
          model: p.model || '',
          kind: p.kind || 'project',
          updatedAt: Number(p.updatedAt || p.timestamp || Date.now()),
          category: detectCategory(p) === 'game' ? 'game' : 'app',
          raw: p,
        }));

      const mappedChats: ProjectRecord[] = (Array.isArray(chatSessions) ? chatSessions : [])
        .filter(s => s && s.id && Array.isArray(s.messages) && s.messages.length > 0)
        .slice(0, 40)
        .map(s => ({
          id: s.id,
          title: s.title || 'AI Workspace Thread',
          prompt: s.messages?.[0]?.content?.slice?.(0, 120) || '',
          updatedAt: Number(s.updatedAt || Date.now()),
          category: 'chat',
          messageCount: s.messages.length,
          raw: s,
        }));

      setProjects(
        [...mappedCode, ...mappedChats].sort(
          (a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
        )
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser?.uid]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return projects.filter(item => {
      if (filter !== 'all' && item.category !== filter) return false;
      if (!q) return true;
      return `${item.title || ''} ${item.prompt || ''} ${item.model || ''}`.toLowerCase().includes(q);
    });
  }, [projects, filter, queryText]);

  const handleOpen = (proj: ProjectRecord) => {
    if (proj.category === 'chat') {
      onOpenChatSession?.(proj.raw);
      return;
    }
    if (currentUser?.uid && proj.raw) {
      firestoreService.setActiveCodeProject(currentUser.uid, proj.raw);
    }
    onOpenCodeStudio?.();
  };

  const handleRenameSubmit = async (proj: ProjectRecord) => {
    const nextTitle = renameValue.trim();
    if (!nextTitle || !currentUser?.uid) {
      setRenamingId(null);
      return;
    }
    if (proj.category === 'chat') {
      await firestoreService.renameChatSession(currentUser.uid, proj.id, nextTitle).catch(() => {});
    } else if (proj.raw) {
      await firestoreService.saveCodeProject(currentUser.uid, { ...proj.raw, title: nextTitle }).catch(() => {});
    }
    setProjects(prev => prev.map(p => (p.id === proj.id ? { ...p, title: nextTitle } : p)));
    setRenamingId(null);
    setNotice(`Renamed project to "${nextTitle}".`);
  };

  const handleDelete = async (proj: ProjectRecord) => {
    if (!currentUser?.uid) return;
    if (!window.confirm(`Delete project "${proj.title}"?`)) return;
    if (proj.category === 'chat') {
      await firestoreService.deleteChatSession(currentUser.uid, proj.id).catch(() => {});
    } else {
      await firestoreService.deleteCodeProject(currentUser.uid, proj.id).catch(() => {});
    }
    setProjects(prev => prev.filter(p => p.id !== proj.id));
    setNotice(`Deleted "${proj.title}".`);
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-sky-100/90 bg-white/85 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
              <FolderKanban className="h-3.5 w-3.5" /> Zulora Projects Workspace
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Your Apps, 3D Games, Websites &amp; Chats
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Resume builds, rename projects, or reopen any code/sandbox workspace instantly.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={refresh}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-sky-300 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            {onNewChat && (
              <button
                type="button"
                onClick={onNewChat}
                className="inline-flex items-center gap-1.5 rounded-xl azure-gradient-btn px-4 py-2 text-xs font-bold text-white shadow-sm"
              >
                <Plus className="h-3.5 w-3.5" /> New Project
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: `All (${projects.length})` },
              { id: 'app', label: 'Apps & Websites' },
              { id: 'game', label: '3D & Games' },
              { id: 'chat', label: 'Chat Workspaces' },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id as any)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  filter === tab.id
                    ? 'bg-sky-500 text-white shadow-sm'
                    : 'bg-white/80 text-slate-600 border border-slate-200 hover:border-sky-300 dark:bg-slate-900/60 dark:border-slate-800 dark:text-slate-300'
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
              placeholder="Search projects..."
              className="w-full rounded-xl border border-slate-200 bg-white/90 py-2 pl-9 pr-3 text-xs text-slate-800 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs font-medium text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
            {notice}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map(n => (
              <div key={n} className="h-44 animate-pulse rounded-2xl border border-slate-200/70 bg-white/60 dark:border-slate-800 dark:bg-slate-900/50" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-3xl border border-slate-200/80 bg-white/80 p-10 text-center dark:border-slate-800 dark:bg-slate-900/60">
            <Sparkles className="mx-auto h-8 w-8 text-sky-500" />
            <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-white">No saved projects match yet</h2>
            <p className="mt-1 text-xs text-slate-500">
              Build an app, 3D game, or website in AI Chat or Code Editor and it will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map(proj => {
              const Icon = proj.category === 'game' ? Gamepad2 : proj.category === 'chat' ? MessageSquare : Globe;
              return (
                <article
                  key={proj.id}
                  className="flex flex-col justify-between rounded-2xl border border-sky-100/90 bg-white/85 p-4 shadow-sm backdrop-blur-xl transition hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900/75"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {proj.category === 'game' ? '3D / Game' : proj.category === 'chat' ? `${proj.messageCount || 0} msgs` : 'App / Web'}
                      </span>
                    </div>

                    {renamingId === proj.id ? (
                      <form
                        className="mt-3 flex gap-1.5"
                        onSubmit={e => {
                          e.preventDefault();
                          handleRenameSubmit(proj);
                        }}
                      >
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={e => setRenameValue(e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border border-sky-400 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 outline-none dark:bg-slate-950 dark:text-white"
                        />
                        <button type="submit" className="rounded-lg bg-sky-500 px-2.5 py-1 text-[11px] font-bold text-white">Save</button>
                      </form>
                    ) : (
                      <h3 className="mt-3 line-clamp-1 text-sm font-bold text-slate-900 dark:text-white">{proj.title}</h3>
                    )}

                    <p className="mt-1 line-clamp-2 min-h-[2.25rem] text-xs text-slate-500 dark:text-slate-400">
                      {proj.prompt || 'Interactive Zulora project workspace.'}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => handleOpen(proj)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
                    >
                      {proj.category === 'chat' ? <MessageSquare className="h-3.5 w-3.5" /> : <Code2 className="h-3.5 w-3.5" />}
                      {proj.category === 'chat' ? 'Resume Chat' : 'Open Studio'}
                      <ExternalLink className="h-3 w-3" />
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(proj.id);
                          setRenameValue(proj.title || '');
                        }}
                        title="Rename project"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-600 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(proj)}
                        title="Delete project"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
