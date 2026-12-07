import handler from '../../../../../server/handlers/swarm-execute.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function OPTIONS(req: Request) {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, OPTIONS' }
  });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const headerMap: Record<string, string> = {};
  req.headers.forEach((v, k) => {
    headerMap[k.toLowerCase()] = v;
  });

  let statusCode = 200;
  const headers: Record<string, string> = {};
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const pending: Uint8Array[] = [];
  let closed = false;
  let resolveReady: (() => void) | null = null;
  const ready = new Promise<void>(r => { resolveReady = r; });
  let isReady = false;
  const markReady = () => { if (!isReady) { isReady = true; resolveReady?.(); } };
  const enc = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controllerRef = c;
      while (pending.length) {
        const next = pending.shift();
        if (next) c.enqueue(next);
      }
      if (closed) {
        try { c.close(); } catch { /* ignore */ }
      }
    }
  });

  const enqueue = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === 'string' ? enc.encode(chunk) : chunk;
    if (controllerRef) controllerRef.enqueue(bytes);
    else pending.push(bytes);
  };

  const closeListeners: Array<() => void> = [];
  const mockReq: any = {
    method: 'POST',
    headers: headerMap,
    body,
    query: {},
    url: req.url,
    on(evt: string, fn: () => void) {
      if (evt === 'close') closeListeners.push(fn);
    }
  };
  req.signal?.addEventListener('abort', () => closeListeners.forEach(fn => fn()), { once: true });

  const mockRes: any = {
    destroyed: false,
    writableEnded: false,
    setHeader(k: string, v: string) { headers[k] = String(v); return mockRes; },
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) for (const [k, v] of Object.entries(hdrs)) headers[k] = String(v);
      markReady();
      return mockRes;
    },
    status(code: number) { statusCode = code; return mockRes; },
    json(payload: unknown) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      markReady();
      enqueue(JSON.stringify(payload));
      mockRes.end();
      return mockRes;
    },
    write(chunk: string | Uint8Array) { markReady(); enqueue(chunk); return true; },
    end(chunk?: string | Uint8Array) {
      if (chunk !== undefined) enqueue(chunk);
      mockRes.writableEnded = true;
      markReady();
      if (!closed) {
        closed = true;
        try { controllerRef?.close(); } catch { /* ignore */ }
      }
      return mockRes;
    }
  };

  handler(mockReq, mockRes).finally(() => markReady());
  await ready;
  return new Response(stream, { status: statusCode, headers });
}
