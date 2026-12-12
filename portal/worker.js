// The portal: two buttons pick the show the Pi plays. The Pi's page asks GET /state?on=<what it plays> every 3 s and
// switches when the answer differs; a button POSTs /state?show=<name>. No password, by Matt's choice.
import { DurableObject } from 'cloudflare:workers';

const NAMES = { nbc: 'NBC SHOW', timecrow: 'TIMECROW SHOW' };

export class State extends DurableObject {
  playing = null; // what the Pi said it plays, and when: memory only, it asks every 3 s
  seen = 0;
  async fetch(req) {
    const q = new URL(req.url).searchParams;
    let show = (await this.ctx.storage.get('show')) || 'nbc';
    if (req.method === 'POST' && NAMES[q.get('show')]) await this.ctx.storage.put('show', (show = q.get('show')));
    if (NAMES[q.get('on')]) [this.playing, this.seen] = [q.get('on'), Date.now()];
    return Response.json({ show, playing: this.playing, age: this.seen ? Date.now() - this.seen : null },
      { headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
  }
}

export default {
  fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/state') return env.STATE.get(env.STATE.idFromName('portal')).fetch(req);
    if (pathname !== '/') return new Response('Not found', { status: 404 });
    return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  },
};

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Portal</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Silkscreen:wght@400;700&family=Space+Grotesk:wght@300..700&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #000; color: #C9C9C9; font: 17px/1.55 'Space Grotesk', sans-serif; }
  main { max-width: 880px; margin: 0 auto; padding: 40px 16px 64px; }
  header { display: flex; align-items: center; gap: 16px; margin-bottom: 40px; }
  header svg { width: 64px; height: 64px; flex: none; }
  .eyebrow { font: 400 12px/1.2 Silkscreen, monospace; color: #E6E6E6; letter-spacing: 1px; }
  .word { font: 700 30px/1.1 Silkscreen, monospace; color: #FFF; }
  button { display: block; width: 100%; min-height: 64px; margin: 0 0 16px; padding: 0 16px; border: 1px solid #727272;
    border-radius: 0; background: transparent; color: #FFF; font: 600 20px 'Space Grotesk', sans-serif; cursor: pointer; }
  button.on { background: #FFF; border-color: #FFF; color: #000; }
  button:focus-visible { outline: 2px solid #FFF; outline-offset: 3px; }
  #st { min-height: 1.5em; font: 400 14px/1.5 Silkscreen, monospace; color: #7A7A7A; letter-spacing: 1px; }
  @media (max-width: 720px) { .word { font-size: 24px; } }
  @media (max-width: 480px) { .word { font-size: 17px; } }
</style>
</head>
<body>
<main>
<header>
  <svg viewBox="0 0 64 64" aria-hidden="true" role="img">
    <rect width="64" height="64" fill="#000"/>
    <rect x="34" y="10" width="24" height="26" fill="#fff"/>
    <rect x="36" y="12" width="20" height="22" fill="#e8e8e8"/>
    <polygon points="12,44 34,11 34,35" fill="rgba(255,255,255,0.45)"/>
    <line x1="12" y1="44" x2="34" y2="11" stroke="rgba(255,255,255,0.8)"/>
    <line x1="12" y1="44" x2="34" y2="35" stroke="rgba(255,255,255,0.8)"/>
    <rect x="4" y="40" width="10" height="8" fill="#fff"/>
    <rect x="13" y="42" width="2" height="4" fill="#fff"/>
    <path d="M1 8 V1 H8 M56 63 H63 V56" stroke="#fff" fill="none"/>
  </svg>
  <div><div class="eyebrow">MATT BROWN'S</div><div class="word">PORTAL</div></div>
</header>
<button data-show="nbc">NBC SHOW</button>
<button data-show="timecrow">TIMECROW SHOW</button>
<div id="st" aria-live="polite"></div>
</main>
<script>
const NAMES = ${JSON.stringify(NAMES)}, st = document.getElementById('st'), btns = [...document.querySelectorAll('button')];
async function sync(show) {
  try {
    const s = await (await fetch('/state' + (show ? '?show=' + show : ''), { method: show ? 'POST' : 'GET', cache: 'no-store' })).json();
    btns.forEach((b) => b.classList.toggle('on', b.dataset.show === s.show));
    st.textContent = s.age === null || s.age > 15000 ? 'PI OFFLINE' : s.playing === s.show ? 'PLAYING: ' + NAMES[s.playing] : 'SWITCHING...';
  } catch { st.textContent = 'NO CONNECTION'; }
}
btns.forEach((b) => b.addEventListener('click', () => sync(b.dataset.show)));
sync();
setInterval(() => sync(), 2000);
</script>
</body>
</html>`;
