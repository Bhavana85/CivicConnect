/**
 * CivicConnect: browser test for the notification bell.
 *
 * Same set-up as forumPhotos.browser.js: the real API on the in-memory test store and a
 * headless Chrome, with the frontend already running:
 *
 *   cd frontend  &&  NEXT_PUBLIC_API_URL=http://localhost:5073  npx next dev -p 3110
 *   cd backend   &&  node test/browser/notifications.browser.js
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
const { sessionCookie } = require('../helpers/session');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pass = 0; let fail = 0;
function ok(name, condition, extra = '') {
  if (condition) pass += 1; else fail += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${condition ? '' : ` :: ${String(extra).slice(0, 300)}`}`);
}

// ── Data ────────────────────────────────────────────────────────────────────
store.reports.length = 0;
for (const [id, title] of [[9951, 'Broken street light'], [9952, 'Garbage near the market']]) {
  store.reports.push({
    id, user_id: 2, category: 'pothole', title, description: 'Text', lat: 16.18, lng: 75.69, address_text: 'Somewhere',
    ward_number: 5, status: 'SUBMITTED', priority: 'MEDIUM', upvotes: 0, report_count: 1, reporter_name: 'x',
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
}

// ── Browser ─────────────────────────────────────────────────────────────────
let ws; let lastId = 0; const pending = new Map();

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
      if (!data.id) return;
      const call = pending.get(data.id); pending.delete(data.id);
      if (data.error) call.reject(new Error(data.error.message)); else call.resolve(data.result);
    };
    await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
    await cdp('Network.setBlockedURLs', { urls: ['*nominatim*', '*tile.openstreetmap*'] });

    const count = 'document.querySelector(\'[data-testid="unread-count"]\')?.innerText';
    const list = "document.querySelector('#notification-list')";
    const rows = `[...document.querySelectorAll('[data-testid="notification"]')]`;
    const open = () => js("document.querySelector('#notification-bell').click()");

    // An officer changes two statuses.
    const change = (id) => fetch(`http://127.0.0.1:${API_PORT}/api/reports/${id}/status`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', Cookie: sessionCookie(3) }, body: JSON.stringify({ status: 'UNDER_REVIEW' }),
    });
    ok('officer changes two statuses', (await change(9951)).status === 200 && (await change(9952)).status === 200);

    ok('citizen signs in', await signIn('citizen-cctest@gmail.com', passwords.citizen, false));
    ok('bell: shows 2 unread', await until(`${count} === '2'`, 20000), await js(count));
    await open();
    ok('list: shows both', await until(`${rows}.length === 2`, 15000), await js(`${list}?.innerText`));
    const text = await js(`${list}.innerText`);
    ok('list: shows the complaint title and new status', text.includes('Broken street light') && text.includes('Status changed to Under Review.'), text);
    await js(`[...${rows}[0].querySelectorAll('button')][0].click()`);
    ok('mark as read: the count drops to 1', await until(`${count} === '1'`, 10000) && await js(`${rows}[0].dataset.read === 'true'`), await js(count));
    ok('mark as read: saved on the server', store.notifications.filter((n) => n.is_read).length === 1);
    await js("document.querySelector('#mark-all-read').click()");
    ok('mark all as read: the badge disappears', await until(`${count} === undefined`, 10000) && store.notifications.every((n) => n.is_read));

    await go('/complaints', 'kn');
    await until("!!document.querySelector('#notification-bell')");
    await sleep(1000);
    await open();
    await until(`${rows}.length === 2`, 15000);
    const kannada = await js(`${list}.innerText`);
    ok('Kannada: the list is translated', kannada.includes('ಅಧಿಸೂಚನೆಗಳು') && kannada.includes('ಸ್ಥಿತಿ ಬದಲಾಗಿದೆ: ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ.') && !/Status changed|Notifications|Mark /.test(kannada), kannada);

    await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await go('/forum', 'kn');
    await until("!!document.querySelector('#notification-bell')");
    await sleep(1000);
    ok('phone: the bell and menu button are on screen', await js(`['#notification-bell', '#mobile-menu-toggle'].every((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= 360; })`),
      await js(`JSON.stringify([innerWidth, document.querySelector('#mobile-menu-toggle').getBoundingClientRect().right])`));
    await open();
    await until(`${rows}.length === 2`, 15000);
    ok('phone: the list fits the screen', await js(`(() => { const r = ${list}.getBoundingClientRect(); return r.left >= 0 && r.right <= 360; })()`));
    await cdp('Emulation.clearDeviceMetricsOverride');

    ok('officer signs in', await signIn('officer-cctest@gmail.com', passwords.government, true));
    await sleep(1500);
    ok('officer: has no bell', await js("!document.querySelector('#notification-bell')"));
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
