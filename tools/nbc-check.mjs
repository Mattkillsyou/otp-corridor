// Checks the NBC show (/nbc/ and /nbc/panel/), the tunnel show's copy with OTP's doorway film in Timecrow's place and
// a voice actor's lines: serves site/public, opens it in headless Chrome on the GPU with a fake DMX box and checks what
// differs from the tunnel show. The film plays on a loop and never jumps; the voice is sound alone (a call, a lead-in
// and the welcome once the recording is in, and until then the mat starts nothing); the lights run; the panel, the
// channel and the offline worker are its own. Everything else is the tunnel show's code, which show-check.mjs checks.
// Run after `python site/make_site.py`:
//   node D:/OpenThePortal/promo/tools/gpulock.mjs node D:/OpenThePortal/property/tools/nbc-check.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'public');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(PUBLIC, path));
  if (!file.startsWith(normalize(PUBLIC)) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;

// the box: an ENTTEC Pro that answers "get parameters" and records every packet
const FAKE = `(() => {
  const writes = [];
  class Port extends EventTarget {
    getInfo() { return { usbVendorId: 0x0403, usbProductId: 0x6001 }; }
    async open() {
      let ctl;
      this.readable = new ReadableStream({ start(c) { ctl = c; } });
      this.writable = new WritableStream({ write(chunk) {
        const b = new Uint8Array(chunk);
        writes.push({ t: performance.now(), b });
        if (writes.length > 6000) writes.splice(0, 3000);
        if (b[0] === 0x7e && b[1] === 3) ctl.enqueue(new Uint8Array([0x7e, 3, 5, 0, 1, 1, 9, 1, 40, 0xe7]));
      } });
    }
    async close() {}
    async setSignals() {}
  }
  const port = new Port(), serial = new EventTarget();
  serial.getPorts = async () => [port];
  serial.requestPort = async () => port;
  Object.defineProperty(Navigator.prototype, 'serial', { get: () => serial, configurable: true });
  window.__fake = { writes };
})();`;
const QUIET = `if (!localStorage.getItem('otp-show')) localStorage.setItem('otp-show', JSON.stringify({ auto: false, every: 20, calls: false, leadIns: false }));`;
// the doorway film's position every 50 ms, and any step that is not the time that passed (folded round the loop)
const FILM = `window.__film = []; clearInterval(window.__filmId); window.__filmId = setInterval(() => {
  const v = document.getElementById('idle'); __film.push([performance.now() / 1000, v.currentTime, v.paused]); }, 50); true`;
const JUMPS = `(() => { const D = 275 / 24, f = __film, jumps = []; let wraps = 0;
  const fold = (x) => ((((x + D / 2) % D) + D) % D) - D / 2;
  for (let i = 1; i < f.length; i++) {
    const dw = f[i][0] - f[i - 1][0], df = f[i][1] - f[i - 1][1];
    if (df < -D / 2 || Math.floor(f[i][1] / D) > Math.floor(f[i - 1][1] / D)) wraps++; // round again: a plain loop or run on
    if (Math.abs(fold(df - dw)) > 0.25) jumps.push([+(f[i][0] - f[0][0]).toFixed(2), +f[i - 1][1].toFixed(2), +f[i][1].toFixed(2)]);
  }
  return { n: f.length, s: +(f.at(-1)[0] - f[0][0]).toFixed(1), wraps, jumps: jumps.slice(0, 4), paused: f.filter((x) => x[2]).length }; })()`;
// the box's frames every 20 ms: the Opti dimmers (4-ch at 1, 11 ... 51) and the pars' brightest colour
const REC = `window.__rec = []; window.__recT0 = performance.now(); clearInterval(window.__recId);
  window.__recId = setInterval(() => { const w = __fake.writes.findLast((x) => x.b.length === 518); if (!w) return;
    const f = [0, ...w.b.slice(5, 517)];
    __rec.push({ t: (performance.now() - __recT0) / 1000, o: [1, 11, 21, 31, 41, 51].map((a) => f[a + 3]),
      p: Math.max(...[101, 111, 121, 131, 141, 151, 161].map((a) => Math.max(f[a], f[a + 1], f[a + 2]))) }); }, 20); true`;

const profile = mkdtempSync(join(tmpdir(), 'show-check-nbc-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--window-size=1280,900', 'about:blank',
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

async function openPage(url, prefix = '') {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const errors = [];
  listeners.push((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: prefix + FAKE }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  const run = async (expression, gesture = false) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: gesture }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; i < 100; i++) { await sleep(100); if (await run('document.readyState === "complete"').catch(() => false)) break; }
  const key = async (k) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, text: k, code: 'Key' + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }, sessionId);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: 'Key' + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }, sessionId);
  };
  return { run, key, errors, front: () => send('Page.bringToFront', {}, sessionId) };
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

  // the tunnel show's panel first, so its offline worker is in too: the two must not take each other's files away
  const tc = await openPage(`${site}/show/panel/`);
  const nbc = await openPage(`${site}/nbc/`, QUIET);
  await nbc.front();
  await sleep(2500);
  const A = await nbc.run('({ take: AUDIO.take?.[0] ?? null, lines: AUDIO.lines, moments: AUDIO.moments.map(([id]) => id), build: BUILD })');
  const calls = A.lines.filter(([id]) => !A.moments.includes(id)), leadIns = A.lines.filter(([id]) => A.moments.includes(id));
  console.log(`voice: ${A.take ? `welcome ${A.take} s` : 'no welcome'}, calls ${calls.map(([id]) => id).join() || 'none'}, lead-ins ${leadIns.map(([id]) => id).join() || 'none'}`);
  check(await nbc.run(`document.title === 'NBC Show' && document.querySelector('.wordmark').textContent === 'NBC SHOW' && document.body.classList.contains('nbc')
    && ['say', 'take'].every((id) => getComputedStyle(document.getElementById(id)).display === 'none')`), 'the NBC show, its voice kept out of the picture');
  check(await nbc.run('__fake.writes.filter((w) => w.b.length === 518).length > 20'), 'the box gets frames before START');
  await nbc.run(`document.getElementById('go').click()`, true);
  await sleep(1500);
  const film = await nbc.run(`(() => { const v = document.getElementById('idle'); return { paused: v.paused, seamless: v.dataset.seamless, d: String(v.duration), w: v.videoWidth, h: v.videoHeight }; })()`);
  check(!film.paused && film.seamless === '1' && film.w === 1018 && film.h === 1920, `START plays the doorway film, fed round after round (${JSON.stringify(film)})`);
  await nbc.run(FILM);
  await sleep(13000);
  let j = await nbc.run(JUMPS);
  check(j.wraps >= 1 && !j.jumps.length && !j.paused, `the film goes round its loop without a jump (${JSON.stringify(j)})`);

  const state = () => nbc.run(`new Promise((r) => { const b = new BroadcastChannel('otp-nbc'); b.onmessage = (e) => { if (e.data.t === 'state') { b.close(); r(e.data); } }; })`);
  const post = (m) => nbc.run(`(() => { const b = new BroadcastChannel('otp-nbc'); b.postMessage(${JSON.stringify(m)}); b.close(); return true; })()`);
  await nbc.run(FILM);
  if (!A.take) {
    await nbc.key('a');
    await sleep(800);
    const s = await state();
    check(!s.busy && s.count === 0, `no recording yet: the mat starts no welcome (${s.busy ? 'WELCOME' : 'running'}, ${s.count})`);
  } else {
    await nbc.run(REC);
    await nbc.key('a');
    await sleep(600);
    const s = await state();
    check(s.busy && s.count === 1 && await nbc.run(`!document.getElementById('take').paused`), 'the mat starts the welcome: the voice plays');
    await sleep(A.take * 1000 + 1200);
    const R = await nbc.run('otp.RESUME'), w = (await nbc.run('__rec')).filter((r) => r.t > 1 && r.t < R - 0.3);
    check(w.length > 20 && w.every((r) => r.o.every((v) => v === 0)), `the hall goes dark under the voice (${w.length} frames to ${R.toFixed(2)} s)`);
    const p = w.map((r) => r.p);
    check(Math.max(...p) > 150 && Math.min(...p) < Math.max(...p) - 60, `the portal moves with the voice (${Math.min(...p)} to ${Math.max(...p)})`);
    check(!(await state()).busy, 'the welcome ends');
  }
  if (calls.length) {
    const [id, frames] = calls[0];
    await post({ t: 'say', id });
    await sleep(500);
    check(await nbc.run(`otp.line().ln?.id === ${JSON.stringify(id)} && !otp.say.paused`), `a call plays as sound alone (${id})`);
    await sleep((frames / 24) * 1000 + 800);
    check(await nbc.run('otp.line().ln === null'), 'the call ends');
  }
  if (leadIns.length) {
    const [id, , end] = leadIns[0];
    await nbc.run('cfg.leadIns = true; true');
    await post({ t: 'moment', id });
    await sleep(400);
    const said = await nbc.run('otp.line().ln?.moment ?? null'), t0 = Date.now();
    let fired = null;
    for (let i = 0; i < 100 && !fired; i++) { await sleep(100); if (await nbc.run('otp.moment()') === id) fired = (Date.now() - t0) / 1000 + 0.4; }
    check(said === id && fired && Math.abs(fired - (end - 0.45)) < 0.6, `a lead-in, then its moment as the last word ends (${id}: ${fired?.toFixed(2)} s, last word ${end} s)`);
  }
  j = await nbc.run(JUMPS);
  check(!j.jumps.length && !j.paused, `the film runs on under the voice without a jump (${JSON.stringify(j)})`);

  const pan = await openPage(`${site}/nbc/panel/`);
  await sleep(2000);
  const p = await pan.run(`({ name: document.querySelector('.wordmark').textContent, show: document.getElementById('s-show').textContent,
    labels: [...document.querySelectorAll('#f-sound, #f-levels, #f-chase')].map((e) => e.textContent).join(' ') })`);
  check(p.name === 'NBC SHOW' && !['CLOSED', 'PRESS START'].includes(p.show), `its panel sees the NBC show (${p.name}, ${p.show})`);
  check(/VOICE OUT/.test(p.labels) && !/TIMECROW|BOO FLASH/.test(p.labels), 'the panel says VOICE, not Timecrow, and has no BOO flash');
  let off = '';
  for (let i = 0; i < 40 && off !== 'READY'; i++) { await sleep(500); off = await pan.run(`document.getElementById('s-off').textContent`); }
  const keys = await pan.run('caches.keys()');
  check(off === 'READY' && keys.includes(`otp-nbc-${A.build}`) && keys.includes(`otp-show-${A.build}`), `offline READY, its cache beside the tunnel show's (${keys})`);
  check(!nbc.errors.length && !pan.errors.length && !tc.errors.length, `no page errors (${[...nbc.errors, ...pan.errors, ...tc.errors].join(' | ')})`);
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
