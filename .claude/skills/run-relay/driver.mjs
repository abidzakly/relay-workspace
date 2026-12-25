#!/usr/bin/env node
/* global window -- used inside page.evaluate / addInitScript, which run in the browser */
// Drives an isolated Relay dev stack: its own server (:3100/:3101), its own data (./data-run), the web app on :5173.
// The user's everyday Relay (usually Docker on :3000/:3001 with ./data) is never touched.
//
//   node .claude/skills/run-relay/driver.mjs <command> [args]   (from the repo root)
//
//   up                      start server + web, wait until both answer
//   status                  what is running
//   onboard                 answer the first-run question and skip the feature tour (`up` does this)
//   down                    stop both
//   reset                   down, then delete ./data-run (a fresh install next time)
//   api <METHOD> <path> [json]   call the dashboard API through the web proxy (adds the CSRF header)
//   shot <path> [out.png]   open a page in headless Chrome, screenshot (default ./data-run/shot.png); --scene keeps the 3D home
//   seed-repo [id]          create a test repo (fake token) and save its webhook secret
//   note <iid> [text]       send a GitLab comment webhook on MR <iid> of the seeded repo
//   jarvis-on               turn the voice assistant on as if its setup were done (no recordings needed)
//   speech <seconds> [note-iid]  open two tabs, optionally send a comment webhook, print what each tab said
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SKILL, '../../..');
const DATA = join(ROOT, 'data-run');
const RUN = join(DATA, '.run');
const DASH = Number(process.env.RELAY_RUN_DASHBOARD_PORT ?? 3100);
const HOOK = Number(process.env.RELAY_RUN_WEBHOOK_PORT ?? DASH + 1);
const WEB = 'http://127.0.0.1:5173';
const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = (name) => join(RUN, name);
const read = (name) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8').trim() : '');

function masterKey() {
  mkdirSync(RUN, { recursive: true });
  if (!existsSync(file('master.key')))
    writeFileSync(file('master.key'), randomBytes(32).toString('base64'), { mode: 0o600 });
  return read('master.key');
}
const serverEnv = () => ({
  ...process.env,
  MASTER_KEY: masterKey(),
  DATA_DIR: DATA,
  DASHBOARD_PORT: String(DASH),
  WEBHOOK_PORT: String(HOOK),
  RELAY_RUN_DASHBOARD_PORT: String(DASH),
});

async function answers(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}
const alive = (pid) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

function start(name, cwd, args) {
  const out = openSync(file(`${name}.log`), 'w');
  const p = spawn('npx', args, {
    cwd,
    env: serverEnv(),
    detached: true,
    stdio: ['ignore', out, out],
  });
  p.unref();
  writeFileSync(file(`${name}.pid`), String(p.pid));
}

async function up() {
  masterKey();
  if (await answers(`${WEB}/`)) {
    if (read('web.pid') && alive(read('web.pid'))) return console.log('already up');
    throw new Error(
      'Port 5173 is taken by another program (another `pnpm dev`?). Stop it first: the server only accepts the web app from :5173.',
    );
  }
  if (await answers(`http://127.0.0.1:${DASH}/`))
    throw new Error(`Port ${DASH} is taken. Set RELAY_RUN_DASHBOARD_PORT to a free one.`);
  start('server', join(ROOT, 'apps/server'), ['tsx', 'src/index.ts']);
  start('web', join(ROOT, 'apps/web'), [
    'vite',
    '--config',
    join(SKILL, 'vite.isolated.config.ts'),
  ]);
  for (let i = 0; i < 60; i++) {
    if ((await answers(`http://127.0.0.1:${DASH}/`)) && (await answers(`${WEB}/`))) {
      await onboard();
      console.log(`up: web ${WEB}  server :${DASH}  webhooks :${HOOK}  data ${DATA}`);
      return;
    }
    if (read('server.pid') && !alive(read('server.pid')))
      throw new Error(`server exited:\n${readFileSync(file('server.log'), 'utf8').slice(-1500)}`);
    await sleep(1000);
  }
  throw new Error('timed out waiting for server/web; see data-run/.run/*.log');
}

