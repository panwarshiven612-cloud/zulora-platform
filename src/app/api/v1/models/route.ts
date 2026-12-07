import handler from '../../../../../server/handlers/v1-models.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function bridgeRequest(req: Request): Promise<Response> {
  const urlObj = new URL(req.url);
  const headerMap: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    headerMap[key.toLowerCase()] = value;
  });

  let statusCode = 200;
  const headers: Record<string, string> = {};
  let payloadText = '';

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
      payloadText = JSON.stringify(payload);
      mockRes.writableEnded = true;
      return mockRes;
    },
    end(chunk?: string) {
      if (chunk !== undefined) payloadText = String(chunk);
      mockRes.writableEnded = true;
      return mockRes;
    }
  };

  await handler({
    method: req.method,
    headers: headerMap,
    query: Object.fromEntries(urlObj.searchParams.entries()),
    url: req.url
  }, mockRes);

  return new Response(statusCode === 204 ? null : payloadText, { status: statusCode, headers });
}

export async function OPTIONS(req: Request) {
  return bridgeRequest(req);
}

export async function GET(req: Request) {
  return bridgeRequest(req);
}
