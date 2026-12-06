import handler from '../../../../server/handlers/api-keys.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
  const parts: string[] = [];

  const mockRes: any = {
    destroyed: false,
    writableEnded: false,
    setHeader(name: string, value: string) {
      headers[name] = String(value);
      return mockRes;
    },
    status(code: number) {
      statusCode = code;
      return mockRes;
    },
    json(payload: unknown) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      parts.push(JSON.stringify(payload));
      mockRes.writableEnded = true;
      return mockRes;
    },
    end(chunk?: string | Uint8Array) {
      if (chunk !== undefined) {
        parts.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk));
      }
      mockRes.writableEnded = true;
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

  await handler(mockReq, mockRes);
  return new Response(parts.join(''), { status: statusCode, headers });
}

export async function OPTIONS(req: Request) {
  return bridgeRequest(req);
}

export async function GET(req: Request) {
  return bridgeRequest(req);
}

export async function POST(req: Request) {
  return bridgeRequest(req);
}

export async function PATCH(req: Request) {
  return bridgeRequest(req);
}

export async function DELETE(req: Request) {
  return bridgeRequest(req);
}