/**
 * A fresh install opens two modal layers over every page: the "Do you release a mobile app?" question and the feature
 * tour. Answer the first (yes: Release and Builds stay visible) and skip every tour chapter, as the app itself would.
 */
async function onboard() {
  const { settings } = await api('GET', '/api/settings');
  if (settings.profile?.releasesMobileApp === null) {
    const { tokenSet: _t, ...notion } = settings.notion ?? {};
    await api('PUT', '/api/settings', {
      ...settings,
      notion,
      profile: { ...settings.profile, releasesMobileApp: true },
    });
  }
  const ids = [
    ...readFileSync(join(ROOT, 'apps/web/src/tour/chapters.ts'), 'utf8').matchAll(
      /^ {4}id: '([a-z-]+)'/gm,
    ),
  ].map((m) => m[1]);
  const at = Date.now();
  await api('PUT', '/api/showcase', {
    seen: true,
    chapters: Object.fromEntries(ids.map((id) => [id, { status: 'skipped', step: 0, at }])),
  });
}

function down() {
  for (const name of ['web', 'server']) {
    const pid = read(`${name}.pid`);
    if (pid && alive(pid)) {
      try {
        process.kill(-Number(pid), 'SIGTERM'); // the whole group: npx, tsx/vite and their children
      } catch {
        process.kill(Number(pid), 'SIGTERM');
      }
      console.log(`stopped ${name}`);
    }
    rmSync(file(`${name}.pid`), { force: true });
  }
}

async function api(method, path, body) {
  const r = await fetch(`${WEB}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'relay' },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

function playwright() {
  const dir = join(ROOT, 'node_modules/.pnpm');
  const pkg = readdirSync(dir).find((d) => /^playwright@\d/.test(d));
  if (!pkg) throw new Error('playwright is not in node_modules/.pnpm: run pnpm install');
  return createRequire(import.meta.url)(join(dir, pkg, 'node_modules/playwright'));
}

async function browser() {
  const { chromium } = playwright();
  const silence = file('silence.wav');
  if (!existsSync(silence)) writeSilence(silence);
  return chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      // The default fake microphone beeps, which Jarvis hears as you talking.
      `--use-file-for-fake-audio-capture=${silence}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
}

/** 60 s of 16 kHz mono silence (WAV). */
function writeSilence(path) {
  const samples = 16000 * 60;
  const b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples * 2, 40);
  writeFileSync(path, b);
}

/**
 * A browser context in classic layout (sidebar, pages open at once). The default "Living Workspace" scene flies a 3D
 * camera to each page before showing it, which makes screenshots flaky; pass --scene to keep it.
 */
async function context(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 }, ...opts });
  if (!SCENE)
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('core-ui'))
        localStorage.setItem(
          'core-ui',
          JSON.stringify({ state: { homeMode: 'classic' }, version: 5 }),
        );
    });
  return ctx;
}

/** First-run dialogs of a fresh install (the mobile-release question, the feature tour) cover every page. */
async function clearDialogs(page) {
  await page
    .getByRole('button', { name: /no, hide them/i })
    .click({ timeout: 4000 })
    .catch(() => undefined);
  await page
    .getByRole('button', { name: /skip chapter/i })
    .click({ timeout: 1500 })
    .catch(() => undefined);
  await page.keyboard.press('Escape').catch(() => undefined);
}

async function shot(path = '/', out = join(DATA, 'shot.png')) {
  const b = await browser();
  const page = await (await context(b)).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await clearDialogs(page);
  await sleep(800);
  await page.screenshot({ path: out });
  await b.close();
  console.log(`screenshot: ${out}${errors.length ? `\npage errors: ${errors.join(' | ')}` : ''}`);
}

async function seedRepo(id = 'demo') {
  const repos = (await api('GET', '/api/repos')).repos;
  if (!repos.some((r) => r.id === id))
    await api('POST', '/api/repos', {
      id,
      name: 'Demo App',
      reviewers: ['budi'],
      cloneUrl: 'git@gitlab.example.com:demo/app.git',
      gitlab: { projectId: 1, token: 'glpat-fake-for-local-runs-0000' },
    });
  const secret = execFileSync('npx', ['tsx', join(SKILL, 'webhookSecret.ts'), id], {
    cwd: join(ROOT, 'apps/server'),
    env: serverEnv(),
  }).toString();
  writeFileSync(file(`webhook-${id}.secret`), secret, { mode: 0o600 });
  console.log(`repo ${id} ready; webhook secret saved (${secret.length} chars)`);
}

