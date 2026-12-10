// Films the corridor previz into the walk-through video that browsers without WebGL play in its place
// (data/walkthrough.mp4 and its poster data/walkthrough.jpg). Run after `python site/make_site.py`, then build again:
//   node D:/OpenThePortal/promo/tools/gpulock.mjs node D:/OpenThePortal/property/tools/walkthrough.mjs
// It serves site/public on a local port, opens /?capture in headless Chrome on the GPU (ANGLE on D3D11), steps the
// page one frame at a time (corridors.html, window.__capture), saves each frame as a JPEG, then encodes with NVENC
// and mixes the sound: the ambient music under it all and Timecrow's line from the moment the mat is stepped on.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const ROOT = 'D:/OpenThePortal/property';
const PUBLIC = `${ROOT}/site/public`;
const OUT = `${ROOT}/data`;
const FRAMES = `${ROOT}/data/walkthrough-frames`;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const W = 1280, H = 720, SCALE = 1.5; // CSS size of the stage and the pixel ratio: 1920 x 1080 frames, encoded at 720p

// ---------------------------------------------------------------- the site, served locally
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg', '.json': 'application/json', '.ino': 'text/plain' };
const look = await fetch('https://otp-corridor.mattbrownthewebsite.com/api/look').then((r) => r.text()).catch(() => '{}');
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/api/look') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(look); return; }
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(PUBLIC, path));
  if (!file.startsWith(normalize(PUBLIC)) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- headless Chrome on the GPU, driven over CDP
const profile = mkdtempSync(join(tmpdir(), 'walkthrough-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
  '--mute-audio', `--window-size=${W + 100},${H + 200}`, 'about:blank',
], { stdio: 'ignore' });
let ws = null, nextId = 0;
const waiting = new Map(), listeners = [];
const onMessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) {
    const { resolve, reject } = waiting.get(msg.id);
    waiting.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  } else for (const l of listeners) l(msg);
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  waiting.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const event = (name, sessionId) => new Promise((r) => {
  const l = (msg) => { if (msg.method === name && msg.sessionId === sessionId) { listeners.splice(listeners.indexOf(l), 1); r(msg.params); } };
  listeners.push(l);
});

let code = 0;
try {
  let port = null;
  for (let i = 0; i < 100 && !port; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { /* not yet */ }
  }
  if (!port) throw new Error('Chrome did not open its debugging port');
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(webSocketDebuggerUrl);
  ws.onmessage = onMessage;
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: W + 100, height: H + 200, deviceScaleFactor: SCALE, mobile: false }, sessionId);
  const loaded = event('Page.loadEventFired', sessionId);
  await send('Page.navigate', { url: `${site}/?capture` }, sessionId);
  await loaded;
  // the stage pinned to 1280 x 720 at the top left, then wait for the 3D, its fonts (plan labels) and Timecrow's clips
  await run(`(async () => {
    const st = document.createElement('style');
    st.textContent = '.stage { position: fixed !important; left: 0; top: 0; width: ${W}px !important; height: ${H}px !important; max-width: none !important; aspect-ratio: auto !important; z-index: 9; border: 0 !important; }';
    document.head.append(st);
    for (let i = 0; i < 300 && !window.__capture; i++) await new Promise((r) => setTimeout(r, 100));
    if (!window.__capture) throw new Error(window.walkthrough ? 'the page fell back to the walk-through (no WebGL here?)' : 'no capture hook');
    await window.__capture.ready;
    await document.fonts.ready;
    await new Promise((r) => setTimeout(r, 800));
  })()`);
  const { frames, fps } = await run('({ frames: window.__capture.frames, fps: window.__capture.fps })');
  const gpu = await run(`(() => { const gl = document.getElementById('view').getContext('webgl2'); const i = gl && gl.getExtension('WEBGL_debug_renderer_info'); return i ? gl.getParameter(i.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()`);
  console.log(`rendering on ${gpu}: ${frames} frames at ${fps} fps`);
  if (/swiftshader|software|basic render/i.test(gpu)) throw new Error('not on the GPU');
  rmSync(FRAMES, { recursive: true, force: true });
  mkdirSync(FRAMES, { recursive: true });
  const t0 = Date.now();
  for (let i = 0; i < frames; i++) {
    const url = await run(`window.__capture.frame(${i})`);
    writeFileSync(join(FRAMES, `f_${String(i).padStart(5, '0')}.jpg`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    if (i % 150 === 0) console.log(`frame ${i}/${frames} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  const talkAt = await run('window.__capture.talkAt');
  if (!(talkAt > 0)) throw new Error('the walk never reached the mat');
  await send('Browser.close').catch(() => {});

  // ---------------------------------------------------------------- encode: NVENC, BT.709, music bed and the line
  // frame i shows the world at clock (i + 1) / fps, so the line starts one frame before talkAt
  const lineMs = Math.round((talkAt - 1 / fps) * 1000), dur = frames / fps;
  const ff = (args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' }); if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.error ?? r.status}`); };
  ff([
    '-framerate', String(fps), '-i', join(FRAMES, 'f_%05d.jpg'),
    '-stream_loop', '-1', '-i', `${ROOT}/data/ambient.mp3`,
    '-i', `${ROOT}/data/welcome-take.mp4`,
    '-filter_complex',
    `[1:a]aresample=48000,pan=stereo|c0=c0|c1=c0,volume=0.5,afade=t=in:d=1,afade=t=out:st=${(dur - 1.5).toFixed(2)}:d=1.5[m];` +
    `[2:a]aresample=48000,pan=stereo|c0=c0|c1=c0,adelay=${lineMs}:all=1,apad[l];` +
    '[m][l]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.89:level=0[a]',
    '-map', '0:v', '-map', '[a]',
    '-vf', 'scale=1280:720:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '26', '-b:v', '0', '-maxrate', '3M', '-bufsize', '6M', '-profile:v', 'high',
    '-c:a', 'aac', '-b:a', '160k', '-t', dur.toFixed(3), '-movflags', '+faststart', `${OUT}/walkthrough.new.mp4`,
  ]);
  // the poster: Timecrow with his curtain open, 5 s into the welcome
  const poster = Math.min(frames - 1, Math.round((talkAt + 5) * fps) - 1);
  ff(['-i', join(FRAMES, `f_${String(poster).padStart(5, '0')}.jpg`), '-vf', 'scale=1280:-2', '-q:v', '3', `${OUT}/walkthrough.new.jpg`]);
  renameSync(`${OUT}/walkthrough.new.mp4`, `${OUT}/walkthrough.mp4`);
  renameSync(`${OUT}/walkthrough.new.jpg`, `${OUT}/walkthrough.jpg`);
  rmSync(FRAMES, { recursive: true, force: true });
  console.log(`walkthrough.mp4 ${(statSync(`${OUT}/walkthrough.mp4`).size / 1e6).toFixed(1)} MB, ${dur.toFixed(1)} s, line at ${(lineMs / 1000).toFixed(2)} s; poster frame ${poster}`);
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  ws?.close();
  server.close();
  chrome.kill();
  await new Promise((r) => setTimeout(r, 500));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(code);
