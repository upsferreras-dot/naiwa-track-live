#!/usr/bin/env node
/**
 * Headless Chromium/Edge CDP end-to-end verifier for naiwa-track-live (v9).
 * Uses Node.js built-in fetch + WebSocket (no extra npm dependencies required).
 *
 * Usage:
 *   node tests/e2e/verify.mjs --out <dir> [--width 540 --height 960 --dpr 2] [--mode built|url] [--url http://127.0.0.1:5173] [--query "?stats=1&ws=0"]
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..', '..');
const DIST_DIR = join(PROJECT_ROOT, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.fbx': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function parseArgs(argv) {
  const opts = {
    out: process.env.SCREENSHOT_DIR || join(__dirname, 'screenshots'),
    width: 540,
    height: 960,
    dpr: 2,
    mode: 'built',
    url: '',
    chrome: process.env.CHROME_PATH || '',
    query: '?stats=1&ws=0',
    report: '',
    skipStress: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--out') opts.out = resolve(next());
    else if (arg === '--width') opts.width = Number(next());
    else if (arg === '--height') opts.height = Number(next());
    else if (arg === '--dpr') opts.dpr = Number(next());
    else if (arg === '--mode') opts.mode = next();
    else if (arg === '--url') opts.url = next();
    else if (arg === '--chrome') opts.chrome = next();
    else if (arg === '--query') opts.query = next();
    else if (arg === '--report') opts.report = resolve(next());
    else if (arg === '--skip-stress') opts.skipStress = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tests/e2e/verify.mjs --out <dir> [--width 540 --height 960 --dpr 2] [--mode built|url] [--url http://...] [--chrome <exe>] [--query "?stats=1&ws=0"] [--report <file.json>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!opts.report) opts.report = join(opts.out, 'e2e_report.json');
  return opts;
}

function findBrowserExecutable(explicitPath) {
  if (explicitPath) {
    if (!existsSync(explicitPath)) throw new Error(`Specified browser not found: ${explicitPath}`);
    return explicitPath;
  }

  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localAppData = process.env.LOCALAPPDATA || '';

  const candidates = [
    join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localAppData ? join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium/Chrome/Edge executable found. Pass --chrome <path> or set CHROME_PATH.');
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createNetServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolvePort(port)));
    });
  });
}

function startStaticServer(rootDir) {
  if (!existsSync(join(rootDir, 'index.html'))) {
    throw new Error(`Built app not found at ${rootDir}/index.html. Run "npm run build" first.`);
  }

  const server = createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(reqUrl.pathname);
      if (pathname === '/') pathname = '/index.html';

      const safePath = normalize(join(rootDir, pathname));
      if (!safePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      let filePath = safePath;
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        const htmlCandidate = `${filePath}.html`;
        if (existsSync(htmlCandidate) && !statSync(htmlCandidate).isDirectory()) {
          filePath = htmlCandidate;
        } else if (!extname(pathname)) {
          filePath = join(rootDir, 'index.html');
        } else {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
      }

      const ext = extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(readFileSync(filePath));
    } catch (err) {
      res.writeHead(500);
      res.end(String(err));
    }
  });

  return new Promise((resolveServer, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolveServer({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logStep = (msg) => console.error(`[e2e ${new Date().toISOString().slice(11, 19)}] ${msg}`);

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
        return;
      }
      if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}, timeoutMs = 60000) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          rej(new Error(`CDP timeout after ${timeoutMs}ms on ${method}`));
        }
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          res(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          rej(err);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, awaitPromise = true, timeoutMs = 60000) {
    const result = await this.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise,
      },
      timeoutMs,
    );
    if (result.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(result.exceptionDetails)}`);
    }
    return result.result?.value;
  }

  async screenshot(filePath) {
    const result = await this.send('Page.captureScreenshot', { format: 'png' }, 60000);
    const buf = Buffer.from(result.data, 'base64');
    writeFileSync(filePath, buf);
    return buf.length;
  }

  close() {
    if (this.ws && this.ws.readyState < 2) {
      this.ws.close();
    }
  }
}

async function waitForDevTools(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (resp.ok) return await resp.json();
    } catch {
      // Retry until Chrome binds the port.
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for Chrome DevTools on port ${port}`);
}

async function openTargetSession(port, url) {
  const resp = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, {
    method: 'PUT',
  });
  if (!resp.ok) {
    throw new Error(`Failed to open CDP target for ${url}: HTTP ${resp.status}`);
  }
  const target = await resp.json();
  const session = new CdpSession(target.webSocketDebuggerUrl);
  await session.connect();
  return { target, session };
}

function attachTelemetry(session, bucket) {
  session.on('Runtime.consoleAPICalled', (params) => {
    const text = (params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
    if (params.type === 'error') bucket.consoleErrors.push(text);
    else if (params.type === 'warning') bucket.consoleWarnings.push(text);
  });
  session.on('Runtime.exceptionThrown', (params) => {
    const detail = params.exceptionDetails || {};
    bucket.pageErrors.push(detail.exception?.description || detail.text || JSON.stringify(detail));
  });
  session.on('Log.entryAdded', (params) => {
    const entry = params.entry || {};
    if (entry.level === 'error') {
      const info = `${entry.source || 'log'}: ${entry.text || ''} (${entry.url || ''})`;
      if (entry.url && entry.url.includes('/ws')) bucket.wsNotices.push(info);
      else if (entry.url && entry.url.includes('favicon.ico')) bucket.favicon404s.push(info);
      else if (entry.url && entry.url.includes('/audio/')) bucket.audio404s.push(info);
      else bucket.logErrors.push(info);
    }
  });
  session.on('Network.responseReceived', (params) => {
    const resp = params.response || {};
    if (resp.url.includes('/models/') || resp.url.includes('rules.json') || resp.url.includes('/audio/')) {
      bucket.assetResponses.push({ url: resp.url, status: resp.status, mimeType: resp.mimeType });
    }
    if (resp.status >= 400 && !resp.url.includes('/api/')) {
      if (resp.url.includes('favicon.ico')) bucket.favicon404s.push(`HTTP ${resp.status} ${resp.url}`);
      else if (resp.url.includes('/audio/')) bucket.audio404s.push(`HTTP ${resp.status} ${resp.url}`);
      else bucket.httpErrors.push({ url: resp.url, status: resp.status });
    }
  });
  session.on('Network.loadingFailed', (params) => {
    if (!params.canceled) {
      bucket.networkFailures.push({ errorText: params.errorText, type: params.type });
    }
  });
}

function checkStaticAssets() {
  const result = {
    statsJsonPresent: false,
    attributionPresent: false,
    bgmReadmePresent: false,
    previews: [],
    statsSummary: null,
    attributionIssues: [],
  };

  const statsPath = join(PROJECT_ROOT, 'public', 'models', 'stats.json');
  if (existsSync(statsPath)) {
    result.statsJsonPresent = true;
    const stats = JSON.parse(readFileSync(statsPath, 'utf8'));
    result.statsSummary = {
      modelFile: stats?.modelFile ?? null,
      license: stats?.license ?? null,
      facing: stats?.facing ?? stats?.naiwaV9?.facing ?? null,
      needsFlipY180: stats?.needsFlipY180 ?? stats?.naiwaV9?.needsFlipY180 ?? null,
      scaleToTargetHeight: stats?.scaleToTargetHeight ?? stats?.naiwaV9?.scaleToTargetHeight ?? null,
      groundOffsetY: stats?.groundOffsetY ?? stats?.naiwaV9?.groundOffsetY ?? null,
      scaledGroundOffsetY: stats?.scaledGroundOffsetY ?? stats?.naiwaV9?.scaledGroundOffsetY ?? null,
      headAnchor: stats?.headAnchor ?? stats?.naiwaV9?.headInfo?.headAnchor ?? null,
      tris: stats?.naiwaV9?.tris ?? stats?.tris ?? null,
      verts: stats?.naiwaV9?.totalVerts ?? null,
      bytes: stats?.naiwaV9?.bytes ?? null,
      jointCount: stats?.naiwaV9?.jointCount ?? null,
      morphTargetCount: stats?.naiwaV9?.morphTargetCount ?? null,
      clipNames: stats?.naiwaV9?.clips ? Object.keys(stats.naiwaV9.clips) : (Array.isArray(stats?.naiwaV9?.animations) ? stats.naiwaV9.animations.map((a) => a.name) : null),
      santaHatTris: stats?.santaHat?.totalTris ?? null,
      eggTris: stats?.naidanEgg?.report?.totalTris ?? null,
    };
  }

  const attrPath = join(PROJECT_ROOT, 'public', 'models', 'ATTRIBUTION.md');
  if (existsSync(attrPath)) {
    result.attributionPresent = true;
    const text = readFileSync(attrPath, 'utf8');
    if (!text.includes('NaiwaFrog_3D_OpenSource')) {
      result.attributionIssues.push('Missing upstream source NaiwaFrog_3D_OpenSource');
    }
    if (!text.includes('lanlanyangyang')) {
      result.attributionIssues.push('Missing author credit lanlanyangyang');
    }
    if (!text.includes('CC BY-NC 4.0')) {
      result.attributionIssues.push('Missing CC BY-NC 4.0 license');
    }
    if (!text.includes('non-commercial') && !text.includes('非商业')) {
      result.attributionIssues.push('Missing non-commercial restriction notice');
    }
    if (/licensed under MIT|MIT license|CC0 public domain/i.test(text)) {
      result.attributionIssues.push('Incorrectly claims MIT or CC0 license');
    }
  }

  const bgmReadmePath = join(PROJECT_ROOT, 'public', 'audio', 'bgm', 'README.md');
  result.bgmReadmePresent = existsSync(bgmReadmePath);

  const previewDir = join(PROJECT_ROOT, 'Art', 'Blender', 'previews');
  if (existsSync(previewDir)) {
    for (const name of ['front.png', 'front_with_hat.png', 'back.png', 'side.png', 'egg_preview.png']) {
      const p = join(previewDir, name);
      result.previews.push({
        name,
        path: p,
        exists: existsSync(p),
        bytes: existsSync(p) ? statSync(p).size : 0,
      });
    }
  }

  return result;
}

async function waitForAppReady(session, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await session.eval(`(() => {
      const canvas = document.querySelector('canvas');
      const rect = canvas ? canvas.getBoundingClientRect() : null;
      const perf = performance.getEntriesByType('resource').map((e) => e.name);
      const loadedModels = perf.filter((n) => /\\.glb($|\\?)/.test(n));
      return {
        readyState: document.readyState,
        hasCanvas: Boolean(canvas && rect && rect.width > 0 && rect.height > 0),
        canvasWidth: rect?.width || 0,
        canvasHeight: rect?.height || 0,
        loadedModels,
        textLength: (document.body?.innerText || '').trim().length,
      };
    })()`);

    const hasV9 = state.loadedModels.some((u) => u.includes('naiwa_v9.glb'));
    const hasHat = state.loadedModels.some((u) => u.includes('santa_hat.glb'));
    const hasEgg = state.loadedModels.some((u) => u.includes('naidan_egg.glb'));
    if (state.readyState === 'complete' && state.hasCanvas && hasV9 && hasHat && hasEgg) {
      return state;
    }
    await sleep(350);
  }
  throw new Error('Timed out waiting for WebGL canvas, naiwa_v9.glb, santa_hat.glb, and naidan_egg.glb to load.');
}

async function waitRaf(session, frames = 5) {
  await session.eval(
    `new Promise((resolve) => {
      let count = 0;
      const step = () => {
        count += 1;
        if (count >= ${frames}) resolve(count);
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    })`,
    true,
    90000,
  );
}

async function sampleFps(session, durationMs = 2500) {
  return await session.eval(
    `new Promise((resolve) => {
      let frames = 0;
      const start = performance.now();
      const tick = (now) => {
        frames += 1;
        if (now - start >= ${durationMs}) {
          const elapsed = Math.max(1, now - start);
          resolve({ fps: Number(((frames * 1000) / elapsed).toFixed(2)), frames, elapsedMs: Math.round(elapsed) });
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    })`,
    true,
    60000,
  );
}

async function sendControl(senderSession, payload) {
  await senderSession.eval(`(() => {
    const ch = new BroadcastChannel('naiwa-control');
    ch.postMessage({
      channel: 'naiwa-control',
      payload: ${JSON.stringify(payload)},
      timestamp: Date.now(),
    });
    setTimeout(() => ch.close(), 50);
    return true;
  })()`);
}

async function readHudText(session) {
  return await session.eval(`(() => {
    const text = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
    const queueMatch = text.match(/排队中\\s*[:：]?\\s*(\\d+)/);
    const fpsMatch = text.match(/([\\d.]+)\\s*FPS/i) || text.match(/FPS\\s*[:：]?\\s*([\\d.]+)/i);
    const runnerMatch = text.match(/(\\d+)\\s*\\/\\s*(\\d+)/);
    const eggMatch = text.match(/蛋\\s*(\\d+)/);
    return {
      text: text.slice(0, 700),
      queueCount: queueMatch ? Number(queueMatch[1]) : null,
      hudFps: fpsMatch ? Number(fpsMatch[1]) : null,
      runnerRatio: runnerMatch ? runnerMatch[0] : null,
      eggCount: eggMatch ? Number(eggMatch[1]) : null,
    };
  })()`);
}

function makeTelemetryBucket() {
  return {
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    logErrors: [],
    httpErrors: [],
    networkFailures: [],
    wsNotices: [],
    favicon404s: [],
    audio404s: [],
    assetResponses: [],
  };
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(opts.out, { recursive: true });

  const browserExe = findBrowserExecutable(opts.chrome);
  const debugPort = await getFreePort();
  const profileDir = mkdtempSync(join(tmpdir(), 'naiwa-e2e-v9-'));

  let staticServer = null;
  let chromeProc = null;
  let mainSession = null;
  let controlSession = null;

  const report = {
    timestamp: new Date().toISOString(),
    browserExecutable: browserExe,
    browserVersion: null,
    viewport: { width: opts.width, height: opts.height, dpr: opts.dpr },
    mode: opts.mode,
    baseUrl: '',
    appUrl: '',
    controlUrl: '',
    controlPageLoaded: false,
    controlPageInfo: null,
    controlPageErrors: [],
    staticAssets: checkStaticAssets(),
    readyState: null,
    webgl: null,
    fpsBaseline: null,
    fpsDuringStress: null,
    fetchCounts: {},
    stressQueue: {
      peakObserved: null,
      peakHudText: null,
      postDrainObserved: null,
    },
    screenshots: [],
    telemetry: makeTelemetryBucket(),
    passed: false,
    failures: [],
  };

  try {
    if (opts.mode === 'url') {
      if (!opts.url) throw new Error('--mode url requires --url <http://...>');
      report.baseUrl = opts.url.replace(/\/$/, '');
    } else if (opts.mode === 'built') {
      staticServer = await startStaticServer(DIST_DIR);
      report.baseUrl = staticServer.url;
    } else {
      throw new Error(`Unsupported --mode "${opts.mode}". Use "built" or "url".`);
    }

    report.appUrl = `${report.baseUrl}/${opts.query}`;
    report.controlUrl = `${report.baseUrl}/control.html`;

    const chromeArgs = [
      '--headless=new',
      '--disable-gpu-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-dev-shm-usage',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      `--window-size=${opts.width},${opts.height}`,
      'about:blank',
    ];

    logStep(`Launching browser: ${browserExe}`);
    chromeProc = spawn(browserExe, chromeArgs, { stdio: 'ignore' });
    const versionInfo = await waitForDevTools(debugPort);
    report.browserVersion = versionInfo.Browser;
    logStep(`Connected to ${versionInfo.Browser}`);

    const { session: main } = await openTargetSession(debugPort, 'about:blank');
    mainSession = main;
    await mainSession.send('Page.enable');
    await mainSession.send('Runtime.enable');
    await mainSession.send('Log.enable');
    await mainSession.send('Network.enable');
    await mainSession.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: opts.dpr,
      mobile: false,
    });
    attachTelemetry(mainSession, report.telemetry);

    logStep(`Navigating to ${report.appUrl}`);
    await mainSession.send('Page.navigate', { url: report.appUrl });
    report.readyState = await waitForAppReady(mainSession, 90000);
    logStep(`App ready: canvas ${report.readyState.canvasWidth}x${report.readyState.canvasHeight}, models=${report.readyState.loadedModels.length}`);
    // Wait for GLB decode + SkeletonUtils clones + first several frames
    await waitRaf(mainSession, 4);
    await sleep(400);

    report.webgl = await mainSession.eval(`(() => {
      const c = document.querySelector('canvas');
      if (!c) return { ok: false };
      const g = c.getContext('webgl2') || c.getContext('webgl');
      if (!g) return { ok: false, reason: 'no-context' };
      const ext = g.getExtension('WEBGL_debug_renderer_info');
      return {
        ok: true,
        webgl2: typeof WebGL2RenderingContext !== 'undefined' && g instanceof WebGL2RenderingContext,
        drawingBufferWidth: g.drawingBufferWidth,
        drawingBufferHeight: g.drawingBufferHeight,
        renderer: ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER),
      };
    })()`);

    // Verify /control.html in a second tab and use it as a real cross-tab BroadcastChannel sender.
    const controlTelemetry = makeTelemetryBucket();
    const { session: ctrl } = await openTargetSession(debugPort, 'about:blank');
    controlSession = ctrl;
    await controlSession.send('Page.enable');
    await controlSession.send('Runtime.enable');
    await controlSession.send('Log.enable');
    await controlSession.send('Network.enable');
    attachTelemetry(controlSession, controlTelemetry);
    logStep(`Opening control page: ${report.controlUrl}`);
    await controlSession.send('Page.navigate', { url: report.controlUrl });
    await sleep(900);
    const controlInfo = await controlSession.eval(`(() => {
      const text = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
      return {
        readyState: document.readyState,
        title: document.title,
        buttonCount: document.querySelectorAll('button').length,
        hasLollipop: text.includes('棒棒糖'),
        hasFlower: text.includes('鲜花'),
        hasPalmFist: text.includes('上掌下拳'),
        hasStifle: text.includes('憋笑'),
        hasStumble: text.includes('踉跄'),
        hasBgmControls: text.includes('BGM'),
        hasBasePose: text.includes('基础姿态') || text.includes('慢走'),
        textSample: text.slice(0, 260),
      };
    })()`);
    report.controlPageLoaded = controlInfo.readyState === 'complete' && controlInfo.buttonCount > 0;
    report.controlPageInfo = controlInfo;
    report.controlPageErrors = [
      ...controlTelemetry.consoleErrors,
      ...controlTelemetry.pageErrors,
      ...controlTelemetry.httpErrors.map((e) => `HTTP ${e.status} ${e.url}`),
      ...controlTelemetry.favicon404s,
      ...controlTelemetry.audio404s,
    ];
    logStep(`Control page loaded=${report.controlPageLoaded} buttons=${controlInfo.buttonCount} errors=${report.controlPageErrors.length}`);

    // Restore focus to main tab so rAF stays unthrottled.
    await mainSession.send('Page.bringToFront');
    await mainSession.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});

    const sender = report.controlPageLoaded ? controlSession : mainSession;

    // Sample baseline FPS (with v9 103k-tri skinned runners).
    logStep('Sampling baseline FPS...');
    report.fpsBaseline = await sampleFps(mainSession, 3000);
    logStep(`Baseline FPS: ${report.fpsBaseline.fps} (${report.fpsBaseline.frames} frames / ${report.fpsBaseline.elapsedMs}ms)`);

    const capture = async (fileName, note) => {
      const fullPath = join(opts.out, fileName);
      logStep(`Capturing ${fileName}...`);
      const bytes = await mainSession.screenshot(fullPath);
      const hud = await readHudText(mainSession);
      logStep(`Saved ${fileName} (${bytes} B) queue=${hud.queueCount} fps=${hud.hudFps} runners=${hud.runnerRatio} eggs=${hud.eggCount}`);
      report.screenshots.push({ fileName, path: fullPath, bytes, note, hud });
      return { fullPath, bytes, hud };
    };

    const resetEffects = async () => {
      await sendControl(sender, { kind: 'reset_round' });
      await waitRaf(mainSession, 3);
    };

    // 1. Default rainy track running state (v9 run clip, 12 seeded runners).
    await waitRaf(mainSession, 4);
    await capture('01_default_rain_track.png', 'default rainy track v9 run state');

    // 2. Heart gift ("小心心") -> sprint 1.45s @ 1.45x closeup.
    await sendControl(sender, {
      kind: 'live_event',
      event: {
        id: `e2e-heart-join-${Date.now()}`,
        type: 'join',
        userId: 'e2e_heart_hero',
        nickname: '小心心测试蛙',
        timestamp: Date.now(),
        source: 'mock',
      },
    });
    await waitRaf(mainSession, 2);
    await sendControl(sender, {
      kind: 'live_event',
      event: {
        id: `e2e-heart-gift-${Date.now()}`,
        type: 'gift',
        userId: 'e2e_heart_hero',
        nickname: '小心心测试蛙',
        giftKey: 'heart',
        giftName: '小心心',
        giftCount: 1,
        diamondCount: 1,
        timestamp: Date.now(),
        source: 'mock',
      },
    });
    await waitRaf(mainSession, 6);
    await capture('02_sprint_heart_145.png', 'heart gift sprint 1.45s closeup');

    // 3. Beer gift ("大啤酒") -> single laugh 2.0s closeup.
    await resetEffects();
    await sendControl(sender, {
      kind: 'live_event',
      event: {
        id: `e2e-beer-join-${Date.now()}`,
        type: 'join',
        userId: 'e2e_beer_hero',
        nickname: '大啤酒测试蛙',
        timestamp: Date.now(),
        source: 'mock',
      },
    });
    await waitRaf(mainSession, 2);
    await sendControl(sender, {
      kind: 'live_event',
      event: {
        id: `e2e-beer-gift-${Date.now()}`,
        type: 'gift',
        userId: 'e2e_beer_hero',
        nickname: '大啤酒测试蛙',
        giftKey: 'beer',
        giftName: '大啤酒',
        giftCount: 1,
        diamondCount: 2,
        timestamp: Date.now(),
        source: 'mock',
      },
    });
    await waitRaf(mainSession, 8);
    await capture('03_beer_laugh_200.png', 'beer gift single laugh 2.0s closeup');

    // 4. Lollipop gift ("棒棒糖") -> single palm_fist 2.67s closeup.
    await resetEffects();
    await sendControl(sender, {
      kind: 'live_event',
      event: {
        id: `e2e-lollipop-join-${Date.now()}`,
        type: 'join',
        userId: 'e2e_lollipop_hero',
        nickname: '棒棒糖测试蛙',
        timestamp: Date.now(),
        source: 'mock',
      },
    });
    await waitRaf(mainSession, 2);
    await sendControl(sender, {
      kind: 'live_event',
      event: {
        id: `e2e-lollipop-gift-${Date.now()}`,
        type: 'gift',
        userId: 'e2e_lollipop_hero',
        nickname: '棒棒糖测试蛙',
        giftKey: 'lollipop',
        giftName: '棒棒糖',
        giftCount: 1,
        diamondCount: 9,
        timestamp: Date.now(),
        source: 'mock',
      },
    });
    await waitRaf(mainSession, 10);
    await capture('04_lollipop_palm_fist_267.png', 'lollipop gift single palm_fist 2.67s closeup');

    // 5. Stifle ("憋笑红晕") preview closeup (blush BLEND transparency check).
    await resetEffects();
    await sendControl(sender, {
      kind: 'preview_action',
      action: 'stifle',
      scope: 'single',
      durationSec: 2.67,
    });
    await waitRaf(mainSession, 12);
    await capture('05_stifle_blush_preview.png', 'stifle preview verifying blush blend transparency');

    // 6. Flower gift ("鲜花") -> team laugh 3.0s wide shot.
    await resetEffects();
    await sendControl(sender, {
      kind: 'live_event',
      event: {
        id: `e2e-flower-gift-${Date.now()}`,
        type: 'gift',
        userId: 'e2e_flower_boss',
        nickname: '鲜花大佬',
        giftKey: 'flower',
        giftName: '鲜花',
        giftCount: 1,
        diamondCount: 10,
        timestamp: Date.now(),
        source: 'mock',
      },
    });
    await waitRaf(mainSession, 10);
    await capture('06_flower_team_laugh_300.png', 'flower gift team laugh 3.0s wide shot');

    // 7. Egg rain ("666") bursts.
    await resetEffects();
    for (let i = 0; i < 6; i += 1) {
      await sendControl(sender, {
        kind: 'live_event',
        event: {
          id: `e2e-egg-${Date.now()}-${i}`,
          type: 'comment',
          userId: `e2e_egg_${i}`,
          nickname: `砸蛋观众${i + 1}`,
          content: '666',
          timestamp: Date.now(),
          source: 'mock',
        },
      });
      await sleep(80);
    }
    await waitRaf(mainSession, 6);
    await capture('07_egg_rain_666.png', '666 egg rain bursts with naidan_egg.glb');

    // 8. Heavy 300-event stress burst & queue backlog observation (36/36 runners).
    if (!opts.skipStress) {
      await sendControl(sender, {
        kind: 'stress_test',
        preset: 'heavy',
        count: 300,
        durationSec: 2,
      });

      let bestQueue = -1;
      let bestHud = null;
      const stressStart = Date.now();
      while (Date.now() - stressStart < 6000) {
        await sleep(300);
        const hud = await readHudText(mainSession);
        const q = hud.queueCount ?? 0;
        if (q > bestQueue) {
          bestQueue = q;
          bestHud = hud;
        }
        if (q >= 30 && hud.runnerRatio === '36/36') break;
      }
      report.stressQueue.peakObserved = bestQueue >= 0 ? bestQueue : null;
      report.stressQueue.peakHudText = bestHud?.text ?? null;

      await waitRaf(mainSession, 3);
      await capture('08_queue_backlog_stress.png', 'heavy 300-event stress burst 36/36 queue');

      report.fpsDuringStress = await sampleFps(mainSession, 3000);
      logStep(`Stress FPS: ${report.fpsDuringStress.fps} (${report.fpsDuringStress.frames} frames / ${report.fpsDuringStress.elapsedMs}ms)`);
      const afterHud = await readHudText(mainSession);
      report.stressQueue.postDrainObserved = afterHud.queueCount;
    }

    // Record loaded models & HTTP fetch counts (verifies zero duplicate GLB fetches!).
    const finalLoadedModels = await mainSession.eval(
      `performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\\.glb($|\\?)/.test(n))`,
    );
    report.finalLoadedModels = Array.from(new Set(finalLoadedModels));

    for (const key of ['stats.json', 'naiwa_v9.glb', 'santa_hat.glb', 'naidan_egg.glb', 'naiwa_base.glb']) {
      report.fetchCounts[key] = report.telemetry.assetResponses.filter((r) => r.url.includes(key)).length;
    }

    // Validate pass/fail criteria.
    if (!report.webgl?.ok) report.failures.push('WebGL context missing or failed to initialize');
    const expectedShots = opts.skipStress ? 7 : 8;
    if (report.screenshots.length !== expectedShots) {
      report.failures.push(`Expected ${expectedShots} screenshots, got ${report.screenshots.length}`);
    }
    for (const s of report.screenshots) {
      if (s.bytes < 10000) report.failures.push(`Screenshot ${s.fileName} is suspiciously small (${s.bytes} bytes)`);
    }
    if (report.fetchCounts['naiwa_v9.glb'] !== 1) {
      report.failures.push(`Expected 1 naiwa_v9.glb fetch, got ${report.fetchCounts['naiwa_v9.glb']}`);
    }
    if (report.fetchCounts['santa_hat.glb'] !== 1) {
      report.failures.push(`Expected 1 santa_hat.glb fetch, got ${report.fetchCounts['santa_hat.glb']}`);
    }
    if (report.fetchCounts['naidan_egg.glb'] !== 1) {
      report.failures.push(`Expected 1 naidan_egg.glb fetch, got ${report.fetchCounts['naidan_egg.glb']}`);
    }
    if (report.fetchCounts['naiwa_base.glb'] !== 0) {
      report.failures.push(`Unexpected legacy naiwa_base.glb fetch count: ${report.fetchCounts['naiwa_base.glb']}`);
    }
    if (report.telemetry.pageErrors.length > 0) {
      report.failures.push(`Uncaught page errors: ${report.telemetry.pageErrors.length}`);
    }
    if (report.telemetry.consoleErrors.length > 0) {
      report.failures.push(`Console errors: ${report.telemetry.consoleErrors.length}`);
    }
    if (report.telemetry.httpErrors.length > 0) {
      report.failures.push(`HTTP >=400 errors: ${report.telemetry.httpErrors.length}`);
    }
    if (report.telemetry.favicon404s.length > 0) {
      report.failures.push(`favicon 404 errors: ${report.telemetry.favicon404s.length}`);
    }
    if (report.telemetry.audio404s.length > 0) {
      report.failures.push(`audio 404 errors: ${report.telemetry.audio404s.length}`);
    }
    if (!report.controlPageLoaded) {
      report.failures.push('/control.html failed to load or had no buttons');
    }
    if (report.controlPageErrors.length > 0) {
      report.failures.push(`/control.html errors: ${report.controlPageErrors.length}`);
    }
    if (report.staticAssets.attributionIssues.length > 0) {
      report.failures.push(`ATTRIBUTION.md issues: ${report.staticAssets.attributionIssues.join('; ')}`);
    }
    if (!report.staticAssets.bgmReadmePresent) {
      report.failures.push('public/audio/bgm/README.md missing');
    }

    report.passed = report.failures.length === 0;
  } catch (err) {
    report.passed = false;
    report.failures.push(err instanceof Error ? err.message : String(err));
  } finally {
    mainSession?.close();
    controlSession?.close();
    if (chromeProc && !chromeProc.killed) {
      chromeProc.kill();
      await sleep(350);
    }
    if (staticServer) {
      await staticServer.close();
    }
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // Ignore locked temp profile cleanup on Windows exit.
    }
    writeFileSync(opts.report, JSON.stringify(report, null, 2), 'utf8');
  }

  console.log(JSON.stringify({
    passed: report.passed,
    browserVersion: report.browserVersion,
    fetchCounts: report.fetchCounts,
    fpsBaseline: report.fpsBaseline,
    fpsDuringStress: report.fpsDuringStress,
    stressQueue: report.stressQueue,
    consoleErrors: report.telemetry.consoleErrors.length,
    pageErrors: report.telemetry.pageErrors.length,
    httpErrors: report.telemetry.httpErrors.length,
    favicon404s: report.telemetry.favicon404s.length,
    audio404s: report.telemetry.audio404s.length,
    controlPageInfo: report.controlPageInfo,
    screenshots: report.screenshots.map((s) => ({ fileName: s.fileName, bytes: s.bytes, path: s.path })),
    failures: report.failures,
    reportPath: opts.report,
  }, null, 2));

  process.exit(report.passed ? 0 : 1);
}

run();
