// Checks `node tools/pi.mjs panel`, the relay that gives the Pi's headless show its panel: headless Chrome on the GPU
// stands in for the Pi (the show at /nbc/?kiosk from site/public, remote debugging on), the relay talks to it as it
// would through SSH, and the panel it serves (another origin, as on a phone) drives the show: it sees the show's
// state, a fader's setting lands on the "Pi" and takes effect, and a button's message reaches it. Run after
// `python site/make_site.py`:
//   node D:/OpenThePortal/promo/tools/gpulock.mjs node D:/OpenThePortal/property/tools/pi-panel-check.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, '..', 'site', 'public');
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

const DEBUG = 9400 + Math.floor(Math.random() * 200), PANEL = 8800 + Math.floor(Math.random() * 200);
const profile = mkdtempSync(join(tmpdir(), 'show-check-pipanel-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', `--remote-debugging-port=${DEBUG}`,
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--window-size=1280,720',
  '--autoplay-policy=no-user-gesture-required', `${site}/nbc/?kiosk`,
], { stdio: 'ignore' });
let relay = null, code = 0;
const log = [];
try {
  let list = null;
  for (let i = 0; i < 100 && !list; i++) { await sleep(200); try { list = await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json(); } catch { /* not yet */ } }
  // a CDP session on a page of this Chrome
  const attach = async (match) => {
    let t = null;
    for (let i = 0; i < 50 && !t; i++) { t = (await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json()).find((x) => x.type === 'page' && match(x.url)); if (!t) await sleep(200); }
    const ws = new WebSocket(t.webSocketDebuggerUrl), wait = new Map();
    let id = 0;
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
    return { send, run, close: () => ws.close() };
  };
  const pi = await attach((u) => u.includes('/nbc/?kiosk'));
  for (let i = 0; i < 60 && !(await pi.run(`document.getElementById('gate').hidden`)); i++) await sleep(500);
  check(await pi.run(`document.getElementById('gate').hidden`), 'the stand-in Pi runs the show by itself');

  relay = spawn(process.execPath, [join(HERE, 'pi.mjs'), 'panel'], { env: { ...process.env, PI_CDP: `http://127.0.0.1:${DEBUG}`, PI_SITE: site, PANEL_PORT: String(PANEL) } });
  relay.stdout.on('data', (d) => log.push(String(d)));
  relay.stderr.on('data', (d) => log.push(String(d)));
  for (let i = 0; i < 50 && !/the Pi's page/.test(log.join('')); i++) await sleep(200);
  check(/the Pi's page/.test(log.join('')), `the relay finds the Pi's page (${log.join('').trim().replace(/\s+/g, ' ')})`);

  // the panel, from the relay (localhost: another origin than the show's)
  await (await fetch(`http://127.0.0.1:${DEBUG}/json/new?${encodeURIComponent(`http://localhost:${PANEL}/nbc/panel/`)}`, { method: 'PUT' })).json();
  const pan = await attach((u) => u.startsWith(`http://localhost:${PANEL}/nbc/panel/`));
  let seen = '';
  for (let i = 0; i < 40; i++) { await sleep(250); seen = await pan.run(`document.getElementById('s-show')?.textContent ?? ''`); if (seen && !['CLOSED', 'PRESS START', '-'].includes(seen)) break; }
  check(seen && !['CLOSED', 'PRESS START', '-'].includes(seen), `the panel sees the Pi's show (${seen})`);

  // a fader: the picture's size
  const before = await pi.run('cfg.pic.size');
  const to = before === 0.8 ? 0.85 : 0.8;
  await pan.run(`(() => { const f = document.getElementById('f-pic-size'); f.value = ${to}; f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  let size = null, css = '';
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    size = await pi.run('cfg.pic.size');
    css = await pi.run(`getComputedStyle(document.documentElement).getPropertyValue('--size').trim()`);
    if (size === to) break;
  }
  check(size === to && Number(css) === to && JSON.parse(await pi.run(`localStorage.getItem('otp-show')`)).pic.size === to, `a fader's setting lands on the Pi and takes effect (size ${before} to ${size}, --size ${css})`);

  // a button: the look OFF, then SHOW again
  await pan.run(`document.querySelector('[data-look="off"]').click(), true`);
  let look = '';
  for (let i = 0; i < 20 && look !== 'off'; i++) { await sleep(250); look = await pi.run('otp.show.look'); }
  check(look === 'off', `a button's message reaches the Pi (look ${look})`);
  await pan.run(`document.querySelector('[data-look="show"]').click(), true`);
  for (let i = 0; i < 20 && look !== 'show'; i++) { await sleep(250); look = await pi.run('otp.show.look'); }
  check(look === 'show', `and back (look ${look})`);

  // a second panel opens with the Pi's settings, not its own
  await pan.run(`location.reload(), true`);
  await sleep(2000);
  const pan2 = await attach((u) => u.startsWith(`http://localhost:${PANEL}/nbc/panel/`));
  check(Number(await pan2.run(`document.getElementById('f-pic-size').value`)) === to, 'a panel opened again shows the Pi\'s settings');
  pan2.close(); pi.close();
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  relay?.kill();
  chrome.kill();
  server.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold it */ }
}
console.log(fails.length ? `${fails.length} FAILED` : 'all passed');
process.exit(code || (fails.length ? 1 : 0));
