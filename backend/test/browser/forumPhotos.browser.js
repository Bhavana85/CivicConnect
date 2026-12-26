/**
 * CivicConnect: browser test for complaint photos and the "General discussion" count.
 *
 * It starts the real API itself on the in-memory test store, so it never connects to a
 * database, and drives a headless Chrome. It uses no extra packages. Not part of
 * `npm test`, because it needs the frontend running first:
 *
 *   cd frontend  &&  NEXT_PUBLIC_API_URL=http://localhost:5073  npx next dev -p 3110
 *   cd backend   &&  node test/browser/forumPhotos.browser.js
 *
 * Optional: APP_URL (default http://localhost:3110), API_PORT (5073), CHROME_PATH.
 */

'use strict';

const APP = process.env.APP_URL || 'http://localhost:3110';
const API_PORT = Number(process.env.API_PORT || 5073);
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

require('../helpers/env');
process.env.FRONTEND_URL = APP;

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const app = require('../../src/app');
const { store, passwords } = require('../fixtures/memStore');
const { PNG } = require('../fixtures/images.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pass = 0; let fail = 0;
function ok(name, condition, extra = '') {
  if (condition) pass += 1; else fail += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${condition ? '' : ` :: ${String(extra).slice(0, 300)}`}`);
}

// ── Data ────────────────────────────────────────────────────────────────────
const UPLOAD = `data:image/png;base64,${PNG.toString('base64')}`;
const MISSING = `${APP}/no-such-photo.png`;
const CITIZEN = 2;
const T = {
  none: 'Case without a photo',
  upload: 'Case with an uploaded photo',
  missing: 'Case whose photo cannot load',
  proof: 'Resolved case with only a resolution photo',
  both: 'Resolved case with both photos',
  hidden: 'Unreviewed case of another person',
};
function addReport(id, title, status, photo, after, userId = CITIZEN) {
  store.reports.push({
    id, user_id: userId, category: 'pothole', title, description: 'Text', lat: 16.18, lng: 75.69,
    address_text: 'Somewhere', ward_number: 5, status, priority: 'MEDIUM', upvotes: 0, report_count: 1,
    photo_url: photo, after_photo_url: after, reporter_name: 'x',
    created_at: new Date(Date.now() - id * 1000).toISOString(), updated_at: new Date().toISOString(),
  });
}
store.reports.length = 0;
addReport(9801, T.none, 'VERIFIED', null, null);
addReport(9802, T.upload, 'VERIFIED', UPLOAD, null);
addReport(9803, T.missing, 'VERIFIED', MISSING, null);
addReport(9804, T.proof, 'RESOLVED', null, UPLOAD);
addReport(9805, T.both, 'RESOLVED', UPLOAD, UPLOAD);
addReport(9806, T.hidden, 'SUBMITTED', UPLOAD, null, 9999);

const POSTS = 23; // more than the API's default page of 20
store.forum_posts.length = 0;
for (let i = 1; i <= POSTS; i += 1) {
  store.forum_posts.push({
    id: 7000 + i, user_id: CITIZEN, title: `Discussion ${i}`, body: 'Text', upvotes: i === 1 ? 1 : 0,
    parent_id: null, is_deleted: false, is_pinned: false, ward_number: null,
    created_at: new Date(Date.now() - (POSTS - i) * 1000).toISOString(),
  });
}

// ── Browser ─────────────────────────────────────────────────────────────────
let ws; let lastId = 0; const pending = new Map();
let forumRule = 'pass'; let heldForum = [];
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  lastId += 1;
  pending.set(lastId, { resolve, reject });
  ws.send(JSON.stringify({ id: lastId, method, params }));
});
const js = async (expression) => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
async function until(expression, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await js(expression)) return true; } catch { /* the page is changing */ }
    await sleep(200);
  }
  return false;
}
async function go(pagePath, lang = 'en') {
  await cdp('Page.navigate', { url: `${APP}${pagePath}` });
  await until("document.readyState === 'complete'");
  await js(`localStorage.setItem('civicconnect_lang', '${lang}')`);
  await cdp('Page.navigate', { url: `${APP}${pagePath}` });
  await until("document.readyState === 'complete'");
}
const setInput = (selector, value) => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)});
  e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const clickButton = (label) => js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim().includes(${JSON.stringify(label)})); if (b) b.click(); return !!b; })()`);
async function signIn(email, password, government) {
  await cdp('Network.clearBrowserCookies');
  await go('/login');
  await js('localStorage.clear()');
  await go('/login');
  await until("!!document.querySelector('form input[type=email]')");
  await sleep(1000);
  if (government) await clickButton('Government');
  await setInput('form input[type=email]', email);
  await setInput('form input[type=password]', password);
  await js("document.querySelector('form button[type=submit]').click()");
  return until("location.pathname === '/'");
}

const card = (testId, title) => `[...document.querySelectorAll('[data-testid="${testId}"]')].find((c) => c.innerText.includes(${JSON.stringify(title)}))`;
const reveal = (testId, title) => js(`(() => { const c = ${card(testId, title)}; if (c) c.scrollIntoView({ block: 'center' }); return !!c; })()`);
const loadedImages = (testId, title) => `[...(${card(testId, title)}?.querySelectorAll('img') || [])].filter((i) => i.complete && i.naturalWidth > 0).length`;
const imageCount = (testId, title) => js(`${card(testId, title)}?.querySelectorAll('img').length`);
const cardText = (testId, title) => js(`${card(testId, title)}?.innerText`);

async function checkCards(testId, where, unavailable) {
  ok(`${where}: complaints are listed`, await until(`!!(${card(testId, T.none)}) && !!(${card(testId, T.missing)})`));
  for (const title of Object.values(T)) await reveal(testId, title);

  await reveal(testId, T.none);
  await sleep(600);
  ok(`${where}: no photo means no image`, await imageCount(testId, T.none) === 0);
  ok(`${where}: no photo means no photo area`, await js(`!(${card(testId, T.none)}).querySelector('[data-testid="report-photos"], [data-testid="photo-unavailable"]')`));

  await reveal(testId, T.upload);
  ok(`${where}: an uploaded photo is shown`, await until(`${loadedImages(testId, T.upload)} >= 1`, 15000), await cardText(testId, T.upload));

  await reveal(testId, T.missing);
  ok(`${where}: a photo that cannot load says so`,
    await until(`(${card(testId, T.missing)}).innerText.includes(${JSON.stringify(unavailable)})`, 15000), await cardText(testId, T.missing));
  ok(`${where}: and leaves no broken image`, await imageCount(testId, T.missing) === 0);
}

async function main() {
  const server = app.listen(API_PORT, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-browser-'));
  const debugPort = 9400 + Math.floor(Math.random() * 400);
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--window-size=1200,900', 'about:blank'], { stdio: 'ignore' });

  try {
    let target;
    for (let i = 0; i < 100 && !target; i += 1) {
      await sleep(200);
      try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ }
    }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve) => { ws.onopen = resolve; });
    ws.onmessage = (message) => {
      const data = JSON.parse(message.data);
      if (data.id) {
        const call = pending.get(data.id); pending.delete(data.id);
        if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
      } else if (data.method === 'Fetch.requestPaused') {
        const { requestId, request } = data.params;
        if (request.method === 'GET' && forumRule === 'hold') heldForum.push(requestId);
        else if (request.method === 'GET' && forumRule === 'fail') cdp('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
        else cdp('Fetch.continueRequest', { requestId }).catch(() => {});
      }
    };
    await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
    await cdp('Network.setBlockedURLs', { urls: ['*nominatim*', '*tile.openstreetmap*'] });
    await cdp('Fetch.enable', { patterns: [{ urlPattern: `*:${API_PORT}/api/forum` }, { urlPattern: `*:${API_PORT}/api/forum?*` }] });

    // ── The server keeps hidden photos hidden ───────────────────────────────
    const hidden = await fetch(`http://127.0.0.1:${API_PORT}/api/reports/9806`);
    ok('server: a visitor cannot read an unreviewed complaint or its photo', hidden.status === 404, hidden.status);

    // ── General discussion count ────────────────────────────────────────────
    const badge = "document.querySelector('[data-testid=\"tab-general\"]')";
    const count = `${badge}?.querySelector('[data-testid="tab-count"]')?.innerText`;
    forumRule = 'hold';
    await go('/forum');
    await until(`!!${badge}`);
    for (let i = 0; i < 100 && !heldForum.length; i += 1) await sleep(100);
    await sleep(500);
    ok('count: no number while the posts are loading', heldForum.length > 0 && await js(`${count} === undefined`), await js(count));
    forumRule = 'pass';
    for (const requestId of heldForum) await cdp('Fetch.continueRequest', { requestId }).catch(() => {});
    heldForum = [];
    ok('count: shows every post once loaded, without opening the tab', await until(`${count} === '${POSTS}'`, 20000), await js(count));
    await js(`${badge}.click()`);
    ok('count: the oldest, upvoted post is listed', await until("document.body.innerText.includes('Discussion 1\\n')", 15000));

    forumRule = 'fail';
    await go('/forum');
    await until(`!!${badge}`);
    await js(`${badge}.click()`);
    ok('count: no number when loading failed', await until("!!document.querySelector('[role=alert]')", 20000) && await js(`${count} === undefined`), await js(count));
    forumRule = 'pass';

    // ── Forum complaint cards ───────────────────────────────────────────────
    await go('/forum');
    await checkCards('issue-card', 'forum (visitor, English)', 'Photo unavailable');
    ok('forum: a visitor is not shown the unreviewed complaint', await js(`!document.body.innerText.includes(${JSON.stringify(T.hidden)})`));
    await reveal('issue-card', T.proof);
    ok('forum: a resolution photo is shown without a first photo', await until(`${loadedImages('issue-card', T.proof)} === 1`, 15000), await cardText('issue-card', T.proof));
    await reveal('issue-card', T.both);
    ok('forum: before and after photos are both shown', await until(`${loadedImages('issue-card', T.both)} === 2`, 15000), await cardText('issue-card', T.both));
    await go('/forum', 'kn');
    await checkCards('issue-card', 'forum (visitor, Kannada)', 'ಫೋಟೋ ಲಭ್ಯವಿಲ್ಲ');

    // ── Citizen: My Complaints and the report page ──────────────────────────
    ok('citizen signs in', await signIn('citizen-cctest@gmail.com', passwords.citizen, false));
    await go('/complaints');
    await checkCards('complaint-card', 'my complaints', 'Photo unavailable');
    await js(`(${card('complaint-card', T.none)}).querySelector('[data-testid="complaint-header"]').click()`);
    await sleep(600);
    ok('my complaints: an opened complaint without a photo has no image', await imageCount('complaint-card', T.none) === 0);
    await js(`(${card('complaint-card', T.both)}).querySelector('[data-testid="complaint-header"]').click()`);
    ok('my complaints: an opened resolved complaint shows both photos',
      await until(`${loadedImages('complaint-card', T.both)} === 3`, 15000), await cardText('complaint-card', T.both));

    await go('/report');
    await checkCards('report-card', 'report page list', 'Photo unavailable');

    // ── Government: complaints waiting to be verified ───────────────────────
    ok('officer signs in', await signIn('officer-cctest@gmail.com', passwords.government, true));
    await until(`!!(${card('verify-row', T.hidden)})`, 30000);
    await reveal('verify-row', T.hidden);
    ok('government: a waiting complaint shows its photo to staff', await until(`${loadedImages('verify-row', T.hidden)} === 1`, 15000), await cardText('verify-row', T.hidden));

    // ── Government: the complaint detail view ───────────────────────────────
    const dialog = "document.querySelector('[role=dialog]')";
    const openDetails = async (title) => {
      await go('/');
      const row = `[...document.querySelectorAll('tr')].find((r) => r.innerText.includes(${JSON.stringify(title)}) && r.querySelector('[data-testid="open-details"]'))`;
      await until(`!!(${row})`);
      await sleep(1000);
      await js(`(${row}).querySelector('[data-testid="open-details"]').click()`);
      return until(`${dialog}?.innerText.includes('Description')`, 20000);
    };
    const dialogImages = `[...(${dialog}?.querySelectorAll('img') || [])].filter((i) => i.complete && i.naturalWidth > 0).length`;
    ok('detail view opens', await openDetails(T.upload));
    ok('detail view: shows the citizen photo', await until(`${dialogImages} === 1`, 15000), await js(`${dialog}?.innerText`));
    ok('detail view opens for a damaged photo', await openDetails(T.missing));
    ok('detail view: a photo that cannot load says so', await until(`${dialog}.innerText.includes('Photo unavailable')`, 15000));
    ok('detail view opens without a photo', await openDetails(T.none));
    await sleep(600);
    ok('detail view: no photo means no photo area', await js(`${dialog}.querySelectorAll('img').length === 0 && !${dialog}.innerText.includes('Citizen’s photo')`));

    // ── Government: Resolve is only offered for unresolved complaints ────────
    await go('/forum');
    await until(`!!(${card('issue-card', T.both)})`);
    const hasResolve = (title) => `[...(${card('issue-card', title)}).querySelectorAll('button')].some((b) => b.innerText.trim() === 'Resolve')`;
    ok('officer: an open complaint offers Resolve', await until(hasResolve(T.none), 15000), await cardText('issue-card', T.none));
    ok('officer: a resolved complaint does not offer Resolve', !(await js(hasResolve(T.both))) && !(await js(hasResolve(T.proof))));
  } finally {
    const exited = new Promise((resolve) => chrome.once('exit', resolve));
    await cdp('Browser.close').catch(() => chrome.kill()); // closes Chrome's own child processes too
    await Promise.race([exited, sleep(10000)]);
    server.close();
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
    } catch { console.log(`Temporary browser profile left in ${profile}`); }
  }
}

main()
  .then(() => { console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0); })
  .catch((err) => { console.error(err); process.exit(1); });
