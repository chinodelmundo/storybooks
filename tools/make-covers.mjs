#!/usr/bin/env node
/* =====================================================================
   make-covers.mjs: a cover picture for every storybook, for the homepage

   For each story page  <folder>/<story>.html  it writes
                        <folder>/covers/<story>.jpg
   which is where index.html looks for a story's cover. Stories that
   already have a cover are left alone (add --force to redo them all).

   Run it from anywhere, after adding a story:
       node tools/make-covers.mjs
       node tools/make-covers.mjs --force

   Needs Node 22 or newer and Google Chrome or Microsoft Edge (set
   CHROME_PATH if yours is somewhere unusual). Pip-style storybooks are
   drawn from their opening page; any other page gets a screenshot.
   ===================================================================== */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORCE = process.argv.includes('--force');
const COVER = { w: 960, h: 540, quality: 0.84 };
const SKIP_FOLDERS = new Set(['tools', 'node_modules']);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function findBrowser() {
  const e = process.env;
  const pf = e.ProgramFiles || 'C:\\Program Files';
  const pf86 = e['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  return [
    e.CHROME_PATH,
    path.join(pf, 'Google/Chrome/Application/chrome.exe'),
    path.join(pf86, 'Google/Chrome/Application/chrome.exe'),
    e.LOCALAPPDATA && path.join(e.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    path.join(pf86, 'Microsoft/Edge/Application/msedge.exe'),
    path.join(pf, 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ].find(p => p && fs.existsSync(p));
}

/* Every <folder>/<story>.html one level down, the same pages the homepage lists. */
function findStories() {
  const found = [];
  for (const dir of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!dir.isDirectory() || /^[._]/.test(dir.name) || SKIP_FOLDERS.has(dir.name)) continue;
    for (const file of fs.readdirSync(path.join(ROOT, dir.name)).sort()) {
      if (/\.html?$/i.test(file) && !/^index\.html?$/i.test(file)) found.push({ folder: dir.name, file });
    }
  }
  return found;
}

/* A minimal Chrome DevTools Protocol client over Node's built-in WebSocket. */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('Could not reach the browser.')); });
  let lastId = 0;
  const pending = new Map(), waiters = [];
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
    } else if (msg.method) {
      for (const w of waiters.filter(w => w.method === msg.method)) { waiters.splice(waiters.indexOf(w), 1); w.res(msg.params); }
    }
  };
  return {
    send: (method, params = {}) => new Promise((res, rej) => {
      const id = ++lastId;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    }),
    next: method => new Promise(res => waiters.push({ method, res })),
    close: () => ws.close()
  };
}

/* Runs inside the story page. Pip storybooks expose window.storybook.render,
   which draws any page at any moment into a canvas: draw the opening page
   once its animation has settled. Returns null for other kinds of page. */
const DRAW_OPENING_PAGE = `(() => {
  const sb = window.storybook, src = document.querySelector('canvas');
  if (!sb || typeof sb.render !== 'function' || !sb.story || !sb.story.start || !src) return null;
  const big = document.createElement('canvas');
  big.width = src.width; big.height = src.height;
  sb.render(big.getContext('2d'), 'start', (sb.story.start.duration || 6) + 30);
  const out = document.createElement('canvas');
  out.width = ${COVER.w}; out.height = ${COVER.h};
  const c = out.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(big, 0, 0, out.width, out.height);
  let endings = null;
  try { endings = sb.validate().endings; } catch (e) {}
  return { data: out.toDataURL('image/jpeg', ${COVER.quality}), endings, title: document.title };
})()`;

async function main() {
  const stories = findStories().filter(s => {
    const cover = path.join(ROOT, s.folder, 'covers', s.file.replace(/\.html?$/i, '.jpg'));
    return FORCE || !fs.existsSync(cover);
  });
  if (!stories.length) { console.log('Every story already has a cover. (Use --force to redo them.)'); return; }

  const browser = findBrowser();
  if (!browser) throw new Error('Could not find Chrome or Edge. Set CHROME_PATH to the browser\'s program file.');

  const port = 9300 + Math.floor(Math.random() * 600);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'storybook-covers-'));
  const proc = spawn(browser, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1100', '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--no-default-browser-check', 'about:blank'
  ], { stdio: 'ignore' });

  let target = null, version = null;
  for (let i = 0; i < 75 && !target; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page');
    } catch { /* still starting */ }
    if (!target) await sleep(200);
  }
  if (!target) { proc.kill(); throw new Error('The browser did not start.'); }

  const page = await connect(target.webSocketDebuggerUrl);
  await page.send('Page.enable');
  try {
    for (const s of stories) {
      const loaded = page.next('Page.loadEventFired');
      await page.send('Page.navigate', { url: pathToFileURL(path.join(ROOT, s.folder, s.file)).href });
      await loaded;
      await sleep(1500);                                  // let the page size its canvas and settle

      const { result } = await page.send('Runtime.evaluate', { expression: DRAW_OPENING_PAGE, returnByValue: true });
      let jpg, note;
      if (result && result.value) {
        jpg = Buffer.from(result.value.data.split(',')[1], 'base64');
        note = 'opening page' + (result.value.endings ? `, ${result.value.endings} endings` : '');
      } else {
        const shot = await page.send('Page.captureScreenshot', {
          format: 'jpeg', quality: Math.round(COVER.quality * 100),
          clip: { x: 0, y: 0, width: 1600, height: 900, scale: COVER.w / 1600 }
        });
        jpg = Buffer.from(shot.data, 'base64');
        note = 'screenshot';
      }
      const dir = path.join(ROOT, s.folder, 'covers');
      fs.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, s.file.replace(/\.html?$/i, '.jpg'));
      fs.writeFileSync(out, jpg);
      console.log(`${s.folder}/covers/${path.basename(out)}  (${note}, ${Math.round(jpg.length / 1024)} KB)`);
    }
  } finally {
    page.close();
    try { const b = await connect(version.webSocketDebuggerUrl); await b.send('Browser.close'); b.close(); } catch { proc.kill(); }
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still hold it */ }
  }
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
