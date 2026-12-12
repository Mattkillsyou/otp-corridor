// Checks the show's kiosk mode (?kiosk), the way the Raspberry Pi by the tunnel runs it (pi/): Chromium with the
// autoplay flag and no one at it. Serves site/public, can serve it as a second build (the same files under a new
// stamp) and can fail the clips; opens it in headless Chrome on the GPU with a fake DMX box. The page starts by itself
// with no buttons or pointer and no panel; it tries again when its clips will not load; it takes new settings over its
// channel; and it moves onto a new build by itself, reloading in the dark after a run of the chase. Run after
// `python site/make_site.py`:
//   node D:/OpenThePortal/promo/tools/gpulock.mjs node D:/OpenThePortal/property/tools/kiosk-check.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'public');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg' };
const A = readFileSync(join(PUBLIC, 'nbc', 'sw.js'), 'utf8').match(/otp-nbc-(\d{8}-\d{6})/)[1];
const B = A.replace(/\d{6}$/, (s) => String((Number(s) + 1) % 1e6).padStart(6, '0'));
let build = A, failMedia = false;
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (failMedia && path.startsWith('/media/')) { res.writeHead(404); res.end(); return; }
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(PUBLIC, path.replaceAll(build, A)));
  if (!file.startsWith(normalize(PUBLIC)) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  let body = readFileSync(file);
  if (/\.(html|js)$/.test(file)) body = body.toString('utf8').replaceAll(A, build);
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;

// the box: an ENTTEC Pro that answers "get parameters"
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
const QUIET = `if (!localStorage.getItem('otp-show')) localStorage.setItem('otp-show', JSON.stringify({ auto: false, every: 20, calls: false, leadIns: false }));`;
// what the page was doing as it unloaded (kept for the next load)
const LEAVING = `addEventListener('pagehide', () => { try { const l = otp.line();
  sessionStorage.setItem('left', JSON.stringify({ build: BUILD, gap: otp.inGap(), ph: +otp.phase().toFixed(2), ln: !!l.ln, pend: !!l.pend, mo: otp.moment() })); } catch { } });`;

const profile = mkdtempSync(join(tmpdir(), 'show-check-kiosk-'));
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

async function openPage(url, browserContextId) {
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: QUIET + FAKE + LEAVING }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  // waits for cond (an expression) to hold, through reloads
  const until = async (cond, s) => {
    for (let i = 0; i < s * 4; i++) { if (await run(cond).catch(() => false)) return true; await sleep(250); }
    return false;
  };
  return { run, until, errors, front: () => send('Page.bringToFront', {}, sessionId) };
}

let code = 0;
try {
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
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const ctx = async () => (await send('Target.createBrowserContext')).browserContextId;
  const started = 'otp && document.getElementById("gate").hidden && !document.getElementById("idle").paused';

  // a first boot with the clips out of reach: it waits, then starts by itself once they load
  failMedia = true;
  const k = await openPage(`${site}/nbc/?kiosk`, await ctx());
  await k.front();
  check(await k.until(`document.getElementById('go').textContent === 'NO MEDIA'`, 10) && !(await k.run(started)), 'no clips: it waits (NO MEDIA, nothing on show)');
  failMedia = false;
  check(await k.until(started, 30), 'once the clips load it starts by itself, with no click');
  const ui = await k.run(`({ cls: document.body.className, tools: getComputedStyle(document.getElementById('tools')).display, cursor: getComputedStyle(document.body).cursor,
    btn: getComputedStyle(document.getElementById('go')).visibility })`);
  check(/\bkiosk\b/.test(ui.cls) && /\bfull\b/.test(ui.cls) && ui.tools === 'none' && ui.cursor === 'none' && ui.btn === 'hidden', `no buttons, no pointer (${JSON.stringify(ui)})`);
  const targets = (await send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page');
  check(!targets.some((t) => /\/panel\//.test(t.url)), 'it opens no panel');

  // settings over its own channel, as tools/pi.mjs sends them
  const turn = await k.run(`(async () => { set('pic.turn', 90); const b = new BroadcastChannel('otp-nbc'); b.postMessage({ t: 'cfg' }); b.close();
    await new Promise((r) => setTimeout(r, 300)); return [getComputedStyle(document.documentElement).getPropertyValue('--turn').trim(), document.body.classList.contains('turned')]; })()`);
  check(turn[0] === '90deg' && turn[1], `new settings over the channel take effect (turn ${turn})`);
  await k.run(`(() => { set('pic.turn', 0); const b = new BroadcastChannel('otp-nbc'); b.postMessage({ t: 'cfg' }); b.close(); return true; })()`);

  // its worker takes over (if that comes after the start, the page reloads once in the dark: a run of the chase later)
  check(await k.until('!!navigator.serviceWorker.controller', 20), 'its worker takes over the page');
  await sleep(13000);
  check(await k.until(started, 20), 'still on show');

  // a new build: the worker's update check finds it, and the page moves onto it by itself
  build = B;
  await k.run('window.__mark = 1; navigator.serviceWorker.getRegistration().then((r) => r.update()).then(() => true)');
  const moved = await k.until(`BUILD === ${JSON.stringify(B)} && (${started})`, 60);
  const left2 = JSON.parse((await k.run(`sessionStorage.getItem('left')`)) || 'null');
  // the reload starts in the gap after the portal's flare; with no dark between runs (12 Dec) the page may still be going
  // a moment into the next run as it unloads
  check(moved && left2?.build === A && (left2.gap || left2.ph < 0.15) && !left2.ln && !left2.pend && !left2.mo, `a new build reaches it by itself, reloading at the end of a run (${A} to ${await k.run('BUILD')}, ${JSON.stringify(left2)})`);
  const keys = await k.run('caches.keys()');
  check(keys.includes(`otp-nbc-${B}`) && !keys.includes(`otp-nbc-${A}`), `the old build's cache is gone (${keys})`);

  // the tunnel show's kiosk starts by itself too
  build = A;
  const t = await openPage(`${site}/show/?kiosk`, await ctx());
  await t.front();
  check(await t.until(started, 30), 'the tunnel show (/show/?kiosk) starts by itself');
  check(!k.errors.length && !t.errors.length, `no page errors (${[...k.errors, ...t.errors].join(' | ')})`);
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  ws?.close();
  chrome.kill();
  server.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold it */ }
}
console.log(fails.length ? `${fails.length} FAILED` : 'all passed');
process.exit(code || (fails.length ? 1 : 0));
