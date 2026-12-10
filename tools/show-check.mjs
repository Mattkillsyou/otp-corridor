// Checks the tunnel show (/show/ and /show/panel/) end to end without the real box: serves site/public, opens the
// show in headless Chrome on the GPU with a fake Web Serial DMX box that records every byte, then walks it through
// SHOW, a welcome, WORK, OFF, a fixture test and raw channels, and an Open DMX cable. Run after `python site/make_site.py`:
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
  const port = new Port(), serial = new EventTarget();
  serial.getPorts = async () => [port];
  serial.requestPort = async () => port;
  Object.defineProperty(Navigator.prototype, 'serial', { get: () => serial, configurable: true });
  window.__fake = { writes, sig, port };
})();`;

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
  return { run, key, errors, targetId };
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
  const show = await openPage(`${site}/show/`);
  await sleep(2500);
  const first = await show.run('Array.from(__fake.writes[0]?.b ?? [])');
  check(JSON.stringify(first) === JSON.stringify([0x7e, 3, 2, 0, 0, 0, 0xe7]), 'asks the box for its parameters first (label 3)');
  const pkt = await show.run('(() => { const b = __fake.writes.at(-1).b; return { n: b.length, head: Array.from(b.slice(0, 5)), tail: b[b.length - 1] }; })()');
  check(pkt.n === 518 && JSON.stringify(pkt.head) === JSON.stringify([0x7e, 6, 1, 2, 0]) && pkt.tail === 0xe7, `sends Pro label 6 packets (${JSON.stringify(pkt)})`);
  const rate = await show.run('(() => { const w = __fake.writes.filter((x) => x.b.length === 518); const s = w.slice(-40); return (s.length - 1) / ((s.at(-1).t - s[0].t) / 1000); })()');
  check(rate > 25 && rate < 45, `frame rate ${rate.toFixed(1)} per second`);
  check(await show.run('otp.dmx.kind') === 'pro', 'detects the Pro protocol');

  // ---------------------------------------------------------------- SHOW: the chase and the steel blue
  await show.run(REC);
  await sleep(15000);
  const rec = await show.run('__rec');
  const peaks = [0, 1, 2, 3, 4, 5].map((i) => { let best = { v: -1, t: 0 }; for (const r of rec) if (r.o[i][3] > best.v) best = { v: r.o[i][3], t: r.t }; return best; });
  const lows = [0, 1, 2, 3, 4, 5].map((i) => Math.min(...rec.map((r) => r.o[i][3])));
  check(peaks.every((p, i) => p.v >= Math.round(0.7 * [1, 1, 1, 1, 0.9, 0.85][i] * 255) - 1), `Optis peak at the chase level (${peaks.map((p) => p.v)})`);
  check(lows.every((l) => l === Math.round(0.08 * 255)), `Optis rest on the ember (${lows})`);
  const firstRise = (i, after) => rec.find((r, k) => k > 0 && r.t > after && r.o[i][3] > 140 && rec[k - 1].o[i][3] <= 140)?.t;
  const t0 = firstRise(0, 0);
  const rises = [0, 1, 2, 3, 4, 5].map((i) => firstRise(i, t0 - 0.05) - t0);
  const steps = rises.slice(1).map((r, i) => r - rises[i]);
  check(steps.every((s) => Math.abs(s - 0.762) < 0.08), `the pulse steps door to party every 0.76 s at 4 m/s (${steps.map((s) => s.toFixed(2))})`);
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1);
  check(near(rec.at(-1).o[0].slice(0, 3), [255, 128, 41]), `O1 is warm (${rec.at(-1).o[0].slice(0, 3)})`);
  check(near(rec.at(-1).o[5].slice(0, 3), [64, 115, 255]), `O6 is deep blue (${rec.at(-1).o[5].slice(0, 3)})`);
  const snow = rec.map((r) => r.p[4]);
  check(snow.every((c) => JSON.stringify(c) === JSON.stringify([8, 23, 51])), `snow pars hold steel blue at 20 percent (${snow[0]})`);
  const gapPeak = Math.max(...rec.map((r) => r.p[0][2])), gapRise = rec.find((r, k) => k > 0 && r.t > t0 && r.p[0][2] > 200 && rec[k - 1].p[0][2] <= 200)?.t - t0;
  check(gapPeak >= 249 && Math.abs(gapRise - 6 * 0.762) < 0.1, `the GAP pars end the run (peak ${gapPeak}, ${gapRise?.toFixed(2)} s after O1)`);

  // ---------------------------------------------------------------- START, then a welcome from the mat
  await show.run(`document.getElementById('go').click()`, true);
  await sleep(1500);
  check(await show.run(`!document.getElementById('idle').paused && document.getElementById('gate').hidden`), 'START plays the idle loop');
  await show.run(REC);
  await show.key('a');
  await sleep(14000);
  const w = await show.run('__rec');
  const at = (s) => w.reduce((best, r) => (Math.abs(r.t - s) < Math.abs(best.t - s) ? r : best));
  check(JSON.stringify(at(0.8).p[4]) === JSON.stringify([2, 6, 13]), `pars dip to 5 percent (${at(0.8).p[4]})`);
  const flash = w.filter((r) => r.o.every((o) => o.join() === '255,255,255,255'));
  check(flash.length > 0 && flash[0].t > 1.2 && flash[0].t < 1.6, `Optis flash white on the BOO (${flash[0]?.t.toFixed(2)} s)`);
  check(JSON.stringify(at(5).p[0]) === JSON.stringify([4, 8, 13]), `GAP pars stay dipped through the welcome (${at(5).p[0]})`);
  check(JSON.stringify(at(13.5).p[4]) === JSON.stringify([8, 23, 51]), `pars back up after the welcome (${at(13.5).p[4]})`);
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
  const sw = await pan.run(`getComputedStyle(document.querySelector('#strip .cell i')).backgroundColor`);
  check(sw !== 'rgb(0, 0, 0)', `panel strip shows live colour (${sw})`);
  const bgRate = await show.run(`new Promise((r) => { const n = __fake.writes.length; setTimeout(() => r({ fps: (__fake.writes.length - n) / 2, hidden: document.hidden }), 2000); })`);
  check(bgRate.fps > 25, `frames keep coming with the show tab behind the panel (${JSON.stringify(bgRate)})`);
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
  check(f[4] >= 20 && f[123] >= 13 && f[121] < f[123], `SHOW comes back (${f.slice(1, 5)} ${f.slice(121, 124)})`);
  await pan.run(`(() => { const s = [...document.querySelectorAll('.sw')].find((l) => l.textContent === 'SNOW').querySelector('input'); s.value = '#ff0000'; s.dispatchEvent(new Event('input')); })()`);
  await sleep(300);
  f = await show.run(LAST);
  check(f[121] >= 13 && f[122] === 0 && f[123] === 0, `picking red for SNOW turns the snow pars red (${f.slice(121, 124)})`);
  await pan.run(`[...document.querySelectorAll('.sws .btn')].find((b) => b.textContent === 'RESET').click()`, true);
  await sleep(300);
  f = await show.run(LAST);
  check(f[121] < f[123] && f[123] >= 13, `RESET brings the steel blue back (${f.slice(121, 124)})`);
  await pan.run(`(() => { const s = document.querySelector('#optis select'); s.value = 'R G B 0 0 0 D'; s.dispatchEvent(new Event('change')); })()`);
  await sleep(300);
  f = await show.run(LAST);
  check(f[4] === 0 && f[5] === 0 && f[6] === 0 && f[7] >= 20, `Optis in 7-ch mode get macro, strobe and mode at 0 and the dimmer on 7 (${f.slice(1, 8)})`);
  const clash = await pan.run(`document.querySelectorAll('#optis .clash').length`);
  check(clash === 0, 'no address clash with 7-ch Optis 10 apart');
  await pan.run(`(() => { const s = document.querySelector('#optis select'); s.value = 'R G B D'; s.dispatchEvent(new Event('change')); const a = document.querySelectorAll('#optis input[type=number]'); a[1].value = 3; a[1].dispatchEvent(new Event('change')); })()`);
  await sleep(200);
  check(await pan.run(`document.querySelectorAll('#optis .clash').length`) === 2, 'O1 and O2 overlapping get marked');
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
