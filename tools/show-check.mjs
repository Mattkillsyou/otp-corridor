// Checks the tunnel show (/show/ and /show/panel/) end to end without the real box: serves site/public, opens the
// show in headless Chrome on the GPU with a fake Web Serial DMX box that records every byte, then walks it through
// SHOW and the portal, a welcome, the moments and the bell, the music picker, WORK, OFF, a fixture test and raw
// channels, and
// an Open DMX cable. Run after `python site/make_site.py`:
//   node D:/OpenThePortal/promo/tools/gpulock.mjs node D:/OpenThePortal/property/tools/show-check.mjs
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

// the fake box: an FTDI chip that answers the Pro "get parameters" request unless __fakeOpen is set before load
const FAKE = `(() => {
  const writes = [], sig = [];
  class Port extends EventTarget {
    getInfo() { return { usbVendorId: 0x0403, usbProductId: 0x6001 }; }
    async open(o) {
      this.opts = o;
      let ctl;
      this.readable = new ReadableStream({ start(c) { ctl = c; } });
      this.writable = new WritableStream({ write(chunk) {
        const b = new Uint8Array(chunk);
        writes.push({ t: performance.now(), b });
        if (writes.length > 6000) writes.splice(0, 3000);
        if (window.__fakeEcho) ctl.enqueue(b.slice()); // a cable whose RS-485 receiver hears its own driver
        else if (b[0] === 0x7e && b[1] === 3 && !window.__fakeOpen) ctl.enqueue(new Uint8Array([0x7e, 3, 5, 0, 1, 1, 9, 1, 40, 0xe7]));
      } });
    }
    async close() { this.closed = true; }
    async setSignals(s) { sig.push({ t: performance.now(), ...s }); if (sig.length > 6000) sig.splice(0, 3000); }
  }
  // the trigger: an Arduino Uno, already allowed; __pickTrig picks it in the chooser
  class Trig extends EventTarget {
    getInfo() { return { usbVendorId: 0x2341, usbProductId: 0x0043 }; }
    async open(o) { this.opts = o; this.readable = new ReadableStream({ start: (c) => { this.ctl = c; } }); }
    async close() { this.closed = true; }
    say(s) { this.ctl.enqueue(new TextEncoder().encode(s)); }
  }
  const port = new Port(), trig = new Trig(), serial = new EventTarget();
  serial.getPorts = async () => [port, trig];
  serial.requestPort = async () => (window.__pickTrig ? trig : port);
  Object.defineProperty(Navigator.prototype, 'serial', { get: () => serial, configurable: true });
  window.__fake = { writes, sig, port, trig };
  window.__starts = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    const bell = !!window.otp && this.buffer === otp.bufs.bell; // the chase's bell, and the step it struck for
    __starts.push({ t: performance.now(), d: this.buffer?.duration, bell, k: bell ? otp.step() : -1 });
    return start.apply(this, a);
  };
})();`;
const QUIET = `if (!localStorage.getItem('otp-show')) localStorage.setItem('otp-show', JSON.stringify({ auto: false, every: 20, calls: false, leadIns: false }));`;

const profile = mkdtempSync(join(tmpdir(), 'show-check-'));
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

async function openPage(url, fakeOpen = false, prefix = '') {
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: (fakeOpen ? 'window.__fakeOpen = true;' : '') + prefix + FAKE }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  const run = async (expression, gesture = false) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: gesture }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; i < 100; i++) { await sleep(100); if (await run('document.readyState === "complete"').catch(() => false)) break; }
  const key = async (k = 'a') => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, text: k, code: 'Key' + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }, sessionId);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: 'Key' + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }, sessionId);
  };
  return { run, key, errors, targetId, front: () => send('Page.bringToFront', {}, sessionId) };
}

// the last frame the box got, as DMX channel values (index 1 = channel 1)
const LAST = `(() => { const w = __fake.writes; for (let i = w.length - 1; i >= 0; i--) { const b = w[i].b;
  if (b.length === 518 && b[1] === 6) return [0, ...b.slice(5, 517)];
  if (b.length === 513) return [0, ...b.slice(1)]; } return null; })()`;
// record frames every 20 ms into __rec: the Opti dimmers (4-ch, addresses 1, 11 ... 51) and the pars' red/green/blue
const REC = `window.__rec = []; window.__recT0 = performance.now(); clearInterval(window.__recId);
  window.__recId = setInterval(() => { const f = ${LAST}; if (!f) return;
    __rec.push({ t: (performance.now() - __recT0) / 1000, o: [1, 11, 21, 31, 41, 51].map((a) => [f[a], f[a + 1], f[a + 2], f[a + 3]]),
      p: [101, 111, 121, 131, 141, 151, 161].map((a) => [f[a], f[a + 1], f[a + 2]]) }); }, 20); true`;

