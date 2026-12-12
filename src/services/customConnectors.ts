import { collection, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export type CustomConnectorCategory = 'youtube' | 'social' | 'developer' | 'productivity' | 'custom';
export type CustomConnectorAuthType = 'none' | 'bearer' | 'api-key' | 'custom-header';

export interface CustomConnectorRecord {
  id: string;
  name: string;
  category: CustomConnectorCategory;
  endpointUrl: string;
  description: string;
  authType: CustomConnectorAuthType;
  headerName?: string;
  headerValue?: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ConnectorCatalogTemplate {
  templateId: string;
  name: string;
  category: CustomConnectorCategory;
  defaultUrl: string;
  description: string;
  authType: CustomConnectorAuthType;
  headerName?: string;
  badge: string;
}

export const CUSTOM_CONNECTOR_TEMPLATES: ConnectorCatalogTemplate[] = [
  {
    templateId: 'youtube-data',
    name: 'YouTube Data & Transcripts',
    category: 'youtube',
    defaultUrl: 'https://www.googleapis.com/youtube/v3',
    description: 'Connect YouTube API or transcript MCP server for channel analytics, captions, and video metadata.',
    authType: 'api-key',
    headerName: 'x-goog-api-key',
    badge: 'Media'
  },
  {
    templateId: 'social-webhook',
    name: 'Social Media Publisher',
    category: 'social',
    defaultUrl: 'https://api.example.com/webhooks/social',
    description: 'Publish scheduled posts, threads, or reels directly to social scheduling tools and webhooks.',
    authType: 'bearer',
    headerName: 'Authorization',
    badge: 'Social'
  },
  {
    templateId: 'github-mcp',
    name: 'GitHub Repositories API',
    category: 'developer',
    defaultUrl: 'https://api.github.com',
    description: 'Query issues, pull requests, repository trees, and release changelogs via REST or MCP.',
    authType: 'bearer',
    headerName: 'Authorization',
    badge: 'DevOps'
  },
  {
    templateId: 'notion-api',
    name: 'Notion Workspace API',
    category: 'productivity',
    defaultUrl: 'https://api.notion.com/v1',
    description: 'Read and sync project docs, databases, and research notes from Notion workspaces.',
    authType: 'bearer',
    headerName: 'Authorization',
    badge: 'Docs'
  },
  {
    templateId: 'custom-mcp',
    name: 'Custom MCP / REST Tool',
    category: 'custom',
    defaultUrl: 'https://your-mcp-server.example.com/sse',
    description: 'Attach any custom REST API, webhook, or Model Context Protocol (MCP) server endpoint.',
    authType: 'custom-header',
    headerName: 'x-api-key',
    badge: 'MCP / URL'
  }
];

const LOCAL_KEY_PREFIX = 'zulora_custom_connectors_';

function readLocal(uid?: string): CustomConnectorRecord[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_KEY_PREFIX}${uid || 'guest'}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(uid: string | undefined, items: CustomConnectorRecord[]) {
  try {
    localStorage.setItem(`${LOCAL_KEY_PREFIX}${uid || 'guest'}`, JSON.stringify(items.slice(0, 30)));
  } catch { /* quota */ }
}

export async function listCustomConnectors(uid?: string): Promise<CustomConnectorRecord[]> {
  if (uid && uid !== 'guest') {
    try {
      const snap = await getDocs(collection(db, 'users', uid, 'custom_connectors'));
      const list = snap.docs
        .map(d => ({ ...(d.data() as CustomConnectorRecord), id: d.id }))
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      if (list.length) {
        writeLocal(uid, list);
        return list;
      }
    } catch { /* fallback to local */ }
  }
  return readLocal(uid);
}

export async function saveCustomConnector(
  uid: string | undefined,
  input: Omit<CustomConnectorRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<CustomConnectorRecord> {
  const cleanUrl = String(input.endpointUrl || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(cleanUrl)) {
    throw new Error('Enter a valid HTTP/HTTPS endpoint URL for this connector.');
  }
  const now = Date.now();
  const id = input.id || `conn_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const record: CustomConnectorRecord = {
    id,
    name: String(input.name || 'Custom Connector').trim().slice(0, 60),
    category: input.category || 'custom',
    endpointUrl: cleanUrl,
    description: String(input.description || '').trim().slice(0, 180),
    authType: input.authType || 'none',
    headerName: String(input.headerName || '').trim().slice(0, 64),
    headerValue: String(input.headerValue || '').trim(),
    enabled: input.enabled !== false,
    createdAt: now,
    updatedAt: now
  };

  if (uid && uid !== 'guest') {
    await setDoc(doc(db, 'users', uid, 'custom_connectors', id), record, { merge: true }).catch(() => {});
  }
  const current = readLocal(uid);
  writeLocal(uid, [record, ...current.filter(item => item.id !== id)]);
  return record;
}

export async function toggleCustomConnector(uid: string | undefined, id: string, enabled: boolean): Promise<CustomConnectorRecord[]> {
  const list = await listCustomConnectors(uid);
  const updated = list.map(item => (item.id === id ? { ...item, enabled, updatedAt: Date.now() } : item));
  writeLocal(uid, updated);
  if (uid && uid !== 'guest') {
    await setDoc(doc(db, 'users', uid, 'custom_connectors', id), { enabled, updatedAt: Date.now() }, { merge: true }).catch(() => {});
  }
  return updated;
}

export async function deleteCustomConnector(uid: string | undefined, id: string): Promise<CustomConnectorRecord[]> {
  if (uid && uid !== 'guest') {
    await deleteDoc(doc(db, 'users', uid, 'custom_connectors', id)).catch(() => {});
  }
  const next = readLocal(uid).filter(item => item.id !== id);
  writeLocal(uid, next);
  return next;
}

export async function testCustomConnectorEndpoint(endpointUrl: string): Promise<{ ok: boolean; status: number; message: string }> {
  const cleanUrl = String(endpointUrl || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(cleanUrl)) {
    return { ok: false, status: 0, message: 'Invalid URL format.' };
  }
  try {
    const res = await fetch(cleanUrl, { method: 'HEAD', signal: AbortSignal.timeout(5_000) });
    return {
      ok: res.status < 500,
      status: res.status,
      message: res.ok ? `Reachable (HTTP ${res.status})` : `Endpoint responded HTTP ${res.status}`
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      message: `Saved locally; browser CORS/preflight check returned: ${err?.message || 'unreachable from browser'}`
    };
  }
}

/**
 * Compiles non-secret metadata of active user connectors for chat context.
 * Strictly NEVER includes raw auth keys or header values in LLM prompts.
 */
export async function buildCustomConnectorsPrompt(uid?: string): Promise<string> {
  try {
    const all = await listCustomConnectors(uid);
    const active = all.filter(c => c.enabled);
    if (!active.length) return '';
    return active
      .slice(0, 8)
      .map(c => `- ${c.name} [${c.category}] (${c.endpointUrl})${c.description ? `: ${c.description}` : ''}`)
      .join('\n');
  } catch {
    return '';
  }
}
