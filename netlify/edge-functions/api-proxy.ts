const API_ORIGIN = 'https://dr-edu-uz.onrender.com';

type NetlifyContext = { ip: string };

export default async function proxyApi(
  request: Request,
  context: NetlifyContext
): Promise<Response> {
  const target = new URL(request.url);
  target.protocol = 'https:';
  target.hostname = new URL(API_ORIGIN).hostname;
  target.port = '';

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('content-length');
  headers.delete('accept-encoding');
  headers.set('x-forwarded-for', context.ip);

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: 'manual'
  };

  if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
    init.body = request.body;
  }

  try {
    const upstream = await fetch(target, init);
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('content-length');
    responseHeaders.set('Cache-Control', 'no-store');

    return new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders
    });
  } catch {
    const requestId = crypto.randomUUID();
    return Response.json(
      { error: 'The API service is temporarily unavailable.', requestId },
      { status: 502, headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  }
}
