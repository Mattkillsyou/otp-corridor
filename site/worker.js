// The corridor site: static pages from ./public, plus /api/look, the brightness Matt locks in from the previz's
// tune link (?tune=<key>). GET returns the locked look; PUT stores a new one and needs the key in x-lock-key.
const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

// Safari and iPhones play video and audio only from a server that answers byte ranges, and the assets layer answers
// every range with the whole file (200). So /media/* and /music/* (wrangler.toml: run_worker_first) come through here,
// and a request with a Range header gets a real 206 slice; one range per request, anything else gets the file. Plain
// and conditional GETs go straight to the assets, which keep their 304s. (The same helper as the invite site's.)
async function ranged(request, env) {
  const res = await env.ASSETS.fetch(new Request(request.url));
  const m = /^bytes=(\d*)-(\d*)$/.exec((request.headers.get('Range') ?? '').trim());
  const headers = new Headers(res.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.delete('Content-Encoding');
  if (!res.ok || !m || (!m[1] && !m[2])) return new Response(request.method === 'HEAD' ? null : res.body, { status: res.status, headers });
  const buf = await res.arrayBuffer(), size = buf.byteLength;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(request.method === 'HEAD' ? null : new Uint8Array(buf, start, end - start + 1), { status: 206, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (/^\/(media|music)\//.test(url.pathname) && request.headers.has('Range')) return ranged(request, env);
    if (url.pathname !== '/api/look') return env.ASSETS.fetch(request);
    if (request.method === 'GET') return new Response((await env.LOOK.get('look')) ?? '{}', { headers: JSON_HEADERS });
    if (request.method !== 'PUT') return new Response('method not allowed', { status: 405 });
    if (!env.LOCK_KEY || request.headers.get('x-lock-key') !== env.LOCK_KEY) return new Response('wrong key', { status: 403 });
    const body = await request.json().catch(() => null);
    const exposure = Number(body?.exposure);
    if (!Number.isFinite(exposure) || exposure < 0.1 || exposure > 1.5) return new Response('bad value', { status: 400 });
    const look = JSON.stringify({ exposure: Math.round(exposure * 100) / 100, at: new Date().toISOString() });
    await env.LOOK.put('look', look);
    return new Response(look, { headers: JSON_HEADERS });
  },
};
