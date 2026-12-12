// Checks Matt's phone settings end to end without the real Pi (12 Dec 2026, portal.projection5000.com): runs the portal
// Worker (portal/worker.js) under `wrangler dev` with a fresh Durable Object and checks its API (only known settings,
// each kept in its range); then opens the tunnel show's kiosk (site/public, as the Pi runs it) in headless Chrome on
// the GPU, pointed at that portal with ?portal=, and checks that it reports its settings, takes the phone's changes
// within seconds (only the ones it has not taken), keeps them through a reload (from a save of an older version too),
// resets all but the picture, plays only the effects the phone allows, and follows a switch to the NBC show with its
// settings. Last it opens the phone page in a phone-sized window, checks it shows the Pi's settings, presses a button
// there and saves a screenshot. Run after `python site/make_site.py`:
//   node D:/OpenThePortal/promo/tools/gpulock.mjs node D:/OpenThePortal/property/tools/portal-check.mjs [shot.png]
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, '..', 'site', 'public');
const TOML = join(HERE, '..', 'portal', 'wrangler.toml');
const SHOT = process.argv[2] || join(tmpdir(), 'portal-phone.png');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg' };
const BUILD = readFileSync(join(PUBLIC, 'show', 'sw.js'), 'utf8').match(/otp-show-(\d{8}-\d{6})/)[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
const free = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

// the site, as the other checks serve it
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(PUBLIC, path));
  if (!file.startsWith(normalize(PUBLIC)) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;

// the portal, on this PC with a Durable Object of its own
const pport = await free(), P = `http://127.0.0.1:${pport}`;
const persist = mkdtempSync(join(tmpdir(), 'portal-check-do-'));
let wlog = '';
const wrangler = spawn('npx', ['wrangler', 'dev', '--config', TOML, '--port', String(pport), '--ip', '127.0.0.1', '--persist-to', persist,
  '--local-upstream', `127.0.0.1:${pport}`, '--show-interactive-dev-session=false'], { shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
wrangler.stdout.on('data', (d) => { wlog += d; });
wrangler.stderr.on('data', (d) => { wlog += d; });
const api = async (path, body) => {
  // never a redirect: the live portal is not this check's (the Worker sends http:// on its own name to https)
  const r = await fetch(P + path, body === undefined ? { cache: 'no-store', redirect: 'error' } : { method: 'POST', redirect: 'error', body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: r.status, j: await r.json().catch(() => null) };
};
const state = async () => (await api('/state')).j;
const within = async (fn, s) => { for (let i = 0; i < s * 4; i++) { if (await fn().catch(() => false)) return true; await sleep(250); } return false; };

// the box: an ENTTEC Pro that answers "get parameters" (as in kiosk-check.mjs)
const FAKE = `(() => {
  class Port extends EventTarget {
    getInfo() { return { usbVendorId: 0x0403, usbProductId: 0x6001 }; }
    async open() {
      let ctl;
      this.readable = new ReadableStream({ start(c) { ctl = c; } });
      this.writable = new WritableStream({ write(chunk) { const b = new Uint8Array(chunk); if (b[0] === 0x7e && b[1] === 3) ctl.enqueue(new Uint8Array([0x7e, 3, 5, 0, 1, 1, 9, 1, 40, 0xe7])); } });
    }
    async close() {}
    async setSignals() {}
  }
  const port = new Port(), serial = new EventTarget();
  serial.getPorts = async () => [port];
  serial.requestPort = async () => port;
  Object.defineProperty(Navigator.prototype, 'serial', { get: () => serial, configurable: true });
})();`;
// a save from before 12 Dec (version 3), quiet: no calls or effects of its own while the check runs
const QUIET = `if (!localStorage.getItem('otp-show')) localStorage.setItem('otp-show', JSON.stringify({ v: 3, auto: false, calls: false, leadIns: false, pic: { size: 1, x: 0, y: 0, mirror: false, turn: 0 } }));`;

const profile = mkdtempSync(join(tmpdir(), 'portal-check-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--window-size=1280,720',
  '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });
let ws = null, nextId = 0;
const waiting = new Map(), listeners = [];
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  waiting.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});

async function openPage(url, browserContextId, phone = false) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const errors = [];
  listeners.push((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  if (phone) await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
  else await send('Page.addScriptToEvaluateOnNewDocument', { source: QUIET + FAKE }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (cond, s) => { for (let i = 0; i < s * 4; i++) { if (await run(cond).catch(() => false)) return true; await sleep(250); } return false; };
  return { run, until, errors, sessionId, front: () => send('Page.bringToFront', {}, sessionId), reload: () => send('Page.reload', {}, sessionId) };
}

let code = 0;
try {
  // ---------------------------------------------------------------- the portal's API
  if (!(await within(async () => (await fetch(P + '/state', { redirect: 'error' })).ok, 120))) throw new Error('wrangler dev did not start:\n' + wlog.slice(-3000));
  let s = await state();
  check(s.rev === 0 && s.reset === 0 && s.show === 'nbc' && s.pi === null && !Object.keys(s.changes).length, `a fresh portal: NBC, no changes, no Pi (${JSON.stringify(s)})`);
  let r = await api('/set', { master: 0.834, ember: 0.9, every: 3.4, 'pic.turn': 45, musicOut: 'X', 'color.opti.0': '#FF0000', 'moments.crow': false, boo: 'no', nope: 1 });
  const ch = r.j?.changes ?? {};
  check(r.status === 200 && r.j.rev === 1 && ch.master?.join() === '0.83,1' && ch.ember?.join() === '0.5,1' && ch.every?.join() === '3,1'
    && ch['color.opti.0']?.join() === '#ff0000,1' && ch['moments.crow']?.join() === 'false,1' && Object.keys(ch).length === 5,
  `a change keeps known settings only, each on its step within its range (${JSON.stringify(ch)})`);
  r = await api('/set', '{"__proto__": 1, "constructor": 0.5, "toString": true, "hasOwnProperty": "#ffffff"}');
  check(r.status === 400 && (await state()).rev === 1, `names from Object's prototype are not settings (${r.status})`);
  r = await api('/set', 'not json');
  check(r.status === 400, `a body that is not JSON changes nothing (${r.status})`);
  const huge = new TextEncoder().encode(JSON.stringify({ master: 0.5, pad: 'x'.repeat(20000) }));
  r = await fetch(P + '/set', { method: 'POST', redirect: 'error', duplex: 'half', body: new ReadableStream({ start(c) { c.enqueue(huge); c.close(); } }) });
  check(r.status === 400 && (await state()).rev === 1, `a body over 16 KB changes nothing, though it does not say its length (${r.status})`);
  check((await fetch(P + '/set', { redirect: 'error' })).status === 405 && (await fetch(P + '/reset', { redirect: 'error' })).status === 405, 'a GET of /set or /reset changes nothing');
  await api('/set', { 'pic.size': 1.2 });
  r = await api('/reset', {});
  check(r.j?.rev === 3 && r.j.reset === 3 && JSON.stringify(r.j.changes) === '{"pic.size":[1.2,2]}', `RESET clears the changes but the picture's, and marks the revision (${JSON.stringify(r.j)})`);
  r = await api('/state?on=timecrow', { build: 'test', rev: 2, cfg: { master: 2, ember: 0.1, 'pic.turn': 90, nope: 3, musicOut: 'Q' } });
  check(r.j?.playing === 'timecrow' && r.j.age < 1000 && JSON.stringify(r.j.pi) === JSON.stringify({ build: 'test', rev: 2, cfg: { master: 1, ember: 0.1, 'pic.turn': 90 } }),
    `the Pi's report is kept, known settings only, each checked (${JSON.stringify(r.j?.pi)})`);
  await fetch(P + '/state?on=nbc', { redirect: 'error' });
  check((await state()).playing === 'nbc', 'a Pi on a build from before 12 Dec (GET ?on=) still reports what it plays');
  await api('/state?show=timecrow', {});
  check((await state()).show === 'timecrow', 'a show button picks the show');
  await api('/state?show=constructor', {});
  await fetch(P + '/state?on=toString', { redirect: 'error' });
  s = await state();
  check(s.show === 'timecrow' && s.playing === 'nbc', `names from Object's prototype are not shows (${s.show}, ${s.playing})`);

  // ---------------------------------------------------------------- the kiosk takes the phone's settings
  let port = null;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { /* not yet */ }
  }
  if (!port) throw new Error('Chrome did not open its debugging port');
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(webSocketDebuggerUrl);
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { const { resolve, reject } = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); }
    else for (const l of listeners) l(msg);
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const started = 'otp && document.getElementById("gate").hidden && !document.getElementById("idle").paused';
  const browser = (await send('Target.createBrowserContext')).browserContextId;
  const k = await openPage(`${site}/show/?kiosk&portal=${encodeURIComponent(P)}`, browser);
  await k.front();
  check(await k.until(started, 40), 'the kiosk starts by itself');
  const spec = await k.run('JSON.stringify(SPEC)');
  check(await within(async () => { const p = (await state()).pi; return p?.build === BUILD && p.rev === 3 && Object.keys(p.cfg).length === Object.keys(JSON.parse(spec)).length; }, 10),
    `it reports its build and every setting the phone changes (${JSON.stringify((await state()).pi)?.slice(0, 160)})`);
  check(await k.run(`localStorage.getItem('otp-portal') === '3' && cfg.pic.size === 1.2 && cfg.ember === DEFAULTS.ember && cfg.every === DEFAULTS.every && cfg.musicOut === DEFAULTS.musicOut`),
    'on its first answer it takes the RESET made before it came (every setting but the picture at its default), and the picture change made before it');

  // (the RESET above turned AUTO and his calls back on: off again, so nothing plays over the light checks)
  const want = { ember: 0.2, master: 0.9, 'pic.turn': 90, musicOut: 'L', every: 5, 'moments.crow': false, 'color.opti.2': '#00ff00', auto: false, calls: false, leadIns: false };
  const rev1 = (await api('/set', want)).j.rev, t0 = Date.now();
  const took = await k.until(`cfg.ember === 0.2 && cfg.master === 0.9 && cfg.pic.turn === 90 && cfg.musicOut === 'L' && cfg.every === 5 && cfg.moments.crow === false && cfg.color.opti[2] === '#00ff00'`, 8);
  check(took, `it takes the phone's changes within seconds (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  const pic = await k.run(`[getComputedStyle(document.documentElement).getPropertyValue('--turn').trim(), document.body.classList.contains('turned')]`);
  check(pic[0] === '90deg' && pic[1], `the picture turns (${pic})`);
  const floor = await k.run(`(async () => { let lo = 255; for (let i = 0; i < 40; i++) { lo = Math.min(lo, ...[1, 11, 21, 31, 41, 51].map((a) => otp.universe[a + 2])); await new Promise((r) => setTimeout(r, 50)); } return lo; })()`);
  check(Math.abs(floor - Math.round(255 * 0.2 * 0.9)) <= 1, `the lights follow: the Optis rest at FLOOR times MASTER (${floor}, ${Math.round(255 * 0.18)} wanted)`);
  check(await within(async () => { const p = (await state()).pi; return p.rev === rev1 && p.cfg.ember === 0.2 && p.cfg['pic.turn'] === 90; }, 8), 'its next report says it took them');
  check(await k.run(`JSON.parse(localStorage.getItem('otp-show')).v === 4 && localStorage.getItem('otp-portal') === '${rev1}'`), 'it saves them with this version and the revision it took');
  check(await k.run(`(() => { const s = JSON.parse(localStorage.getItem('otp-show')); return s.par === undefined && s.opti === undefined && s.auto === false; })()`),
    'it writes only the changes into its save, so what it never saved (the fixtures) keeps following the defaults');

  // a change made on the Pi itself (the panel over SSH) stays until the phone changes that same setting
  await k.run(`(() => { set('master', 0.5); const b = new BroadcastChannel('otp-show'); b.postMessage({ t: 'cfg' }); b.close(); return true; })()`);
  await api('/set', { ember: 0.25 });
  check(await k.until('cfg.ember === 0.25', 8) && (await k.run('cfg.master')) === 0.5, `it takes only the changes it has not taken (master ${await k.run('cfg.master')})`);

  // a reload (a new build, a power cut) keeps them, though the first save was from an older version
  await k.reload();
  await sleep(1500);
  check(await k.until(started, 40), 'after a reload it starts again');
  const kept = await k.run(`[cfg.ember, cfg.master, cfg.musicOut, cfg.every, cfg.pic.turn, cfg.moments.crow].join()`);
  check(kept === '0.25,0.5,L,5,90,false', `a reload keeps them (${kept})`);

  // RESET: all but the picture back to the defaults
  await api('/reset', {});
  const back = await k.until(`cfg.ember === DEFAULTS.ember && cfg.master === DEFAULTS.master && cfg.musicOut === DEFAULTS.musicOut && cfg.every === DEFAULTS.every && cfg.moments.crow === true && cfg.color.opti[2] === DEFAULTS.color.opti[2] && cfg.auto === true`, 8);
  check(back && (await k.run('cfg.pic.turn')) === 90, `RESET puts every setting but the picture back (turn ${await k.run('cfg.pic.turn')})`);

  // AUTO plays only what the phone allows
  await api('/set', { auto: true, every: 1, leadIns: false, calls: false, 'moments.thunder': false, 'moments.sleigh': false, 'moments.laugh': false, 'moments.crow': false, 'moments.ghost': false });
  await k.until('cfg.every === 1 && cfg.calls === false', 8);
  await k.until('!otp.line().ln', 30); // a call RESET let in may still be on
  const first = (await k.until('otp.moment() !== null', 45)) ? await k.run('otp.moment()') : null;
  check(first === 'knock', `AUTO plays only the effects the phone allows (${first})`);
  await api('/set', { 'moments.knock': false });
  await k.until('cfg.moments.knock === false && otp.moment() === null', 40);
  let any = null;
  for (let i = 0; i < 60 && !any; i++) { any = await k.run('otp.moment()'); await sleep(250); }
  check(any === null, `with every effect off AUTO plays none (${any})`);

  // the phone switches the show: the NBC show comes up with the same settings
  await api('/state?show=nbc', {});
  const nbc = await k.until(`location.pathname === '/nbc/' && (${started})`, 40);
  check(nbc && (await k.run(`location.search.includes('portal=') && cfg.pic.turn === 90 && cfg.moments.knock === false && cfg.every === 1`)), 'a switch to the NBC show keeps the settings');
  check(await within(async () => (await state()).playing === 'nbc', 10), 'the NBC show reports to the portal too');

  // ---------------------------------------------------------------- the phone page
  const ph = await openPage(P + '/', await send('Target.createBrowserContext').then((x) => x.browserContextId), true);
  check(await ph.until(`!document.getElementById('settings').hidden && document.getElementById('st').textContent === 'PLAYING: NBC SHOW'`, 15), `the phone page shows the Pi's settings (${await ph.run(`document.getElementById('st').textContent`)})`);
  const same = await ph.run(`JSON.stringify(Object.keys(SPEC).sort().map((k) => [k, SPEC[k]]))`) === JSON.stringify(Object.keys(JSON.parse(spec)).sort().map((key) => [key, JSON.parse(spec)[key]]));
  check(same, 'the portal and the show check the same settings the same way (SPEC)');
  const shown = await ph.run(`[document.getElementById('c-ember').value, document.getElementById('c-every').value, document.querySelectorAll('[data-show].on').length].join()`);
  const wanted = (await k.run('DEFAULTS.ember')) + ',1,1'; // EVERY 1 from the AUTO check above
  check(shown === wanted, `its controls show what the Pi runs (${shown}, ${wanted} wanted)`);
  await ph.run(`(() => { const lab = [...document.querySelectorAll('.lab')].find((l) => l.textContent === 'BOO FLASH'); [...lab.parentElement.querySelectorAll('button')].find((b) => b.textContent === 'OFF').click(); return true; })()`);
  check(await k.until('cfg.boo === false', 10), 'a button there reaches the Pi');
  check(await ph.until(`document.getElementById('st').textContent === 'PLAYING: NBC SHOW'`, 12), 'and the page sees the Pi took it');
  // a finger resting on a fader: Safari sends no input while it does not move, and the fader must not jump back under it
  await ph.run(`(() => { const i = document.getElementById('c-master'); i.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); i.value = 0.4; return true; })()`);
  await sleep(5000);
  check(await ph.run(`document.getElementById('c-master').value`) === '0.4', 'a fader under a resting finger keeps its place through the page polls');
  await ph.run(`(() => { const i = document.getElementById('c-master'); i.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  check(await k.until('cfg.master === 0.4', 10), 'and lifting the finger sends it');
  const { cssContentSize: { height } } = await send('Page.getLayoutMetrics', {}, ph.sessionId);
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 390, height, scale: 1 } }, ph.sessionId);
  writeFileSync(SHOT, Buffer.from(data, 'base64'));
  console.log('phone page:', SHOT);
  check(!k.errors.length && !ph.errors.length, `no page errors (${[...k.errors, ...ph.errors].join(' | ')})`);
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  ws?.close();
  chrome.kill();
  server.close();
  spawnSync('taskkill', ['/PID', String(wrangler.pid), '/T', '/F']);
  await sleep(500);
  for (const d of [profile, persist]) try { rmSync(d, { recursive: true, force: true }); } catch { /* Chrome may still hold it */ }
}
console.log(fails.length ? `${fails.length} FAILED` : 'all passed');
process.exit(code || (fails.length ? 1 : 0));
