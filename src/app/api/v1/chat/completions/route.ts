import handler from '../../../../../../server/handlers/v1-chat-completions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function bridgeRequest(req: Request): Promise<Response> {
  const urlObj = new URL(req.url);
  let parsedBody: any = {};
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    parsedBody = await req.json().catch(() => ({}));
  }
  const headerMap: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    headerMap[key.toLowerCase()] = value;
  });

  let statusCode = 200;
  const headers: Record<string, string> = {};
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let resolveHeadersReady: (() => void) | null = null;
  const headersReady = new Promise<void>(resolve => {
    resolveHeadersReady = resolve;
  });
  let headersResolved = false;
  const markReady = () => {
    if (!headersResolved) {
      headersResolved = true;
      resolveHeadersReady?.();
    }
  };
  const pendingWrites: Uint8Array[] = [];
  let streamClosed = false;
  const enc = new TextEncoder();

  const bodyStream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      while (pendingWrites.length > 0) {
        const next = pendingWrites.shift();
        if (next) controller.enqueue(next);
      }
      if (streamClosed) {
        try {
          controller.close();
        } catch {
          // ignore already closed
        }
      }
    }
  });

  const enqueueChunk = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === 'string' ? enc.encode(chunk) : chunk;
    if (streamController) {
      streamController.enqueue(bytes);
    } else {
      pendingWrites.push(bytes);
    }
  };

  const mockRes: any = {
    statusCode: 200,
    headersSent: false,
    destroyed: false,
    writableEnded: false,
    setHeader(name: string, value: string) {
      headers[name] = String(value);
      return mockRes;
    },
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      mockRes.statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) headers[k] = String(v);
      }
      mockRes.headersSent = true;
      markReady();
      return mockRes;
    },
    status(code: number) {
      statusCode = code;
      mockRes.statusCode = code;
      return mockRes;
    },
    json(payload: unknown) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      markReady();
      enqueueChunk(JSON.stringify(payload));
      mockRes.end();
      return mockRes;
    },
    write(chunk: string | Uint8Array) {
      mockRes.headersSent = true;
      markReady();
      enqueueChunk(chunk);
      return true;
    },
    end(chunk?: string | Uint8Array) {
      if (chunk !== undefined) enqueueChunk(chunk);
      mockRes.writableEnded = true;
      markReady();
      if (!streamClosed) {
        streamClosed = true;
        try {
          streamController?.close();
        } catch {
          // ignore already closed
        }
      }
      return mockRes;
    }
  };

  const mockReq: any = {
    method: req.method,
    headers: headerMap,
    body: parsedBody,
    query: Object.fromEntries(urlObj.searchParams.entries()),
    url: req.url
  };

  const execPromise = Promise.resolve(handler(mockReq, mockRes)).finally(() => {
    markReady();
  });

  await headersReady;
  if (req.method === 'OPTIONS') {
    await execPromise;
    return new Response(null, { status: statusCode, headers });
  }
  return new Response(bodyStream, { status: statusCode, headers });
}

export async function OPTIONS(req: Request) {
  return bridgeRequest(req);
}

export async function POST(req: Request) {
  return bridgeRequest(req);
}