// the same, from every frame the box got since MARK: a hidden tab's timers run once a second, the box's frames do not
const MARK = `window.__recT0 = performance.now(); true`;
const FRAMES = `__fake.writes.filter((w) => w.t >= __recT0 && (w.b.length === 518 || w.b.length === 513)).map((w) => {
  const f = w.b.length === 518 ? [0, ...w.b.slice(5, 517)] : [0, ...w.b.slice(1)];
  return { t: (w.t - __recT0) / 1000, o: [1, 11, 21, 31, 41, 51].map((a) => [f[a], f[a + 1], f[a + 2], f[a + 3]]),
    p: [101, 111, 121, 131, 141, 151, 161].map((a) => [f[a], f[a + 1], f[a + 2]]) }; })`;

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

  // ---------------------------------------------------------------- the Pro box, before START
  const show = await openPage(`${site}/show/`, false, QUIET);
  await sleep(2500);
  const first = await show.run('Array.from(__fake.writes[0]?.b ?? [])');
  check(JSON.stringify(first) === JSON.stringify([0x7e, 3, 2, 0, 0, 0, 0xe7]), 'asks the box for its parameters first (label 3)');
  const pkt = await show.run('(() => { const b = __fake.writes.at(-1).b; return { n: b.length, head: Array.from(b.slice(0, 5)), tail: b[b.length - 1] }; })()');
  check(pkt.n === 518 && JSON.stringify(pkt.head) === JSON.stringify([0x7e, 6, 1, 2, 0]) && pkt.tail === 0xe7, `sends Pro label 6 packets (${JSON.stringify(pkt)})`);
  const rate = await show.run('(() => { const w = __fake.writes.filter((x) => x.b.length === 518); const s = w.slice(-40); return (s.length - 1) / ((s.at(-1).t - s[0].t) / 1000); })()');
  check(rate > 25 && rate < 45, `frame rate ${rate.toFixed(1)} per second`);
  check(await show.run('otp.dmx.kind') === 'pro', 'detects the Pro protocol');

  // ---------------------------------------------------------------- SHOW: the chase and the portal
  await show.run(REC);
  await sleep(20000); // a whole run after the first time O1 lights: one run is 7.1 s at 3 m/s
  const rec = await show.run('__rec');
  const T = 3.048 / (await show.run('cfg.speed')); // one step, s
  const peaks = [0, 1, 2, 3, 4, 5].map((i) => { let best = { v: -1, t: 0 }; for (const r of rec) if (r.o[i][3] > best.v) best = { v: r.o[i][3], t: r.t }; return best; });
  const lows = [0, 1, 2, 3, 4, 5].map((i) => Math.min(...rec.map((r) => r.o[i][3])));
  check(peaks.every((p) => p.v >= Math.round(0.7 * 0.95 * 255)), `Optis flash to the chase level on their stroke (${peaks.map((p) => p.v)})`); // a frame lands up to 25 ms after the stroke
  const FLOOR = Math.round(255 * (await show.run('cfg.ember')));
  const lit3 = rec.filter((r) => r.o.filter((o) => o[3] > FLOOR).length > 2).length;
  check(FLOOR === 26 && lows.every((l) => Math.abs(l - FLOOR) <= 1) && lit3 === 0, `the rest of the Optis at the 10 percent floor (${lows}; ${lit3} frames with three lit)`);
  const firstRise = (i, after) => rec.find((r, k) => k > 0 && r.t > after && r.o[i][3] > 140 && rec[k - 1].o[i][3] <= 140)?.t;
  const t0 = firstRise(0, 0);
  const rises = [0, 1, 2, 3, 4, 5].map((i) => firstRise(i, t0 - 0.05) - t0);
  const steps = rises.slice(1).map((r, i) => r - rises[i]);
  check(steps.every((s) => Math.abs(s - T) < 0.08), `the light steps door to party once a stroke, every ${T.toFixed(2)} s (${steps.map((s) => s.toFixed(2))})`);
  const nextRun = firstRise(0, t0 + 5 * T) - t0;
  check(Math.abs(nextRun - 7 * T) < 0.1, `no pause at the end: O1 lights again one step after the portal's (${nextRun.toFixed(2)} s after O1; a run is ${(7 * T).toFixed(2)} s)`);
  const two = rec.filter((r) => r.o.filter((o) => o[3] > 100).length > 1).length;
  check(two === 0, `one Opti lit at a time (${two} frames with two)`);
  const gold = rec.at(-1).o.map((o) => o.slice(0, 3).join()), [gr, gg, gb] = rec.at(-1).o[0];
  check(new Set(gold).size === 1 && gr === 255 && gg > 120 && gg < 200 && gb < 90, `every Opti is gold (${gold[0]})`);
  const tops = (r) => r.p.map((c) => Math.max(...c)), allUp = (r) => tops(r).every((v) => v > 200);
  const flare = rec.find((r, k) => k > 0 && r.t > t0 && allUp(r) && !allUp(rec[k - 1]))?.t - t0;
  check(Math.abs(flare - 6 * T) < 0.1, `the portal flares on the seventh stroke (${flare?.toFixed(2)} s after O1)`);
  const before = rec.filter((r) => r.t > t0 + 0.5 && r.t < t0 + 4.2), heads = new Set(before.map((r) => tops(r).indexOf(Math.max(...tops(r)))));
  check(heads.size >= 5 && before.every((r) => Math.max(...tops(r)) - Math.min(...tops(r)) > 60), `a comet runs round the portal while the pulse comes down the hall (head on ${[...heads]})`);
  const parFrames = async (ms) => { await show.run(MARK); await sleep(ms); return show.run(FRAMES); };
  await show.run('otp.ring.run = 0; true');
  const isBlue = (await parFrames(1200)).some((r) => r.p.some((c) => c[2] > 100 && c[2] > 1.5 * c[1] && c[2] > 3 * c[0]));
  await show.run('otp.ring.run = 1; true');
  const isOrange = (await parFrames(1200)).some((r) => r.p.some((c) => c[0] > 100 && c[0] > 3 * c[1] && c[0] > 3 * c[2]));
  check(isBlue && isOrange, `the portal takes its next colour on the next run (ice blue ${isBlue}, orange ${isOrange})`);
  await show.run('otp.ring.run = 3; true');
  const tw = (await parFrames(1500)).filter((r) => Math.max(...tops(r)) < 250);
  const even = tw.filter((r) => { const s = tops(r).sort((a, b) => b - a); return s[1] >= 0.85 * s[0]; }).length;
  check(tw.length > 20 && even >= 0.9 * tw.length, `TWIN COMETS: two heads as bright as each other (${even} of ${tw.length} frames)`);
  await show.run('otp.ring.run = 6; true');
  const breath = await parFrames(3000);
  check(breath.length > 5 && breath.every((r) => r.p.every((c) => c.every((v, k) => Math.abs(v - r.p[0][k]) <= 1))), 'every third run a new animation: on the seventh the whole ring breathes');
  const gasp = breath.slice(1).map((r, k) => ({ r, q: breath[k] })).filter(({ r, q }) => tops(r)[0] < 200 && Math.abs(tops(r)[0] - tops(q)[0]) > 40);
  const gasps = gasp.length, lag = Math.max(...breath.slice(1).map((r, k) => r.t - breath[k].t));
  check(gasps === 0, `BREATHING: no jump between frames but the flare (${gasps}${gasps ? ': ' + gasp.map(({ r, q }) => `${tops(q)[0]} to ${tops(r)[0]} in ${((r.t - q.t) * 1000).toFixed(0)} ms`) : ''}; longest wait between frames ${(lag * 1000).toFixed(0)} ms)`);
  await show.run('otp.ring.run = 9; true');
  const sp = await parFrames(3000), secs = sp.at(-1).t - sp[0].t;
  const sparks = sp.slice(1).reduce((n, r, k) => n + r.p.filter((c, i) => Math.max(...c) - Math.max(...sp[k].p[i]) > 120).length, 0) / secs / 7;
  check(sparks > 0.3 && sparks < 6, `SPARKS: each par sparks now and then, not every frame (${sparks.toFixed(1)} a second)`);
  await show.run('otp.ring.run = 0; true');

  // ---------------------------------------------------------------- START, then a welcome from the mat
  await show.run(`document.getElementById('go').click()`, true);
  await sleep(1500);
  check(await show.run(`!document.getElementById('idle').paused && document.getElementById('gate').hidden`), 'START plays the idle loop');
  check(await show.run(`document.getElementById('idle').dataset.seamless === '1'`), 'the idle loop runs on round after round without a seek (MediaSource)');
  await show.run(REC);
  await show.key('a');
  await sleep(14000);
  const w = await show.run('__rec');
  const at = (s) => w.reduce((best, r) => (Math.abs(r.t - s) < Math.abs(best.t - s) ? r : best));
  const ticksIn = (a, b) => show.run(`__starts.filter((s) => s.bell && s.t > __recT0 + ${a} && s.t < __recT0 + ${b}).length`);
  const R = await show.run('otp.RESUME');
  const still = await ticksIn(300, R * 1000 - 100), again = await ticksIn(R * 1000 + 300, R * 1000 + 2500);
  check(R > 5 && R < 8 && still === 0 && again > 0, `the bell stops while he talks and starts on his last word (${still} strokes under him, ${again} in the 2 s after ${R.toFixed(2)} s)`);
  const leave = w.find((r) => r.t > R && r.o.some((o) => o[3] > 140));
  check(leave && leave.o[0][3] > 140 && leave.o.slice(1).every((o) => o[3] <= 140) && leave.t < 8.3,
    `on his last word the pulse leaves the Tree Door while he is still there (${leave?.t.toFixed(2)} s, ${leave?.o.map((o) => o[3])})`);
  check(at(5).o.every((o) => Math.abs(o[3] - FLOOR) <= 1), `the hall sinks to its floor under him (${at(5).o.map((o) => o[3])})`);
  const flash = w.filter((r) => r.o.every((o) => o.join() === '255,255,255,255') && r.p.every((c) => c.join() === '255,255,255'));
  check(flash.length > 0 && flash[0].t > 1.2 && flash[0].t < 1.6, `the whole tunnel flashes white on the BOO (${flash[0]?.t.toFixed(2)} s)`);
  const top = (r) => Math.max(...r.p.map((c) => Math.max(...c)));
  const talk = w.filter((r) => r.t > 2.2 && r.t < 6.4).map(top);
  check(Math.max(...talk) > 150 && Math.min(...talk) < Math.max(...talk) - 60, `the portal moves with his voice (${Math.min(...talk)} to ${Math.max(...talk)} while he talks)`);
  check(await show.run('document.getElementById("take").classList.contains("on") === false'), 'the welcome ended on the loop');
  const count = () => show.run(`new Promise((r) => { const b = new BroadcastChannel('otp-show'); b.onmessage = (e) => { if (e.data.t === 'state') { b.close(); r(e.data.count); } }; })`);
  await show.key('b');
  await sleep(600);
  check(await show.run('document.getElementById("take").classList.contains("on")') && (await count()) === 2, 'the mat again after the cooldown: a second welcome');
  await show.key('c');
  await sleep(300);
  check((await count()) === 2, 'a press during a welcome is ignored');

  // ---------------------------------------------------------------- the panel and its buttons
  const pan = await openPage(`${site}/show/panel/`);
  await sleep(1500);
  const status = await pan.run(`['s-show', 's-dmx', 's-pic'].map((id) => document.getElementById(id).textContent)`);
  check(['RUNNING', 'WELCOME'].includes(status[0]) && status[1] === 'PRO BOX', `panel sees the show (${status})`);
  check(!(await pan.run(`(() => { const r = document.querySelector('#f-music'); r.focus(); r.dispatchEvent(new Event('change', { bubbles: true })); return document.activeElement === r; })()`)), 'a fader lets go of the keyboard after a change');
  const twin = await openPage(`${site}/show/`);
  await sleep(1500);
  check(await twin.run('typeof otp') === 'undefined' && await show.run('!!otp.dmx.port'), 'a second show window waits while the first runs');
  await send('Target.closeTarget', { targetId: twin.targetId });
  const sw = await pan.run(`[...document.querySelectorAll('#strip .cell i')].map((i) => getComputedStyle(i).backgroundColor).find((c) => c !== 'rgb(0, 0, 0)') ?? 'all black'`);
  check(sw !== 'all black', `panel strip shows live colour (${sw})`);
  const bgRate = await show.run(`new Promise((r) => { const n = __fake.writes.length; setTimeout(() => r({ fps: (__fake.writes.length - n) / 2, hidden: document.hidden }), 2000); })`);
  check(bgRate.fps > 25, `frames keep coming with the show tab behind the panel (${JSON.stringify(bgRate)})`);
  for (let i = 0; i < 30 && (await pan.run(`document.querySelector('#s-show').textContent`)) === 'WELCOME'; i++) await sleep(500); // the panel shows WELCOME over RAW: the second welcome ends first
  await pan.run(`document.querySelector('[data-look=work]').click()`, true);
  await sleep(300);
  let f = await show.run(LAST);
  check([1, 11, 21, 31, 41, 51].every((a) => f.slice(a, a + 4).join() === '255,255,255,255') && [101, 161].every((a) => f.slice(a, a + 3).join() === '255,255,255'), 'WORK: every light full white');
  await pan.run(`document.querySelector('[data-look=off]').click()`, true);
  await sleep(300);
  f = await show.run(LAST);
  check(f.every((v) => v === 0), 'OFF: every channel at 0');
  await pan.run(`document.querySelectorAll('#strip .cell')[3].click()`, true);
  await sleep(300);
  f = await show.run(LAST);
  check(f.slice(31, 35).join() === '255,255,255,255' && f.filter((v) => v).length === 4, 'clicking O4 lights only O4');
  await pan.run(`(() => { const d = document.querySelectorAll('.desk input'); d[0].value = 10; d[0].dispatchEvent(new Event('input')); d[2].value = 200; d[2].dispatchEvent(new Event('input')); [...document.querySelectorAll('#desk .btn')].find((b) => b.textContent === 'RAW').click(); })()`, true);
  await sleep(300);
  f = await show.run(LAST);
  check(f[101] === 10 && f[103] === 200 && f.filter((v) => v).length === 2, `RAW sends channel 101 = 10 and 103 = 200 alone`);
  await sleep(1100);
  check(await pan.run(`document.querySelector('#s-show').textContent`) === 'RAW' && await pan.run(`[...document.querySelectorAll('#desk .btn')].find((b) => b.textContent === 'RAW').classList.contains('on')`), 'panel shows RAW while the desk drives the lights');
  await pan.run(`document.querySelector('[data-look=show]').click()`, true);
  await sleep(300);
  f = await show.run(LAST);
  check(f.slice(1, 4).join() === '255,158,64' && [101, 111, 121, 131, 141, 151, 161].every((a) => Math.max(f[a], f[a + 1], f[a + 2]) >= 12), `SHOW comes back (${f.slice(1, 5)} ${f.slice(101, 104)})`);

  // ---------------------------------------------------------------- moments, the clock, the music
  const state = () => show.run(`new Promise((r) => { const b = new BroadcastChannel('otp-show'); b.onmessage = (e) => { if (e.data.t === 'state') { b.close(); r(e.data); } }; })`);
  const moList = await show.run(`AUDIO.moments.map(([id, name, dur, env, hits]) => { let l = env.length - 1; while (l > 0 && env[l] < 20) l--;
    return { id, name, dur, hits, tail: Math.min(dur, (l + 1) / 50 + 0.25) }; })`);
  const loaded = await show.run('Object.keys(otp.bufs).filter((k) => otp.bufs[k])');
  check(moList.length >= 4 && moList.every((m) => loaded.includes(m.id)), `every moment's sound decoded (${moList.map((m) => m.id)} / ${loaded})`);
  for (let i = 0; i < 30 && (await state()).busy; i++) await sleep(500);
  // sampled from a worker's timer: the show tab sits behind the panel, where its own timers run once a second
  const hum = await show.run(`new Promise((r) => { const s = [], w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'])));
    w.onmessage = () => s.push([otp.gains.h, otp.gains.r, otp.ringLvl()]); setTimeout(() => { w.terminate(); r(s); }, 12000); })`);
  const hv = await show.run('cfg.hum'), lo = Math.min(...hum.map((x) => x[2])), hi = Math.max(...hum.map((x) => x[2]));
  check(hum.every(([g, r, l]) => Math.abs(g - hv * Math.sqrt(l)) < 0.02 && Math.abs(r - (0.85 + 0.4 * l)) < 0.02) && hi > 0.8 && lo < 0.3,
    `the portal sound follows the portal, louder and higher as it brightens (portal ${lo.toFixed(2)} to ${hi.toFixed(2)})`);
  const ticks = await show.run(`new Promise((r) => { const n = __starts.length; setTimeout(() => r(__starts.slice(n).filter((s) => s.bell).map((s) => s.t)), 12500); })`);
  const tickGaps = ticks.slice(1).map((t, i) => (t - ticks[i]) / 1000).filter((g) => g < 1.5 * T);
  check(ticks.length >= 7 && tickGaps.every((g) => Math.abs(g - T) < 0.08), `the bell strikes on every chase step (${ticks.length} strokes, ${tickGaps.map((g) => g.toFixed(2))})`);
  // a slower speed moves the steps later in the cycle: the step the pulse just passed must not tick again. The speed
  // drops inside the tick itself (the show tab sits behind the panel, where timers run late)
  await show.run(`(() => { const st = AudioBufferSourceNode.prototype.start; window.__slow = []; window.__arm = 0;
    AudioBufferSourceNode.prototype.start = function (...a) { const r = st.apply(this, a); if (__arm && this.buffer === otp.bufs.bell) { __arm = 0; cfg.speed = 4; __slow.push({ t: performance.now(), k: otp.step() }); } return r; }; })()`);
  for (let i = 0; i < 6; i++) {
    await show.run('cfg.speed = 6');
    await sleep(600 + 170 * i);
    const n = await show.run('(__arm = 1, __slow.length)');
    for (let w = 0; w < 60 && (await show.run('__slow.length')) === n; w++) await sleep(100);
    await sleep(1200);
  }
  // the last stroke may be the portal's flare: the next comes after the 3 s of dark
  for (let w = 0; w < 60 && !(await show.run('__starts.some((x) => x.bell && x.t > __slow.at(-1).t)')); w++) await sleep(100);
  await show.run('(__arm = 0, cfg.speed = DEFAULTS.speed)');
  // the same step struck again within 2 s is a step twice
  const slow = await show.run(`__slow.map((s) => { const n = __starts.find((x) => x.t > s.t && x.bell); return n ? { gap: n.t - s.t, same: n.k === s.k } : null; })`);
  check(slow.length >= 5 && slow.every((x) => x && !(x.same && x.gap < 2000)),
    `slowing the chase never strikes a step twice (${slow.map((x) => x && (x.gap / 1000).toFixed(2) + (x.same ? ' same' : ''))} s to the next stroke)`);
  const pressMoment = (name) => pan.run(`[...document.querySelectorAll('#moments .btn')].find((b) => b.textContent === '${name}').click()`, true);
  const bursts = (rec, lit) => { const out = []; let on = false; for (const r of rec) { const l = lit(r); if (l && !on) out.push(r.t); on = l; } return out; };
  // each moment's flashes, as the box saw them, and the frames it should go dark in between (null: it never does)
  const red = (c) => c[0] > 200 && c[1] < 20, green = (c) => c[1] > 200 && c[0] < 20;
  const SEEN = {
    thunder: [(x) => x.o.every((o) => o[3] > 200 && o[2] > 200), (x) => x.o.every((o) => o[3] < 40)],
    crow: [(x) => x.o.some((o) => o[3] > 150 && red(o)), (x) => x.o.every((o) => o[3] < 40)],
    laugh: [(x) => x.o.every((o) => o[3] > 150), null],
    knock: [(x) => x.o[0][3] > 150, (x) => x.o.every((o) => o[3] < 40)],
  };
  for (const m of moList.filter((x) => x.id in SEEN)) {
    const [lit, dim] = SEEN[m.id];
    await show.run(MARK);
    await pressMoment(m.name);
    await sleep(500);
    const mid = await state();
    await sleep(700);
    const gIn = await show.run('otp.gains.m'), hIn = await show.run('otp.gains.h');
    await sleep(m.dur * 1000 + 1300);
    const gOut = await show.run('otp.gains.m'), full = await show.run('cfg.music');
    check(gIn < 0.03 && hIn < 0.03 && Math.abs(gOut - full) < 0.03,
      `${m.name}: the music and the portal sound fade out under it, the music back in after (${gIn.toFixed(2)}, ${hIn.toFixed(2)}, then ${gOut.toFixed(2)} of ${full})`);
    const r = await show.run(FRAMES);
    // count flashes only while the moment holds the lights: the chase's own O1 can light before or after it
    const at = await show.run('(__starts.find((s) => s.t >= __recT0 && !s.bell && s.d > 1)?.t - __recT0) / 1000');
    const b = bursts(r.filter((x) => x.t > at + 0.1 && x.t < at + 0.8 + m.hits.at(-1)), lit), dark = !dim || r.some((x) => x.t > 0.3 && x.t < m.dur - 0.5 && dim(x));
    const gaps = m.hits.slice(1).map((h, i) => h - m.hits[i]), seen = b.slice(1).map((t, i) => t - b[i]);
    check(mid.mo === m.id && b.length === m.hits.length && seen.every((g, i) => Math.abs(g - gaps[i]) < 0.12) && dark,
      `${m.name}: the lights hit with the sound (${b.length} flashes for ${m.hits.length} onsets, ${seen.map((g) => g.toFixed(2))} vs ${gaps.map((g) => g.toFixed(2))})`);
    const after = (t) => r.find((x) => x.t >= t) ?? r.at(-1);
    if (m.id === 'crow') {
      const held = r.filter((x) => x.t > b[0] + 0.1 && x.t < b.at(-1) + 0.4);
      check(held.length > 20 && held.every((x) => x.o.every((o) => red(o) && o[3] >= 20)), 'CROW: the whole hall goes red from the first caw');
    }
    if (m.id === 'laugh') check(b.every((t, k) => after(t + 0.02).o.every(k % 2 ? green : red)), 'HO HO HO: red, green, red down the whole hall');
    if (m.id === 'knock') {
      const first = after(b[0] + 0.02), fifth = r.filter((x) => x.t > b[4] + 0.02 && x.t < b[4] + 0.25);
      check(first.o[0][3] > first.o[5][3] + 60 && fifth.length > 5 && fifth.every((x) => x.o.every((o) => red(o) && o[3] > 150)),
        `KNOCK: four knocks at the Tree Door, on the fifth the hall goes red (${first.o.map((o) => o[3])})`);
    }
    const back = r.at(-1), o1 = r.find((x) => x.t > at + 0.85 + m.tail && x.o.some((o) => o[3] > 140));
    check((await state()).mo === null, `${m.name}: it ends (${back.o.map((o) => o[3])})`);
    check(o1 && o1.o[0][3] > 140 && o1.o.slice(1).every((o) => o[3] <= 140), `${m.name}: the pulse starts again from the Tree Door (${o1?.o.map((o) => o[3])})`);
  }
  await show.run(`(() => { const st = AudioBufferSourceNode.prototype.start; window.__gap = [];
    AudioBufferSourceNode.prototype.start = function (...a) { if (this.buffer !== otp.bufs.bell && this.buffer?.duration > 1) __gap.push({ gap: otp.inGap(), p: +otp.phase().toFixed(3) }); return st.apply(this, a); }; })()`);
  const setCfg = (o) => pan.run(`(() => { const c = JSON.parse(localStorage.getItem('otp-show')); localStorage.setItem('otp-show', JSON.stringify({ ...c, ...${JSON.stringify(o)} })); return true; })()`);
  await setCfg({ auto: true, every: 1 });
  for (let i = 0; i < 50 && !(await show.run('__gap.length')); i++) await sleep(500);
  await setCfg({ auto: false, every: 3 });
  const autoAt = await show.run('__gap[0] ?? null');
  check(autoAt?.gap === true, `AUTO plays its moment as the pulse reaches the portal (${JSON.stringify(autoAt)})`);
  const longest = moList.reduce((a, b) => (b.dur > a.dur ? b : a));
  for (let i = 0; i < 40 && (await state()).mo; i++) await sleep(500); // AUTO's moment may be the longest: pressing it again would stop it
  await pressMoment(longest.name);
  await sleep(1000);
  const s1 = await state();
  await show.key('m');
  await sleep(600);
  const s2 = await state();
  check(s1.mo === longest.id && s2.mo === null && s2.busy, `a welcome cuts a moment short (${s1.mo} then ${s2.mo}, ${s2.busy ? 'WELCOME' : 'no welcome'})`);
  await sleep(14000);
  const tracks = await show.run('AUDIO.tracks.map(([id]) => id)'), tr0 = (await state()).track;
  check(tracks.join() === 'sugarplum' && tr0 === 'sugarplum' && await show.run('!otp.music.paused && otp.music.loop'), `Sugar Plum is the only track, on a loop (${tr0} of ${tracks})`);
  await show.run(`otp.music.currentTime = otp.music.duration - 0.4; true`);
  await sleep(1500);
  check(await show.run('!otp.music.paused && otp.music.currentTime < 2'), 'Sugar Plum starts again at its end');
  check(await show.run("cfg.musicOut + cfg.lineOut + cfg.sfxOut") === 'BBB', 'the music, his voice and the effects on both sides of the jack');
  await pan.run(`[...document.querySelectorAll('#tracks .btn')].at(-1).click()`, true);
  await sleep(400);
  check((await state()).track === tracks.at(-1) && await show.run('otp.music.loop && !otp.music.paused'), `picking a track plays it on a loop (${(await state()).track})`);
  await pan.run(`[...document.querySelectorAll('#tracks .btn')][0].click()`, true);
  await pan.run(`[...document.querySelectorAll('#moset .btn')].find((b) => b.textContent === 'ON').click()`, true);
  let autoMo = null;
  for (let i = 0; i < 40 && !autoMo; i++) { await sleep(1000); autoMo = (await state()).mo; }
  check(!!autoMo, `AUTO plays a moment by itself (${autoMo})`);
  await pan.run(`[...document.querySelectorAll('#moset .btn')].find((b) => b.textContent === 'OFF').click()`, true);
  await sleep(longest.dur * 1000 + 1000);
  await pressMoment(longest.name);
  await sleep(800);
  const s3 = await state();
  await pressMoment(longest.name);
  await sleep(1000);
  check(s3.mo === longest.id && (await state()).mo === null, `pressing a playing moment again stops it (${s3.mo})`);
  await pan.run(`[...document.querySelectorAll('.sw')].filter((l) => /^[1-5]$/.test(l.textContent)).forEach((l) => { const s = l.querySelector('input'); s.value = '#ff0000'; s.dispatchEvent(new Event('input')); })`);
  await sleep(300);
  let pr = await show.run(MARK).then(() => sleep(600)).then(() => show.run(FRAMES));
  check(pr.length > 5 && pr.every((x) => x.p.every((c) => c[0] >= 13 && c[0] > 1.5 * c[1] && c[0] > 1.5 * c[2])), `picking red for the portal colours turns the portal red (${pr.at(-1)?.p[0]})`);
  await pan.run(`[...document.querySelectorAll('.sws .btn')].find((b) => b.textContent === 'RESET').click()`, true);
  await sleep(300);
  check(await show.run('JSON.stringify(cfg.color) === JSON.stringify(DEFAULTS.color)'), 'RESET brings the portal colours back');
  const portal = (v) => pan.run(`(() => { const r = document.querySelector('#f-ring'); r.value = ${v}; r.dispatchEvent(new Event('input')); })()`);
  await portal(0.5);
  await sleep(300);
  pr = await show.run(MARK).then(() => sleep(1500)).then(() => show.run(FRAMES));
  check(pr.every((x) => x.p.every((c) => Math.max(...c) <= 128)) && pr.some((x) => x.p.some((c) => Math.max(...c) > 20)), 'PORTAL at half holds the portal at half');
  await portal(1);
  await pan.run(`(() => { const s = document.querySelector('#optis select'); s.value = 'R G B 0 0 0 D'; s.dispatchEvent(new Event('change')); })()`);
  await sleep(300);
  for (let i = 0; i < 70; i++) { f = await show.run(LAST); if (f[7] > 0) break; await sleep(200); } // the rest are at 0: wait for O1's stroke
  check(f[4] === 0 && f[5] === 0 && f[6] === 0 && f[7] >= 20, `Optis in 7-ch mode get macro, strobe and mode at 0 and the dimmer on 7 (${f.slice(1, 8)})`);
  const clash = await pan.run(`document.querySelectorAll('#optis .clash').length`);
  check(clash === 0, 'no address clash with 7-ch Optis 10 apart');
  await pan.run(`(() => { const s = document.querySelector('#optis select'); s.value = 'R G B D'; s.dispatchEvent(new Event('change')); const a = document.querySelectorAll('#optis input[type=number]'); a[1].value = 3; a[1].dispatchEvent(new Event('change')); })()`);
  await sleep(200);
  check(await pan.run(`document.querySelectorAll('#optis .clash').length`) === 2, 'O1 and O2 overlapping get marked');
  // ---------------------------------------------------------------- his lines: calls and lead-ins
  await show.front(); // a hidden page pauses the idle (a muted video), and his lines start on its loop point
  await sleep(1000);
  const LINES = await show.run('AUDIO.lines'), byId = Object.fromEntries(LINES.map(([id, frames, end]) => [id, { frames, end }]));
  check(LINES.length === 12 && LINES.every(([id]) => /^lure-|^walk$/.test(id) || moList.some((m) => m.id === id)) && moList.every((m) => byId[m.id]) && byId.walk,
    `six calls (WALK and five lures) and a lead-in for each moment (${LINES.map(([id]) => id)})`);
  await show.run(`window.__say = []; otp.say.addEventListener('playing', () => __say.push({ t: performance.now(), id: otp.line().ln?.id, idle: document.querySelector('#idle').currentTime }));
    otp.say.addEventListener('ended', () => __say.push({ t: performance.now(), end: true, idle: document.querySelector('#idle').currentTime })); true`);
  await setCfg({ calls: true, callEvery: 15 });
  let c0 = null;
  for (let i = 0; i < 60 && !c0; i++) { await sleep(250); const s = await state(); if (s.say) c0 = s; }
  await sleep(700);
  const shownCall = await pan.run(`document.querySelector('#s-show').textContent`), gCall = await show.run('otp.gains.m'), [mu, du] = await show.run('[cfg.music, cfg.duck]');
  const why = c0 ? '' : JSON.stringify(await show.run(`({ pend: otp.line().pend?.id, vis: document.visibilityState, idle: document.querySelector('#idle').paused, calls: cfg.calls })`));
  check(!!c0 && /^lure-|^walk$/.test(c0.say) && await show.run(`document.querySelector('#say').classList.contains('on')`) && shownCall === 'CALLING', `CALLS: he calls in SHOW (${c0?.say}, ${shownCall}${why})`);
  check(Math.abs(gCall - mu * du) < 0.03, `the music goes to MUSIC UNDER HIM under a call (${gCall.toFixed(2)}, ${(mu * du).toFixed(2)} wanted)`);
  const p0 = await show.run('__say[0] ?? null');
  check(p0 && p0.idle % 4 < 0.2, `a call starts as the idle comes round to its first drawing (the idle at ${p0?.idle.toFixed(2)} s)`);
  await setCfg({ calls: false, callEvery: 2 }); // the next call comes soon after this one ends
  for (let i = 0; i < 60 && !(await show.run('__say.some((x) => x.end)')); i++) await sleep(250);
  const e0 = await show.run('__say.find((x) => x.end) ?? null'), handBack = (byId[c0?.say]?.frames % 96) / 24;
  check(e0 && Math.abs(((((e0.idle - handBack) % 4) + 6) % 4) - 2) < 0.21 && !(await show.run(`document.querySelector('#say').classList.contains('on')`)),
    `the idle carries on from the drawing the call ends on, within 0.2 s (no seek that close) (${e0?.idle.toFixed(2)} s, ${handBack.toFixed(2)} wanted)`);
  // every other call is WALK ("walk through me", as the mat may not be set up), a lure between
  await setCfg({ calls: true, callEvery: 2 });
  let c1 = null;
  for (let i = 0; i < 120 && !c1; i++) { await sleep(250); const s = await state(); if (s.say) c1 = s; }
  await setCfg({ calls: false, callEvery: 45 });
  check(!!c1 && [c0?.say, c1.say].filter((id) => id === 'walk').length === 1 && [c0?.say, c1.say].some((id) => /^lure-/.test(id)),
    `WALK and a lure by turns (${c0?.say}, then ${c1?.say})`);
  for (let i = 0; i < 60 && (await show.run('!!otp.line().ln')); i++) await sleep(250);
  await setCfg({ leadIns: true });
  await show.run(MARK);
  await show.run('__say.length = 0; true');
  const crowName = moList.find((m) => m.id === 'crow').name;
  await pressMoment(crowName);
  await sleep(300);
  const pendSt = await state();
  let fx = null, gLead = null;
  for (let i = 0; i < 80 && !fx; i++) {
    await sleep(200);
    const pl = await show.run('__say.find((x) => x.id === "crow")?.t ?? null');
    if (pl && gLead === null && (await show.run('performance.now()')) - pl > 1500) gLead = await show.run('otp.gains.m');
    fx = await show.run('__starts.find((s) => s.t >= __recT0 && !s.bell && s.d > 1)?.t ?? null');
  }
  const play = await show.run('__say.find((x) => x.id === "crow")?.t ?? null'), lead = (fx + 200 - play) / 1000, wantLead = byId.crow.end - 0.25;
  check(pendSt.mo === 'crow' && !!play && Math.abs(lead - wantLead) < 0.15,
    `LEAD-INS: ${crowName} waits for his lead-in and starts 0.25 s before his last word ends (${lead.toFixed(2)} s into it, ${wantLead.toFixed(2)} wanted)`);
  const wantLeadM = await show.run('cfg.music * cfg.duck');
  check(gLead !== null && Math.abs(gLead - wantLeadM) < 0.05, `the music stays on under his lead-in at MUSIC UNDER HIM (${gLead?.toFixed(2)}, ${wantLeadM.toFixed(2)} wanted)`);
  for (let i = 0; i < 40 && (await state()).mo; i++) await sleep(500);
  await show.run('__gap.length = 0; __say.length = 0; true');
  await setCfg({ auto: true, every: 1 });
  for (let i = 0; i < 240 && !(await show.run('__gap.length')); i++) await sleep(250);
  await setCfg({ auto: false, every: 3 });
  const ag = await show.run('__gap[0] ?? null'), saidAuto = await show.run('__say.map((x) => x.id).filter(Boolean)');
  check(ag !== null && saidAuto.some((id) => !id.startsWith('lure-')), `AUTO: his lead-in, then its moment (${saidAuto}, ${JSON.stringify(ag)})`);
  for (let i = 0; i < 40 && (await state()).mo; i++) await sleep(500);
  await setCfg({ calls: true, callEvery: 15 });
  let w0 = null;
  for (let i = 0; i < 120 && !w0; i++) { await sleep(250); const s = await state(); if (s.say) w0 = s; }
  await show.key('m');
  await sleep(600);
  const w1 = await state(), onW = await show.run(`document.querySelector('#say').classList.contains('on')`);
  await setCfg({ calls: false });
  check(!!w0 && w1.busy && !w1.say && !onW, `a welcome cuts his call short (${w0?.say} then ${w1.say ?? 'none'}, ${w1.busy ? 'WELCOME' : 'no welcome'})`);
  await sleep(12500); // the welcome plays out and the mat cools down
  await pan.front();
  // ---------------------------------------------------------------- the trigger
  await pan.run('window.__pickTrig = true');
  await pan.run(`[...document.querySelectorAll('#trig .btn')].find((b) => b.textContent === 'CONNECT TRIGGER').click()`, true);
  await sleep(1500);
  await pan.run('window.__pickTrig = false');
  const tg0 = await state();
  check(tg0.trig === 'ON' && (await show.run('__fake.trig.opts?.baudRate')) === 9600 && (await show.run('otp.dmx.port === __fake.port')),
    `CONNECT TRIGGER opens the Arduino at 9600 and the DMX box stays (${tg0.trig}, ${tg0.dmx})`);
  await show.run(`__fake.trig.say('87 cm\\n'); true`);
  await sleep(500);
  const tg1 = await state();
  await show.run(`__fake.trig.say('T\\n'); true`);
  await sleep(500);
  const tg2 = await state(), shown = await pan.run(`document.querySelector('#s-trig').textContent`);
  check(!tg1.busy && tg1.count === tg0.count && tg2.busy && tg2.count === tg0.count + 1 && shown === '1 HIT',
    `a "T" from the trigger starts a welcome, its other lines do not (${tg0.count}, ${tg1.count}, ${tg2.count}; ${shown})`);
  await pan.run(`localStorage.removeItem('otp-show'); dispatchEvent(new StorageEvent('storage', { key: 'otp-show' })); true`);
  await show.run(`localStorage.removeItem('otp-show'); true`);
  check(show.errors.length === 0 && pan.errors.length === 0, `no page errors (${[...show.errors, ...pan.errors].join(' | ')})`);
  await send('Target.closeTarget', { targetId: pan.targetId });
  await send('Target.closeTarget', { targetId: show.targetId });

  // ---------------------------------------------------------------- a bare Open DMX cable
  const open = await openPage(`${site}/show/`, true);
  await sleep(3000);
  check(await open.run('otp.dmx.kind') === 'open', 'no reply: Open DMX mode');
  const o = await open.run(`(() => { const w = __fake.writes.filter((x) => x.b.length === 513); const s = __fake.sig; return { frames: w.length, start: w.at(-1)?.b[0], breaks: s.filter((x) => x.break).length, opts: __fake.port.opts }; })()`);
  check(o.frames > 20 && o.start === 0 && o.breaks >= o.frames - 1, `513-byte frames, each after a break (${JSON.stringify(o)})`);
  check(o.opts.baudRate === 250000 && o.opts.stopBits === 2, 'opened at 250 kbaud, 8N2');
  check(await open.run(`__fake.sig.filter((x) => 'break' in x).every((x) => x.requestToSend === false)`), 'RTS cleared with every break');
  // frame k is break k, then write k: break k + 1 must come at least 30 ms after write k
  const gap = await open.run(`(() => { const w = __fake.writes.filter((x) => x.b.length === 513).map((x) => x.t); const b = __fake.sig.filter((x) => x.break).map((x) => x.t); let min = 1e9; for (let k = 1; k < Math.min(w.length + 1, b.length); k++) min = Math.min(min, b[k] - w[k - 1]); return Math.round(min); })()`);
  check(gap >= 29, `each break waits for the last frame to leave the wire (${gap} ms after the write)`);
  check(open.errors.length === 0, `no page errors (${open.errors.join(' | ')})`);
  await send('Target.closeTarget', { targetId: open.targetId });

  // ---------------------------------------------------------------- a cable that echoes what it sends
  const echo = await openPage(`${site}/show/`, true, 'window.__fakeEcho = true;');
  await sleep(2500);
  check(await echo.run('otp.dmx.kind') === 'open', 'an echo of the request is not taken for a Pro reply');
  check(echo.errors.length === 0, `no page errors (${echo.errors.join(' | ')})`);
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
