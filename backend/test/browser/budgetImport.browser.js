/**
 * CivicConnect: browser test for "Import from document" in the budget section.
 *
 * Same set-up as forumPhotos.browser.js: the real API on the in-memory test store and a
 * headless Chrome, with the frontend already running:
 *
 *   cd frontend  &&  NEXT_PUBLIC_API_URL=http://localhost:5073  npx next dev -p 3110
 *   cd backend   &&  node test/browser/budgetImport.browser.js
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
const { makeDocx, makePdf } = require('../fixtures/documents');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pass = 0; let fail = 0;
function ok(name, condition, extra = '') {
  if (condition) pass += 1; else fail += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${condition ? '' : ` :: ${String(extra).slice(0, 300)}`}`);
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

    const files = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-docs-'));
    const file = (name, content) => { fs.writeFileSync(path.join(files, name), content); return path.join(files, name); };
    const heading = ['Department', 'Category', 'Allocated', 'Spent'];
    const doc = file('b.docx', makeDocx(['Budget 2031-32. All amounts in rupees.'], [heading,
      ['Roads', 'Repair', '2 lakh', '1000'], ['Water', 'Pipes', '5 lakh', '40000'], ['Parks', 'Care', '1 lakh', ''], ['Lights', 'Lamps', '3 lakh', '0']]));
    store.budget_items.length = 0;
    const item = (id, department, category, allocated, spent) => store.budget_items.push({ id, fiscal_year: 2031, department, category,
      allocated_amount: allocated, spent_amount: spent, updated_at: new Date().toISOString(), changed_by: 1 });
    item(1, 'Water', 'Pipes', 400000, 30000);
    item(2, 'Health', 'Clinics', 900000, 100);
    const snapshot = () => JSON.stringify(store.budget_items.map((i) => [i.department, Number(i.allocated_amount), Number(i.spent_amount)]));

    const pick = async (filePath) => {
      await until("!!document.querySelector('#budget-import-file:not([disabled])')");
      const { root } = await cdp('DOM.getDocument');
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#budget-import-file' });
      await cdp('DOM.setFileInputFiles', { nodeId, files: [filePath] });
    };
    const rows = "[...document.querySelectorAll('[data-testid=\"import-row\"]')]";
    const statuses = () => js(rows + ".map((r) => r.dataset.status).join()");
    const alert = "[...document.querySelectorAll('[role=alert]')].map((e) => e.innerText).join(' ')";

    ok('senior officer signs in', await signIn('admin-cctest@gmail.com', passwords.admin, true));
    ok('the button is shown', await until("!!document.querySelector('#budget-import-file')", 60000));
    const before = snapshot();
    await pick(doc);
    ok('preview: new, changed, invalid, new', await until(rows + '.length === 4') && await statuses() === 'new,changed,invalid,new', await statuses());
    ok('preview: shows the old value', (await js(rows + '[1].innerText')).includes('Now: ₹4,00,000'), await js(rows + '[1].innerText'));
    ok('preview: nothing is saved yet', snapshot() === before);
    await js("document.querySelector('#budget-import-cancel').click()");
    ok('Cancel closes the preview and saves nothing', await until(rows + '.length === 0') && snapshot() === before, snapshot());

    // A public budget page open in a second tab.
    const { targetId } = await cdp('Target.createTarget', { url: APP + '/budget' });
    await sleep(8000);
    await cdp('Page.bringToFront');

    await pick(doc);
    await until(rows + '.length === 4');
    await setInput('[data-testid="import-row"]:nth-child(3) input[data-field="spent"]', '500');
    ok('typing the missing value makes the row new', await until(rows + "[2].dataset.status === 'new'"), await statuses());
    await js(rows + "[3].querySelector('input[type=checkbox]').click()");
    await js("document.querySelector('#budget-import-confirm').click()");
    ok('Confirm saves the ticked rows', await until(rows + '.length === 0') && snapshot() === JSON.stringify([
      ['Water', 500000, 40000], ['Health', 900000, 100], ['Roads', 200000, 1000], ['Parks', 100000, 500]]), snapshot());
    ok('the list on the page is refreshed', await until("document.body.innerText.includes('Parks')"));
    const version = (await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()).find((t) => t.id === targetId);
    const other = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve) => { other.onopen = resolve; });
    const text = await new Promise((resolve) => {
      other.onmessage = (m) => resolve(JSON.parse(m.data).result.result.value);
      other.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'document.body.innerText', returnByValue: true } }));
    });
    other.close();
    ok('the open budget page has the new totals', text.includes('Parks'), text);

    for (const [name, content, message] of [
      ['empty.pdf', Buffer.alloc(0), 'The file is empty.'],
      ['notes.pdf', Buffer.from('plain text'), 'not a PDF or Word'],
      ['big.pdf', Buffer.alloc(5 * 1024 * 1024 + 1, 32), 'too large'],
      ['scan.pdf', makePdf([[]]), 'probably a scan'],
    ]) {
      await go('/');
      await sleep(1500);
      await pick(file(name, content));
      ok('refused: ' + name, await until(alert + '.includes(' + JSON.stringify(message) + ')', 30000), await js(alert));
    }

    store.budget_items.length = 0;
    item(1, 'Water', 'Pipes', 400000, 30000);
    item(2, 'Health', 'Clinics', 900000, 100);
    ok('another officer signs in', await signIn('officer-cctest@gmail.com', passwords.government, true));
    await pick(doc);
    ok('officer: new items cannot be saved', await until(rows + '.length === 4') && await js(rows + "[0].querySelector('input[type=checkbox]').disabled && " + rows + "[0].innerText.includes('Only a senior officer')"), await statuses());
    ok('officer: allocated is locked', await js(rows + "[1].querySelector('input[data-field=allocated]').disabled"));

    await go('/', 'kn');
    await pick(doc);
    await until(rows + '.length === 4');
    const kannada = await js("document.querySelector('[data-testid=\"import-preview\"]').innerText");
    ok('Kannada preview', kannada.includes('ಉಳಿಸುವ ಮೊದಲು ಪರಿಶೀಲಿಸಿ') && !/budgetImport\.|Invalid|Unclear|Confirm/.test(kannada), kannada);
    await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    const wide = await js("document.querySelector('[data-testid=\"import-preview\"]').scrollWidth - document.querySelector('[data-testid=\"import-preview\"]').clientWidth");
    ok('phone width: the preview does not overflow', wide <= 1, wide);

    ok('citizen signs in', await signIn('citizen-cctest@gmail.com', passwords.citizen, false));
    await sleep(3000);
    ok('citizen: no import button', await js("!document.querySelector('#budget-import-file')"));
    const refused = await js("fetch('http://localhost:" + API_PORT + "/api/budget/import', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' }, body: '{\"rows\":[]}' }).then((r) => r.status)");
    ok('citizen: the server refuses', refused === 403, refused);
    fs.rmSync(files, { recursive: true, force: true });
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
