import notificationsSendHandler from '../../../../../server/handlers/notifications-send.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  let status = 200;
  let result: unknown = {};
  const headers: Record<string, string> = {};
  const mockRes = {
    destroyed: false,
    writableEnded: false,
    setHeader: (k: string, v: string) => { headers[k] = v; },
    status: (code: number) => ({
      json: (payload: unknown) => { status = code; result = payload; }
    })
  };
  await notificationsSendHandler({ method: 'POST', headers: Object.fromEntries(req.headers), body }, mockRes);
  return new Response(JSON.stringify(result), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}
