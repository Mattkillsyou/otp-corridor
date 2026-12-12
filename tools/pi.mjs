// The tunnel show's Raspberry Pi (pi/), from this PC over the venue's Wi-Fi: SSH with this PC's key (set in Raspberry
// Pi Imager), and the Pi's Chromium remote debugging (port 9222 on the Pi, through an SSH tunnel) to read the show's
// page and change its settings the way the panel does.
//   node tools/pi.mjs install [url]            copy pi/ to the Pi, run setup.sh there, restart the Pi
//   node tools/pi.mjs status                   the page (build, DMX, picture, dropped frames, decoders) and the Pi
//   node tools/pi.mjs set pic.turn=90 box=open  settings (numbers, true/false, null, JSON or words)
//   node tools/pi.mjs send '{"t":"welcome"}'   a message to the show, as the panel sends them
//   node tools/pi.mjs reload | shot <file.jpg> | url nbc|timecrow|<address> | audio jack|hdmi|usb | restart | ssh <command>
//   node tools/pi.mjs panel                    the show's own panel for the Pi, on this PC and on phones on its Wi-Fi
//                                              (port 8765), while this runs: it relays the panel's messages and
//                                              settings to the Pi's page and the page's state back
// PI_HOST picks the Pi (otp@otp-show.local); PI_CDP=http://127.0.0.1:<port> talks to a Chromium here instead, and
// PI_SITE serves the panel from another copy of the site (checks).
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = process.env.PI_HOST || 'otp@otp-show.local';
const PORT = 9333;
const SITE = process.env.PI_SITE || 'https://otp-corridor.mattbrownthewebsite.com';
const PI = join(dirname(fileURLToPath(import.meta.url)), '..', 'pi');
const SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=10'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [cmd = 'status', ...args] = process.argv.slice(2);
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function sh(c, { input, ok = false, show = false } = {}) {
  const r = spawnSync('ssh', [...SSH, HOST, c], { input, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', show ? 'inherit' : 'pipe', show ? 'inherit' : 'pipe'] });
  if (r.status !== 0 && !ok) throw new Error(`on the Pi: ${c} (exit ${r.status})\n${r.stderr ?? ''}`);
  return r.stdout ?? '';
}

// the Pi's Chromium through an SSH tunnel, and its show page
async function page() {
  const base = process.env.PI_CDP || `http://127.0.0.1:${PORT}`;
  const tunnel = process.env.PI_CDP ? { kill() {} } : spawn('ssh', [...SSH, '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `${PORT}:127.0.0.1:9222`, HOST], { stdio: 'ignore' });
  let list = null;
  for (let i = 0; i < 100 && !list; i++) {
    await sleep(200);
    try { const r = await fetch(`${base}/json/list`); if (r.ok) list = await r.json(); } catch { /* not yet */ }
  }
  if (!list) { tunnel.kill(); throw new Error('no Chromium on the Pi to talk to (is the show running?)'); }
  const target = list.find((t) => t.type === 'page' && /\/(show|nbc)\//.test(t.url) && !/\/panel\//.test(t.url)) ?? list.find((t) => t.type === 'page');
  if (!target) { tunnel.kill(); throw new Error('Chromium on the Pi has no page open'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const wait = new Map(), events = [];
  let id = 0;
  const on = [];
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); } else { events.push(m); on.forEach((f) => f(m)); if (events.length > 500) events.length = 0; } };
  ws.onclose = () => on.forEach((f) => f({ method: 'closed' }));
  await new Promise((r, x) => { ws.onopen = r; ws.onerror = () => x(new Error('remote debugging refused the connection')); });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.error || r.result?.exceptionDetails) throw new Error(r.error?.message ?? r.result.exceptionDetails.exception?.description ?? 'page error');
    return r.result?.result?.value;
  };
  return { target, send, run, events, on, close: () => { ws.close(); tunnel.kill(); } };
}

const value = (v) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v === 'null' ? null : /^[[{]/.test(v) ? JSON.parse(v) : v);

if (cmd === 'install') {
  if (!/^ok/.test(sh('sudo -n true && echo ok', { ok: true }))) throw new Error('sudo on the Pi asks for a password: the user Imager made needs passwordless sudo');
  // each file over SSH with Unix line ends (a checkout on Windows may carry CRLF, which bash will not run)
  sh('rm -rf ~/otp-setup && mkdir -p ~/otp-setup');
  for (const f of readdirSync(PI)) sh(`cat > ~/otp-setup/${f}`, { input: readFileSync(join(PI, f), 'utf8').replace(/\r\n/g, '\n') });
  sh(`bash ~/otp-setup/setup.sh ${args[0] ? q(args[0]) : ''}`, { show: true });
  sh('sudo systemctl reboot', { ok: true });
  console.log('the Pi restarts into the show');
} else if (cmd === 'ssh') {
  sh(args.join(' '), { show: true });
} else if (cmd === 'restart') {
  sh('sudo systemctl reboot', { ok: true });
} else if (cmd === 'url' || cmd === 'audio') {
  // the next Chromium start reads it: kiosk.sh starts Chromium again a few seconds after it closes
  const name = args[0];
  if (cmd === 'url') args[0] = { nbc: `${SITE}/nbc/?kiosk`, timecrow: `${SITE}/show/?kiosk` }[name] || name;
  // the portal decides what the Pi's page plays, so a named show is set there too, or the page would switch back
  if (cmd === 'url' && args[0] !== name) await fetch(`https://portal.projection5000.com/state?show=${name}`, { method: 'POST' }).catch(() => {});
  sh(`echo ${q(args[0])} > ~/otp/${cmd}`);
  if (cmd === 'url') sh(`pkill -o -f -- '--user-data-dir=.*otp/chromium'`, { ok: true });
  else sh('sudo systemctl reboot', { ok: true });
  console.log(cmd, args[0]);
} else if (cmd === 'panel') {
  await panel();
} else {
  const p = await page();
  try {
    if (cmd === 'status') {
      await p.send('Media.enable');
      const st = await p.run(`(async () => {
        const state = await new Promise((res) => {
          const b = new BroadcastChannel('otp-' + SHOW);
          b.onmessage = ({ data }) => { if (data.t === 'state') { b.close(); res(data); } };
          setTimeout(() => { b.close(); res(null); }, 2000);
        });
        const video = [...document.querySelectorAll('#pic video')].filter((v) => v.src).map((v) => {
          const q = v.getVideoPlaybackQuality();
          return { id: v.id, size: v.videoWidth + 'x' + v.videoHeight, at: +v.currentTime.toFixed(2), paused: v.paused, frames: q.totalVideoFrames, dropped: q.droppedVideoFrames };
        });
        const { view, ...rest } = state ?? {};
        return { url: location.href, build: BUILD, window: innerWidth + 'x' + innerHeight + ' @' + devicePixelRatio, state: rest, video,
          cfg: { pic: cfg.pic, box: cfg.box, port: cfg.port, master: cfg.master, music: cfg.music, line: cfg.line, sfx: cfg.sfx } };
      })()`);
      await sleep(500);
      // each clip's decoder: the Pi 4 decodes two clips at once in hardware, a third falls to the CPU (FFmpegVideoDecoder)
      const players = {};
      for (const e of p.events) if (e.method === 'Media.playerPropertiesChanged') for (const { name, value } of e.params.properties)
        if (name === 'kVideoDecoderName' || name === 'kIsPlatformVideoDecoder') (players[e.params.playerId] ??= {})[name === 'kVideoDecoderName' ? 'decoder' : 'hardware'] = value;
      console.log(JSON.stringify({ ...st, decoders: Object.values(players) }, null, 1));
      if (!process.env.PI_CDP) console.log(sh(`vcgencmd measure_temp; vcgencmd get_throttled; uptime; free -m | sed -n 1,2p; top -bn1 -o %CPU | sed -n 7,12p`, { ok: true }));
    } else if (cmd === 'set') {
      const pairs = args.map((a) => { const i = a.indexOf('='); return [a.slice(0, i), value(a.slice(i + 1))]; });
      const now = await p.run(`(() => { ${pairs.map(([k, v]) => `set(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(' ')}
        const b = new BroadcastChannel('otp-' + SHOW); b.postMessage({ t: 'cfg' }); ${pairs.some(([k]) => /^(box|port)\b/.test(k)) ? "b.postMessage({ t: 'connect' });" : ''} b.close();
        return Object.fromEntries(${JSON.stringify(pairs.map(([k]) => k))}.map((k) => [k, k.split('.').reduce((o, x) => o[x], cfg)])); })()`);
      console.log(now);
    } else if (cmd === 'send') {
      await p.run(`(() => { const b = new BroadcastChannel('otp-' + SHOW); b.postMessage(${args[0]}); b.close(); })()`);
      console.log('sent', args[0]);
    } else if (cmd === 'run') { // a page expression (a promise is awaited), for measuring on the Pi
      console.log(JSON.stringify(await p.run(args[0]), null, 1));
    } else if (cmd === 'reload') {
      await p.send('Page.reload', { ignoreCache: false });
      console.log('reloaded');
    } else if (cmd === 'shot') {
      const r = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
      writeFileSync(args[0] || 'pi-shot.jpg', Buffer.from(r.result.data, 'base64'));
      console.log('saved', args[0] || 'pi-shot.jpg');
    } else throw new Error('unknown command ' + cmd);
  } finally { p.close(); }
}

// The show's panel talks to its projector over a BroadcastChannel and shares settings in localStorage, both inside one
// browser. For the Pi's page this serves the panel (the live site's own) with both replaced: its channel goes through
// this relay (posts in, server-sent events out) and a setting it saves is saved on the Pi too, then applied there
// ({t: 'cfg'}). The Pi's settings seed the panel each time it opens.
async function panel() {
  const clients = new Set();
  let p = null, chain = Promise.resolve();
  const toPi = (f) => (chain = chain.then(f).catch((e) => console.error('to the Pi:', e.message)));
  async function connect() {
    for (;;) {
      try {
        p = await page();
        await p.send('Runtime.addBinding', { name: '__panelOut' });
        // the page's state to the panel, from each page the Pi loads (a new build reloads it)
        const relay = `if (!window.__relay) { window.__relay = new BroadcastChannel('otp-' + location.pathname.split('/')[1]);
          __relay.onmessage = (e) => { if (window.__panelOut) __panelOut(JSON.stringify(e.data)); }; }`;
        await p.send('Page.addScriptToEvaluateOnNewDocument', { source: relay });
        await p.run(relay + '; true');
        const closed = new Promise((r) => p.on.push((m) => {
          if (m.method === 'Runtime.bindingCalled' && m.params.name === '__panelOut') for (const c of clients) c.write(`data: ${m.params.payload}\n\n`);
          if (m.method === 'closed') r();
        }));
        console.log('the Pi\'s page:', p.target.url);
        await closed;
        console.log('lost the Pi; again in 5 s');
      } catch (e) { console.log(e.message, '(again in 5 s)'); }
      p = null;
      await sleep(5000);
    }
  }
  connect();
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      const show = path.split('/')[1];
      if (req.method === 'GET' && /^\/(show|nbc)\/panel\/$/.test(path)) {
        if (!p) { res.writeHead(503, { 'content-type': 'text/plain' }); res.end('the Pi is not reachable yet: try again in a few seconds'); return; }
        const saved = await p.run(`localStorage.getItem('otp-show')`);
        const html = await (await fetch(SITE + path)).text();
        const shim = `<script>(() => {
  const NAME = 'otp-${show}', Real = window.BroadcastChannel, chans = new Set();
  let chain = Promise.resolve();
  const out = (body) => { chain = chain.then(() => fetch('/relay', { method: 'POST', body: JSON.stringify(body) })).catch(() => {}); };
  new EventSource('/relay').onmessage = (e) => { const data = JSON.parse(e.data); for (const c of chans) c.dispatchEvent(new MessageEvent('message', { data })); };
  window.BroadcastChannel = class extends EventTarget {
    constructor(name) { super(); if (name !== NAME) return new Real(name); chans.add(this); }
    set onmessage(f) { if (this.f) this.removeEventListener('message', this.f); this.f = f; if (f) this.addEventListener('message', f); }
    get onmessage() { return this.f ?? null; }
    postMessage(data) { out({ post: data }); }
    close() { chans.delete(this); }
  };
  const put = Storage.prototype.setItem;
  ${saved ? `put.call(localStorage, 'otp-show', ${JSON.stringify(saved)});` : `localStorage.removeItem('otp-show');`}
  Storage.prototype.setItem = function (k, v) { put.call(this, k, v); if (this === localStorage && k === 'otp-show') out({ cfg: v }); };
  navigator.serviceWorker && (navigator.serviceWorker.register = () => Promise.reject(new Error('relay')));
})();</script>`;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(html.replace(/<head>/i, (h) => h + shim));
      } else if (path === '/relay' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': relay\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
      } else if (path === '/relay' && req.method === 'POST') {
        let body = '';
        for await (const c of req) body += c;
        const m = JSON.parse(body);
        if (p) toPi(() => p.run(m.cfg !== undefined
          ? `(() => { localStorage.setItem('otp-show', ${JSON.stringify(m.cfg)}); __relay.postMessage({ t: 'cfg' }); return true; })()`
          : `(() => { __relay.postMessage(${JSON.stringify(m.post)}); return true; })()`));
        res.writeHead(p ? 204 : 503);
        res.end();
      } else if (path === '/') {
        res.writeHead(302, { location: '/nbc/panel/' });
        res.end();
      } else { res.writeHead(404); res.end(); }
    } catch (e) { res.writeHead(500, { 'content-type': 'text/plain' }); res.end(e.message); }
  });
  const port = Number(process.env.PANEL_PORT || 8765);
  await new Promise((r) => server.listen(port, '0.0.0.0', r));
  const lan = Object.values(networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address);
  console.log(`the panel: http://localhost:${port}/nbc/panel/ (the tunnel show: /show/panel/)` + lan.map((a) => `, http://${a}:${port}/nbc/panel/`).join(''));
}