async function note(iid, text = 'Please rename this variable', repo = 'demo') {
  const secret = read(`webhook-${repo}.secret`);
  if (!secret) throw new Error(`no webhook secret for ${repo}: run seed-repo first`);
  // A fresh note id each time: the same delivery id twice is dropped as a duplicate.
  const id = Date.now() % 1_000_000_000;
  const r = await fetch(`http://127.0.0.1:${HOOK}/webhook/${repo}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-gitlab-event': 'Note Hook',
      'x-gitlab-event-uuid': `run-${id}`,
      'x-gitlab-token': secret,
    },
    body: JSON.stringify({
      object_kind: 'note',
      project: { id: 1 },
      user: { username: 'budi' },
      merge_request: { iid: Number(iid), title: `MR ${iid}` },
      object_attributes: {
        id,
        note: text,
        noteable_type: 'MergeRequest',
        discussion_id: `d${id}`,
        system: false,
      },
    }),
  });
  console.log(`webhook → ${r.status} ${await r.text()}`);
}

async function speech(seconds = 8, noteIid) {
  const b = await browser();
  const ctx = await context(b, { permissions: ['microphone'] });
  await ctx.addInitScript(() => {
    window.__said = [];
    const orig = window.speechSynthesis?.speak?.bind(window.speechSynthesis);
    if (orig)
      window.speechSynthesis.speak = (u) => {
        window.__said.push(u.text);
        return orig(u);
      };
  });
  const said = { A: [], B: [] };
  const tab = async (name) => {
    const p = await ctx.newPage();
    p.on('request', (r) => {
      if (r.url().includes('/api/voice/speak/stream'))
        said[name].push(JSON.parse(r.postData() ?? '{}').text);
    });
    p.on('pageerror', (e) => said[name].push(`PAGE ERROR: ${e.message}`));
    await p.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' });
    return p;
  };
  const A = await tab('A');
  const B = await tab('B');
  await sleep(6000); // boot, live events, microphone
  await A.bringToFront();
  await A.mouse.click(5, 450);
  if (noteIid) await note(noteIid);
  await sleep(seconds * 1000);
  for (const [name, p] of [
    ['A', A],
    ['B', B],
  ])
    said[name].push(...(await p.evaluate(() => window.__said)).map((t) => `(browser voice) ${t}`));
  await A.screenshot({ path: join(DATA, 'speech.png') });
  await b.close();
  console.log(JSON.stringify(said, null, 2));
  console.log(`screenshot: ${join(DATA, 'speech.png')}`);
}

const argv = process.argv.slice(2);
const SCENE = argv.includes('--scene');
const [cmd, ...args] = argv.filter((a) => a !== '--scene');
const commands = {
  up,
  down,
  reset: () => {
    down();
    rmSync(DATA, { recursive: true, force: true });
    console.log('deleted data-run');
  },
  status: async () =>
    console.log({
      server: (await answers(`http://127.0.0.1:${DASH}/`)) ? `up :${DASH}` : 'down',
      web: (await answers(`${WEB}/`)) ? 'up :5173' : 'down',
    }),
  api: async (method, path, body) =>
    console.log(JSON.stringify(await api(method.toUpperCase(), path, body), null, 2)),
  shot,
  'seed-repo': seedRepo,
  onboard,
  note,
  'jarvis-on': async () => {
    const s = await api('PUT', '/api/voice/settings', { enabled: true, setupDone: true });
    console.log(`jarvis enabled=${s.enabled} setupDone=${s.setupDone}`);
  },
  speech: (s, iid) => speech(Number(s ?? 8), iid),
};
if (!commands[cmd]) {
  console.log(
    readFileSync(fileURLToPath(import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('//'))
      .slice(0, 19)
      .join('\n'),
  );
  process.exit(cmd ? 1 : 0);
}
try {
  await commands[cmd](...args);
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
