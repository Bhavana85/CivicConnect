/**
 * CivicConnect: browser test for "possible duplicates" on the report form.
 *
 * Same set-up as forumPhotos.browser.js: the real API on the in-memory test store and a
 * headless Chrome, with the frontend already running:
 *
 *   cd frontend  &&  NEXT_PUBLIC_API_URL=http://localhost:5073  npx next dev -p 3110
 *   cd backend   &&  node test/browser/duplicates.browser.js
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pass = 0; let fail = 0;
function ok(name, condition, extra = '') {
  if (condition) pass += 1; else fail += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${condition ? '' : ` :: ${String(extra).slice(0, 300)}`}`);
}

// ── Data ────────────────────────────────────────────────────────────────────
const LAT = 16.18; const LNG = 75.69;
const OTHER = 9999;
function addReport(id, title, status, metres) {
  store.reports.push({
    id, user_id: OTHER, category: 'pothole', title, description: 'Text', lat: LAT + metres / 111195, lng: LNG,
    address_text: 'Somewhere', ward_number: 5, status, priority: 'MEDIUM', upvotes: 0, report_count: 1,
    reporter_name: 'x', created_at: new Date(Date.now() - 1000).toISOString(), updated_at: new Date().toISOString(),
  });
}
store.reports.length = 0;
addReport(9901, 'Pothole being repaired', 'IN_PROGRESS', 20);
addReport(9902, 'Pothole just verified', 'VERIFIED', 60);
addReport(9903, 'Unreviewed pothole of another person', 'SUBMITTED', 5);
const mineCount = (title) => store.reports.filter((r) => r.user_id === 2 && r.title === title).length;

// ── Browser ─────────────────────────────────────────────────────────────────
let ws; let lastId = 0; const pending = new Map();
let checkRule = 'pass';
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
        if (request.method === 'POST' && checkRule === 'fail') cdp('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
        else if (request.method === 'POST' && checkRule === 'hang') { /* never answered */ }
        else cdp('Fetch.continueRequest', { requestId }).catch(() => {});
      }
    };
    await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
    await cdp('Network.setBlockedURLs', { urls: ['*nominatim*', '*tile.openstreetmap*'] });
    await cdp('Fetch.enable', { patterns: [{ urlPattern: `*:${API_PORT}/api/reports/duplicates` }] });
    await cdp('Browser.grantPermissions', { origin: APP, permissions: ['geolocation'] });
    await cdp('Emulation.setGeolocationOverride', { latitude: LAT, longitude: LNG, accuracy: 5 });

    const panel = `document.querySelector('[data-testid="possible-duplicates"]')`;
    const rows = `[...document.querySelectorAll('[data-testid="possible-duplicate"]')].map((r) => r.innerText)`;
    const fill = async (title, lang = 'en') => {
      await go('/report', lang);
      await until("!!document.querySelector('#report-title')");
      await sleep(1500);
      await setInput('#report-title', title);
      await js("document.querySelector('#use-my-location-btn').click()");
      await until("(document.querySelector('#report-address')?.value || '').startsWith('16.18')", 20000);
    };
    const submit = () => js("document.querySelector('#submit-report-btn').click()");

    ok('citizen signs in', await signIn('citizen-cctest@gmail.com', passwords.citizen, false));

    await fill('My pothole report');
    await submit();
    ok('panel: opens before anything is submitted', await until(`!!${panel}`, 20000) && mineCount('My pothole report') === 0);
    const listed = await js(rows);
    ok('panel: lists the two complaints this citizen may see', listed.length === 2 && listed[0].includes('Pothole being repaired') && listed[1].includes('Pothole just verified'), listed.join(' | '));
    ok('panel: shows status and approximate distance', /about 20 m away/.test(listed[0]) && /about 60 m away/.test(listed[1]), listed.join(' | '));
    ok('panel: is called "Possible duplicates"', await js(`${panel}.innerText.includes('Possible duplicates')`));
    ok('panel: an unreviewed complaint of another person is not shown', !(await js(`document.body.innerText.includes('Unreviewed pothole')`)));
    ok('panel: support is offered only where the support rules allow it', await js(`${panel}.querySelectorAll('li button').length === 1`) && listed[1].includes('Support opens once work starts.'), listed[1]);
    await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    // The report page itself is wider than a 360px phone; the panel must not add to it.
    ok('panel: at phone width is no wider than the other fields', await js(`${panel}.getBoundingClientRect().width <= document.querySelector('#report-title').getBoundingClientRect().width && ${panel}.scrollWidth <= ${panel}.clientWidth`));
    await cdp('Emulation.clearDeviceMetricsOverride');
    await js(`${panel}.querySelector('li button').click()`);
    // The button is disabled as soon as it is clicked; its label changes only when the server has answered.
    ok('support: the existing complaint is supported', await until(`${panel}.querySelector('li button').disabled && ${panel}.querySelector('li button').innerText.trim().toLowerCase() === 'supported'`, 15000)
      && (store.report_likes || []).some((s) => String(s.report_id) === '9901' && s.user_id === 2), JSON.stringify(store.report_likes));
    ok('support: nothing new was submitted', mineCount('My pothole report') === 0);
    await setInput('#report-title', 'My pothole report, edited');
    ok('panel: closes when the form changes', await until(`!${panel}`, 5000));
    await submit();
    await until(`!!${panel}`, 20000);
    await js("document.querySelector('#submit-anyway-btn').click()");
    ok('submit anyway: the complaint is created', await until(`!${panel}`, 15000) && mineCount('My pothole report, edited') === 1);
    ok('submit anyway: the existing complaints are unchanged', store.reports.filter((r) => r.user_id === OTHER).length === 3);

    await fill('ನನ್ನ ರಸ್ತೆ ಗುಂಡಿ', 'kn');
    await submit();
    await until(`!!${panel}`, 20000);
    const kannada = await js(`${panel}?.innerText`);
    ok('Kannada: the panel is translated', kannada.includes('ಸಂಭವನೀಯ ನಕಲು ದೂರುಗಳು') && kannada.includes('ಆದರೂ ಸಲ್ಲಿಸಿ') && !/Possible|Submit anyway|duplicates\./.test(kannada), kannada);

    for (const rule of ['fail', 'hang']) {
      checkRule = rule;
      await fill(`Sent while the check ${rule}s`);
      await submit();
      let waited = 0;
      while (!mineCount(`Sent while the check ${rule}s`) && waited < 20000) { await sleep(200); waited += 200; }
      ok(`check ${rule}s: the complaint is still submitted`, mineCount(`Sent while the check ${rule}s`) === 1);
    }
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
