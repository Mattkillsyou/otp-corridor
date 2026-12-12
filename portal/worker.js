// portal.projection5000.com: Matt's phone page for the tunnel's Raspberry Pi. Two buttons pick the show the Pi plays
// (Matt, 11 Dec 2026: "no password gate so someone can change it from their phone"), and under them the show's
// settings (12 Dec: "make a lot of different settings on the website"), which the Pi takes within a few seconds.
// The Pi's page (show.html, ?kiosk) POSTs /state?on=<what it plays> every 3 s with its build, its settings and the last
// change it took, and gets back the show to play and every change made here since the last reset, each with the
// revision it was made in. A page from before 12 Dec only GETs /state?on=<what it plays>. A button POSTs
// /state?show=<name>; a setting POSTs /set ({ path: value }); RESET POSTs /reset (every setting but the picture back
// to the show's DEFAULTS, done on the Pi). No password, by Matt's choice: every value is checked against SPEC here and
// again on the Pi, so a request can only move a known setting within its range.
import { DurableObject } from 'cloudflare:workers';

const NAMES = { nbc: 'NBC SHOW', timecrow: 'TIMECROW SHOW' };
const LEVEL = [0, 1, 0.01, '%'], PLACE = [-0.5, 0.5, 0.005, 'POS'], ONOFF = [[true, 'ON'], [false, 'OFF']];
const SIDES = [['L', 'LEFT'], ['R', 'RIGHT'], ['B', 'BOTH']];
const MOMENTS = [['thunder', 'THUNDER'], ['sleigh', 'SLEIGH'], ['laugh', 'HO HO HO'], ['crow', 'CROW'], ['ghost', 'GHOST'], ['knock', 'KNOCK']];
// the page, group by group: [path in the show's cfg, label, kind]. A kind is a fader [min, max, step, unit] (the
// panel's ranges), { of: [[value, label], ...] }, 'bool', { colours: [labels] } (one swatch per colour in the list at
// path) or { moments: [[id, label], ...] } (whether AUTO may play each effect)
const GROUPS = [
  ['LIGHTS', [
    ['master', 'MASTER', LEVEL], ['ember', 'FLOOR', [0, 0.5, 0.01, '%']], ['chase', 'CHASE', LEVEL],
    ['speed', 'CHASE SPEED', [1, 8, 0.1, 'M/S']], ['ring', 'PORTAL', LEVEL], ['boo', 'BOO FLASH', 'bool'],
    ['color.opti', 'OPTI COLOUR', { colours: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'] }],
    ['color.ring', 'PORTAL COLOURS', { colours: ['1', '2', '3'] }],
  ]],
  ['EFFECTS', [
    ['auto', 'AUTO', 'bool'], ['every', 'EVERY', [1, 10, 1, 'RUNS']], ['moments', 'AUTO PLAYS', { moments: MOMENTS }],
    ['leadIns', 'LEAD-INS', 'bool'],
  ]],
  ['TIMECROW', [['calls', 'CALLS', 'bool'], ['callEvery', 'CALL EVERY', [15, 180, 5, 'S']]]],
  ['SOUND', [
    ['music', 'MUSIC', LEVEL], ['line', 'VOICE', LEVEL], ['sfx', 'EFFECTS', LEVEL], ['tick', 'BELL', LEVEL],
    ['hum', 'PORTAL SOUND', LEVEL], ['duck', 'MUSIC UNDER VOICE', LEVEL],
    ['musicOut', 'MUSIC OUT', { of: SIDES }], ['lineOut', 'VOICE OUT', { of: SIDES }], ['sfxOut', 'EFFECTS OUT', { of: SIDES }],
  ]],
  ['PICTURE', [
    ['pic.size', 'SIZE', [0.3, 1.5, 0.01, '%']], ['pic.x', 'LEFT RIGHT', PLACE], ['pic.y', 'UP DOWN', PLACE],
    ['pic.mirror', 'MIRROR', 'bool'], ['pic.turn', 'TURN', { of: [[0, '0'], [90, '90'], [180, '180'], [270, '270']] }],
  ]],
];
// the same, one rule per setting as show.html's SPEC has them (tools/portal-check.mjs checks the two agree):
// [min, max, step], { of: values }, 'bool' or 'hex'
const SPEC = Object.fromEntries(GROUPS.flatMap(([, rows]) => rows.flatMap(([path, , k]) =>
  k === 'bool' ? [[path, 'bool']]
  : Array.isArray(k) ? [[path, k.slice(0, 3)]]
  : k.of ? [[path, { of: k.of.map(([v]) => v) }]]
  : k.colours ? k.colours.map((_, i) => [path + '.' + i, 'hex'])
  : k.moments.map(([id]) => [path + '.' + id, 'bool']))));
// a value checked against its rule: a number on its step within its range, one of its choices, true or false, or a
// colour; anything else is undefined (show.html has the same function)
function clean(rule, v) {
  if (rule === 'bool') return typeof v === 'boolean' ? v : undefined;
  if (rule === 'hex') return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined;
  if (rule.of) return rule.of.includes(v) ? v : undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  const [lo, hi, step] = rule;
  return Math.min(hi, Math.max(lo, +(lo + Math.round((v - lo) / step) * step).toFixed(4)));
}
const known = (path) => Object.hasOwn(SPEC, path);
// the Pi's settings as it reported them: known settings only, each checked
const tidy = (cfg) => Object.fromEntries(Object.keys(SPEC).map((p) => [p, clean(SPEC[p], cfg?.[p])]).filter(([, v]) => v !== undefined));
const HEAD = { 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'strict-transport-security': 'max-age=31536000' };
const json = (o, status = 200) => Response.json(o, { status, headers: HEAD });
// a body of 16 KB at most, counted as it comes (a request need not say its length)
async function body(req) {
  const reader = req.body?.getReader(), text = new TextDecoder();
  let t = '';
  try {
    for (let r; reader && !(r = await reader.read()).done;) {
      t += text.decode(r.value, { stream: true });
      if (t.length > 16384) { reader.cancel().catch(() => {}); return null; }
    }
    return JSON.parse(t + text.decode());
  } catch { return null; }
}

export class State extends DurableObject {
  playing = null; // what the Pi said it plays, and when: memory only, it asks every 3 s
  seen = 0;
  fed = 0; // when it last reported its settings
  async fetch(req) {
    const url = new URL(req.url), q = url.searchParams, post = req.method === 'POST';
    const sent = post ? await body(req) : null; // read first: between the reads and writes below nothing else runs
    const db = this.ctx.storage;
    let show = (await db.get('show')) || 'nbc', s = (await db.get('settings')) || { rev: 0, reset: 0, changes: {} };
    let pi = (await db.get('pi')) ?? null; // the Pi's last report (kept, so the page has its settings while it is away)
    if (url.pathname === '/state') {
      if (post && Object.hasOwn(NAMES, q.get('show'))) await db.put('show', (show = q.get('show')));
      if (Object.hasOwn(NAMES, q.get('on'))) {
        [this.playing, this.seen] = [q.get('on'), Date.now()];
        if (sent && typeof sent === 'object' && !Array.isArray(sent)) {
          this.fed = this.seen;
          const next = { build: String(sent.build ?? '').slice(0, 32), rev: Number.isInteger(sent.rev) && sent.rev >= 0 ? sent.rev : 0, cfg: tidy(sent.cfg) };
          if (JSON.stringify(next) !== JSON.stringify(pi)) await db.put('pi', (pi = next));
        }
      }
    } else if (!post) return json({ error: 'POST only' }, 405);
    else if (url.pathname === '/set') {
      const ok = sent && typeof sent === 'object' && !Array.isArray(sent)
        ? Object.entries(sent).filter(([p]) => known(p)).map(([p, v]) => [p, clean(SPEC[p], v)]).filter(([, v]) => v !== undefined) : [];
      if (!ok.length) return json({ error: 'no known setting' }, 400);
      s = { ...s, rev: s.rev + 1, changes: { ...s.changes } };
      for (const [p, v] of ok) s.changes[p] = [v, s.rev];
      await db.put('settings', s);
    } else if (url.pathname === '/reset') {
      // the picture stays, and so does a change to it the Pi has not taken yet
      s = { rev: s.rev + 1, reset: s.rev + 1, changes: Object.fromEntries(Object.entries(s.changes).filter(([p]) => p.startsWith('pic.'))) };
      await db.put('settings', s);
    }
    // a Pi that asks but no longer reports (a build from before 12 Dec) takes no settings, so the page hides them
    return json({ show, playing: this.playing, age: this.seen ? Date.now() - this.seen : null, rev: s.rev, reset: s.reset, changes: s.changes, pi: this.seen - this.fed > 15000 ? null : pi });
  }
}

export default {
  fetch(req, env) {
    const url = new URL(req.url);
    // Safari does not move a typed http:// address to https by itself
    if (url.protocol === 'http:' && url.hostname === 'portal.projection5000.com') { url.protocol = 'https:'; return Response.redirect(url.href, 301); }
    if (['/state', '/set', '/reset'].includes(url.pathname)) return env.STATE.get(env.STATE.idFromName('portal')).fetch(req);
    if (url.pathname !== '/') return new Response('Not found', { status: 404, headers: HEAD });
    return new Response(PAGE, { headers: { ...HEAD, 'content-type': 'text/html; charset=utf-8' } });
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
  body { margin: 0; background: #000; color: #C9C9C9; font: 17px/1.55 'Space Grotesk', sans-serif; -webkit-tap-highlight-color: transparent; }
  main { max-width: 880px; margin: 0 auto; padding: 40px 16px 64px; }
  header { display: flex; align-items: center; gap: 16px; margin-bottom: 40px; }
  header svg { width: 64px; height: 64px; flex: none; }
  .eyebrow { font: 400 12px/1.2 Silkscreen, monospace; color: #E6E6E6; letter-spacing: 1px; }
  .word { font: 700 30px/1.1 Silkscreen, monospace; color: #FFF; }
  button { display: block; width: 100%; min-height: 64px; margin: 0 0 16px; padding: 0 12px; border: 1px solid #727272;
    border-radius: 0; background: transparent; color: #FFF; font: 600 20px 'Space Grotesk', sans-serif; cursor: pointer; }
  button.on { background: #FFF; border-color: #FFF; color: #000; }
  :focus-visible { outline: 2px solid #FFF; outline-offset: 3px; }
  #st { min-height: 1.5em; font: 400 14px/1.5 Silkscreen, monospace; color: #7A7A7A; letter-spacing: 1px; }
  h2 { margin: 48px 0 20px; padding-top: 24px; border-top: 1px solid #3A3A3A; font: 700 20px/1.2 Silkscreen, monospace; color: #FFF; letter-spacing: 1px; }
  .ctl { margin: 0 0 24px; }
  .lab { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin: 0 0 8px;
    font: 400 12px/1.4 Silkscreen, monospace; color: #E6E6E6; letter-spacing: 1px; }
  .lab output { font: 600 17px/1 'Space Grotesk', sans-serif; color: #FFF; letter-spacing: 0; }
  input[type=range] { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: 44px; margin: 0; background: transparent; }
  input[type=range]::-webkit-slider-runnable-track { height: 2px; background: #727272; }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 28px; height: 28px; margin-top: -13px; border: 0; border-radius: 0; background: #FFF; }
  input[type=range]::-moz-range-track { height: 2px; background: #727272; }
  input[type=range]::-moz-range-thumb { width: 28px; height: 28px; border: 0; border-radius: 0; background: #FFF; }
  .row { display: grid; grid-template-columns: repeat(var(--n), 1fr); gap: 8px; }
  .row button { min-height: 52px; margin: 0; font-size: 17px; }
  .sw { display: flex; flex-direction: column; gap: 4px; font: 400 12px/1.4 Silkscreen, monospace; color: #7A7A7A; text-align: center; }
  input[type=color] { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: 52px; padding: 0;
    border: 1px solid #727272; border-radius: 0; background: #000; cursor: pointer; }
  input[type=color]::-webkit-color-swatch-wrapper { padding: 0; }
  input[type=color]::-webkit-color-swatch { border: 0; border-radius: 0; }
  input[type=color]::-moz-color-swatch { border: 0; border-radius: 0; }
  #reset { margin-top: 48px; }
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
<div id="settings" hidden></div>
</main>
<script>
const NAMES = ${JSON.stringify(NAMES)}, GROUPS = ${JSON.stringify(GROUPS)}, SPEC = ${JSON.stringify(SPEC)};
const st = document.getElementById('st'), box = document.getElementById('settings'), shows = [...document.querySelectorAll('[data-show]')];
const h = (tag, attrs, ...kids) => { const el = Object.assign(document.createElement(tag), attrs || {}); el.append(...kids); return el; };
let state = null;
const until = {}, sending = {}, paints = [];
// a control keeps what it shows while the finger is on it and for 3 s after, and while its change is on its way
const hold = (path, ms) => { until[path] = Math.max(until[path] || 0, Date.now() + ms); };
const busy = (path, el) => sending[path] > 0 || Date.now() < (until[path] || 0) || document.activeElement === el;
// what a control shows: a change the Pi has not taken yet, else what the Pi said it runs
const value = (path) => { const c = state.changes[path]; return c && c[1] > state.pi.rev ? c[0] : state.pi.cfg[path]; };
function paint(s) {
  state = s;
  shows.forEach((b) => { b.classList.toggle('on', b.dataset.show === s.show); b.setAttribute('aria-pressed', String(b.dataset.show === s.show)); });
  st.textContent = s.age === null || s.age > 15000 ? 'PI OFFLINE' : s.playing !== s.show ? 'SWITCHING...'
    : s.pi && s.rev > s.pi.rev ? 'SENDING...' : 'PLAYING: ' + NAMES[s.playing];
  box.hidden = !s.pi;
  if (s.pi) paints.forEach((p) => p());
}
async function talk(url, body) {
  try {
    const r = await fetch(url, body === undefined ? { cache: 'no-store' } : { method: 'POST', body: JSON.stringify(body), cache: 'no-store' });
    const s = await r.json();
    if (s.show) paint(s);
  } catch { st.textContent = 'NO CONNECTION'; }
}
const send = async (path, v) => { sending[path] = (sending[path] || 0) + 1; await talk('/set', { [path]: v }); sending[path]--; hold(path, 3000); };
const fmt = (u, v) => u === '%' ? Math.round(v * 100) + '%' : u === 'POS' ? (v * 100).toFixed(1) + '%' : u === 'M/S' ? v.toFixed(1) + ' M/S' : u === 'RUNS' ? v + (v === 1 ? ' RUN' : ' RUNS') : v + ' ' + u;
const ctl = (label, ...kids) => h('div', { className: 'ctl' }, h('div', { className: 'lab' }, label), ...kids);
function fader(path, label, [min, max, step, u]) {
  const id = 'c-' + path.replaceAll('.', '-'), input = h('input', { type: 'range', id, min, max, step }), out = h('output', { htmlFor: id });
  input.addEventListener('input', () => { hold(path, 3000); out.value = fmt(u, Number(input.value)); });
  input.addEventListener('pointerdown', () => hold(path, 60e3)); // a resting finger: Safari sends no input then
  for (const e of ['pointerup', 'pointercancel']) input.addEventListener(e, () => { until[path] = Date.now() + 3000; });
  input.addEventListener('change', () => send(path, Number(input.value)));
  paints.push(() => { const v = value(path); if (busy(path) || typeof v !== 'number') return; input.value = v; out.value = fmt(u, v); });
  return h('div', { className: 'ctl' }, h('label', { className: 'lab', htmlFor: id }, label, out), input);
}
// one button per choice, the chosen one white
function choice(path, label, opts) {
  const row = h('div', { className: 'row', role: 'group', ariaLabel: label });
  row.style.setProperty('--n', opts.length);
  const btns = opts.map(([v, text]) => {
    const b = h('button', { type: 'button', textContent: text });
    b.addEventListener('click', () => { btns.forEach(([x, c]) => c.classList.toggle('on', x === v)); send(path, v); });
    row.append(b);
    return [v, b];
  });
  paints.push(() => { if (busy(path)) return; const v = value(path); btns.forEach(([x, b]) => { b.classList.toggle('on', x === v); b.setAttribute('aria-pressed', String(x === v)); }); });
  return ctl(label, row);
}
// the effects AUTO may play: white plays
function moments(path, label, list) {
  const row = h('div', { className: 'row', role: 'group', ariaLabel: label });
  row.style.setProperty('--n', 3);
  for (const [id, text] of list) {
    const p = path + '.' + id, b = h('button', { type: 'button', textContent: text });
    b.addEventListener('click', () => { const v = !b.classList.contains('on'); b.classList.toggle('on', v); send(p, v); });
    paints.push(() => { if (busy(p)) return; const v = value(p) !== false; b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); });
    row.append(b);
  }
  return ctl(label, row);
}
function colours(path, label, names) {
  const row = h('div', { className: 'row' });
  row.style.setProperty('--n', names.length);
  names.forEach((name, i) => {
    const p = path + '.' + i, input = h('input', { type: 'color', ariaLabel: label + ' ' + name });
    input.addEventListener('input', () => hold(p, 3000));
    input.addEventListener('change', () => send(p, input.value));
    paints.push(() => { const v = value(p); if (busy(p, input) || typeof v !== 'string') return; input.value = v; });
    row.append(h('label', { className: 'sw' }, input, name));
  });
  return ctl(label, row);
}
for (const [title, rows] of GROUPS) {
  box.append(h('h2', { textContent: title }));
  for (const [path, label, k] of rows) {
    box.append(k === 'bool' ? choice(path, label, [[true, 'ON'], [false, 'OFF']]) : Array.isArray(k) ? fader(path, label, k)
      : k.of ? choice(path, label, k.of) : k.colours ? colours(path, label, k.colours) : moments(path, label, k.moments));
  }
}
const reset = h('button', { type: 'button', id: 'reset', textContent: 'RESET' });
reset.addEventListener('click', () => { if (confirm('RESET ALL BUT THE PICTURE?')) talk('/reset', {}); });
box.append(reset);
shows.forEach((b) => b.addEventListener('click', () => talk('/state?show=' + b.dataset.show, {})));
talk('/state');
setInterval(() => talk('/state'), 2000);
</script>
</body>
</html>`;
