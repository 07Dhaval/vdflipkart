import { Readable } from 'node:stream';
import { handler } from '../server/checkout-api.js';

// Vercel's Web Request interface preserves the original body bytes, unlike
// request.body JSON helpers. All checkout routes share this Node function.
export function createWebHandler(nodeHandler = handler) {
  return async function fetchRequest(request) {
    const url = new URL(request.url);
    const route = url.searchParams.get('route') || '';
    const req = request.body ? Readable.fromWeb(request.body) : Readable.from([]);
    req.url = '/api/checkout/' + route;
    req.method = request.method;
    req.headers = Object.fromEntries(request.headers);
    req.socket = { remoteAddress: req.headers['x-vercel-forwarded-for'] || 'unknown' };
    const headers = new Headers();
    let body = '';
    const res = {
      statusCode: 200,
      setHeader(name, value) { headers.set(name, value); },
      end(value) { body = value; },
    };
    await nodeHandler(req, res);
    return new Response(body, { status: res.statusCode, headers });
  };
}

export default { fetch: createWebHandler() };
