// Checks the corridor previz in headless Chrome (on the GPU) for each way the 3D can fail: the walk-through video must
// take the stage, the 3D buttons must hide, and the video must load and play. Also checks the 3D still starts normally.
//   node D:/OpenThePortal/promo/tools/gpulock.mjs node D:/OpenThePortal/property/tools/fallback-check.mjs
// Serves site/public locally, so run `python site/make_site.py` first.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const PUBLIC = 'D:/OpenThePortal/property/site/public';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TYPES = { '.html': 'text/html; charset=utf-8', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg' };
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

const profile = mkdtempSync(join(tmpdir(), 'fallback-check-'));
const chrome = spawn(CHROME, ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
let port = null;
for (let i = 0; i < 100 && !port; i++) {
  await new Promise((r) => setTimeout(r, 100));
  try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { /* not yet */ }
}
const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let nextId = 0;
const waiting = new Map(), listeners = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) { const w = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? w.reject(new Error(msg.error.message)) : w.resolve(msg.result); }
  else for (const l of listeners) l(msg);
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  waiting.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});

const STATE = `(async () => {
  for (let i = 0; i < 50 && !window.started3d && !window.walkthrough; i++) await new Promise((r) => setTimeout(r, 100));
  const v = document.querySelector('#stage video');
  let played = false;
  if (v) {
    for (let i = 0; i < 50 && v.readyState < 1 && !v.error; i++) await new Promise((r) => setTimeout(r, 100));
    v.muted = true;
    try { await v.play(); await new Promise((r) => setTimeout(r, 600)); played = v.currentTime > 0.2; } catch (e) { played = String(e); }
  }
  const gl = document.getElementById('view').getContext('webgl2');
  return { started3d: !!window.started3d, walkthrough: !!window.walkthrough, lost: gl ? gl.isContextLost() : null, hidden: document.hidden, video: v ? { src: v.currentSrc, ready: v.readyState, w: v.videoWidth, h: v.videoHeight, error: v.error && v.error.code, played } : null,
    barHidden: document.querySelector('.bar').hidden, speedHidden: document.querySelector('.speed') ? document.querySelector('.speed').hidden : 'none' };
})()`;
const NO_WEBGL = `(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/i.test(t) ? null : g.call(this, t, ...a); }; })()`;
const NO_IMPORTMAP = `HTMLScriptElement.supports = () => false;`;

async function scenario(name, { path = '/', init, block, after, afterWait = 800, expect3d }) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Network.enable', {}, sessionId);
  if (block) await send('Network.setBlockedURLs', { urls: block }, sessionId);
  if (init) await send('Page.addScriptToEvaluateOnNewDocument', { source: init }, sessionId);
  await send('Page.navigate', { url: site + path }, sessionId);
  await new Promise((r) => setTimeout(r, 2500));
  const run = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  if (after) { await run(after); await new Promise((r) => setTimeout(r, afterWait)); }
  const s = await run(STATE);
  const ok = expect3d
    ? s.started3d && !s.walkthrough && !s.video && !s.barHidden && s.lost === false
    : s.walkthrough && s.video && s.video.ready >= 1 && s.video.w > 0 && s.video.played === true && s.barHidden && s.speedHidden !== false && /\/media\/walkthrough\.mp4$/.test(s.video.src);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${JSON.stringify(s)}`);
  await send('Target.closeTarget', { targetId });
  return ok;
}

let pass = true;
try {
  pass = (await scenario('3D starts normally', { expect3d: true })) && pass;
  pass = (await scenario('no WebGL', { init: NO_WEBGL })) && pass;
  pass = (await scenario('no WebGL, plan page', { path: '/plan/', init: NO_WEBGL })) && pass;
  pass = (await scenario('no import maps (old browser)', { init: NO_IMPORTMAP })) && pass;
  pass = (await scenario('three.js blocked', { block: ['*cdn.jsdelivr.net*', '*unpkg.com*'] })) && pass;
  const LOSE = `document.getElementById('view').getContext('webgl2').getExtension('WEBGL_lose_context')`;
  pass = (await scenario('GPU drops the 3D for good', { after: `${LOSE}.loseContext()`, afterWait: 4500 })) && pass;
  pass = (await scenario('GPU drops the 3D and gives it back', { after: `(async () => { const x = ${LOSE}; x.loseContext(); await new Promise((r) => setTimeout(r, 500)); x.restoreContext(); })()`, afterWait: 4500, expect3d: true })) && pass;
} finally {
  await send('Browser.close').catch(() => {});
  ws.close();
  server.close();
  chrome.kill();
  await new Promise((r) => setTimeout(r, 500));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(pass ? 'all passed' : 'some failed');
process.exit(pass ? 0 : 1);
