/*
 * Renders the stills in public/renders from the hero's 3D scene, with each project's own design
 * (src/showcase.js) standing in for the hero building.
 *
 *   1. npm run dev -- --port 5196
 *   2. node scripts/render-stills.mjs            (all shots)
 *      node scripts/render-stills.mjs riverside  (only names containing "riverside")
 *
 * Needs Google Chrome. Each shot opens the site in photo mode (?cam=...) in a fresh headless
 * Chrome, waits for the scene to settle and saves a WebP. Edit SHOTS to change angles,
 * light or building height.
 */
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.OUT || join(ROOT, 'public', 'renders');
const BASE = process.env.BASE || 'http://localhost:5196/';
const WAIT = Number(process.env.WAIT) || 120000; // max time for the scene to settle
const W = 1600;
const H = 1200;

// cam = azimuth°, elevation°, distance, look-at height. light: 0 day, 1 blue hour. build: 0..1 (the site).
// model/bays/seed: the project's own design from src/showcase.js (same as its 3D card); mbuild: share
// of its floors built.
const SHOTS = [
  { name: 'riverside-dusk', floors: 8, model: 'penthouse', bays: 6, seed: 1, build: 1, light: 1, cam: [26, 7, 46, 6.2], fov: 34 },
  { name: 'riverside-day', floors: 8, model: 'penthouse', bays: 6, seed: 1, build: 1, light: 0, cam: [-36, 9, 44, 6.6], fov: 34 },
  { name: 'riverside-detail', floors: 8, model: 'penthouse', bays: 6, seed: 1, build: 1, light: 1, cam: [12, 4, 26, 6.6], fov: 30 },
  { name: 'hillcrest-now', floors: 12, model: 'tower', bays: 7, seed: 2, mbuild: 0.64, build: 0.47, light: 0, cam: [32, 16, 58, 8.5], fov: 34 },
  { name: 'hillcrest-finished', floors: 12, model: 'tower', bays: 7, seed: 2, build: 1, light: 1, cam: [22, 8, 58, 9.2], fov: 34 },
  { name: 'orchard-finished', floors: 6, model: 'terraced', bays: 5, seed: 3, build: 1, light: 0, cam: [28, 11, 40, 5], fov: 34 },
  { name: 'orchard-site', floors: 6, build: 0.03, light: 0, cam: [20, 34, 44, 1], fov: 34 },
];

const CHROME = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p));
if (!CHROME) throw new Error('Chrome not found. Set CHROME=/path/to/chrome');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function render(shot) {
  const q = new URLSearchParams({
    build: shot.build,
    light: shot.light,
    floors: shot.floors,
    cam: shot.cam.join(','),
    fov: shot.fov,
  });
  if (shot.model) {
    q.set('model', shot.model);
    q.set('bays', shot.bays);
    q.set('seed', shot.seed);
    q.set('mbuild', shot.mbuild ?? 1);
  }
  const port = 9400 + Math.floor(Math.random() * 500);
  const profile = join(tmpdir(), `vistara-render-${port}`);
  const proc = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--hide-scrollbars',
    `--user-data-dir=${profile}`,
    'about:blank',
  ]);
  let ws;
  try {
    for (let i = 0; i < 80 && !ws; i++) {
      await sleep(250);
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        const page = list.find((t) => t.type === 'page');
        if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
      } catch {}
    }
    if (!ws) throw new Error('Chrome did not start');
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('could not connect to Chrome'));
      setTimeout(() => reject(new Error('timed out connecting to Chrome')), 15000);
    });
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m);
        pending.delete(m.id);
      }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
    };
    const send = (method, params = {}) =>
      new Promise((r) => {
        const i = ++id;
        // Never hang on a stuck page: give up on a call after 60 s.
        const timer = setTimeout(() => {
          pending.delete(i);
          r({ error: { message: `${method} timed out` } });
        }, 60000);
        pending.set(i, (m) => {
          clearTimeout(timer);
          r(m);
        });
        ws.send(JSON.stringify({ id: i, method, params }));
      });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    // Freeze the drone's idle drift and the traffic for a clean frame.
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.navigate', { url: `${BASE}?${q}` });
    // The scene renders a few frames to settle, marks <html data-shot-ready="1"> and stops.
    let ready = false;
    for (let i = 0; i < WAIT / 500 && !ready; i++) {
      await sleep(500);
      const r = await send('Runtime.evaluate', { expression: "document.documentElement.dataset.shotReady === '1'" });
      ready = r.result?.result?.value === true;
    }
    if (!ready) throw new Error('scene did not finish rendering in photo mode');
    await sleep(1500);
    // The software renderer is slow; if a frame isn't ready yet, give it a moment and retry.
    let r;
    for (let i = 0; i < 4; i++) {
      r = await send('Page.captureScreenshot', { format: 'webp', quality: 86 });
      if (r.result?.data) break;
      await sleep(4000);
    }
    if (!r.result?.data) throw new Error('screenshot failed: ' + JSON.stringify(r.error));
    writeFileSync(join(OUT, `${shot.name}.webp`), Buffer.from(r.result.data, 'base64'));
    if (errors.length) console.warn(shot.name, 'page errors:', errors.join(' | '));
  } finally {
    ws?.close();
    // Close Chrome and all its helper processes (proc.kill() alone leaves them running on Windows).
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
    else proc.kill();
    await sleep(800);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }
}

const only = process.argv[2];
mkdirSync(OUT, { recursive: true });
for (const shot of SHOTS.filter((s) => !only || s.name.includes(only))) {
  try {
    await render(shot);
    console.log('saved', shot.name);
  } catch (err) {
    console.error('FAILED', shot.name, err.message);
    process.exitCode = 1;
  }
}
