/**
 * CivicConnect — complaint image validation
 *
 * The rules themselves, then the same rules through the routes on the in-memory
 * store. The PostgreSQL suite checks what reaches the real database.
 *
 * Run with: npm test
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const reportsRouter = require('../src/routes/reports');
const db = require('../src/models/db');
const { MAX_IMAGE_BYTES, detectImageType, validateImage } = require('../src/services/imageValidation');
const { sessionCookie } = require('./helpers/session');
const { PNG, JPEG, WEBP, IMAGES, sized, INVALID_IMAGES, VALID_ADDRESSES } = require('./fixtures/images');

const USERS = { admin: 1, citizen: 2, government: 3 };
const COMPLAINT = { category: 'pothole', title: 'Pothole', lat: 16.18, lng: 75.69 };
const REPAIRED = 'Repaired by the ward team';

let server;
let baseUrl;

function api(apiPath, { role, method = 'GET', body } = {}) {
  return fetch(`${baseUrl}${apiPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(role ? { Cookie: sessionCookie(USERS[role]) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function reportAt(status) {
  const report = { ...db.store.reports[0], id: ++db.store.nextId, status, photo_url: null, after_photo_url: null };
  db.store.reports.push(report);
  return report;
}

test.before(async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/reports', reportsRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// ── The rules ────────────────────────────────────────────────────────────────

test('the limit is 5 MB, the size the report form has always allowed', () => {
  assert.equal(MAX_IMAGE_BYTES, 5 * 1024 * 1024);
});

test('the largest image fits the request size limit', () => {
  const { JSON_LIMIT_IMAGE } = require('../src/config/limits');
  const limit = Number(JSON_LIMIT_IMAGE.match(/^(\d+)mb$/)[1]) * 1024 * 1024;
  assert.ok(sized(MAX_IMAGE_BYTES).length + 1000 < limit);
});

for (const [name, value] of Object.entries(IMAGES)) {
  test(`a valid ${name} upload is accepted unchanged`, () => {
    assert.deepEqual(validateImage(value), { value });
  });
}

test('the common image/jpg label is accepted for JPEG bytes, and stored as image/jpeg', () => {
  const value = IMAGES.jpeg.replace('image/jpeg', 'image/jpg');
  assert.deepEqual(validateImage(value), { value: IMAGES.jpeg });
});

test('image types come from the bytes', () => {
  assert.equal(detectImageType(JPEG), 'jpeg');
  assert.equal(detectImageType(PNG), 'png');
  assert.equal(detectImageType(WEBP), 'webp');
  assert.equal(detectImageType(Buffer.from('<svg></svg>')), null);
  assert.equal(detectImageType(Buffer.alloc(0)), null);
});

for (const value of VALID_ADDRESSES) {
  test(`an HTTPS address is accepted: ${value.slice(0, 60)}`, () => {
    assert.deepEqual(validateImage(value), { value });
  });
}

test('no image is allowed', () => {
  assert.deepEqual(validateImage(undefined), { value: null });
  assert.deepEqual(validateImage(null), { value: null });
});

for (const [label, value] of INVALID_IMAGES) {
  test(`refused: ${label}`, () => {
    const result = validateImage(value);
    assert.ok(result.error, 'expected an error');
    assert.equal('value' in result, false);
  });
}

test('an image of exactly 5 MB is accepted and one byte more is refused', () => {
  assert.ok(validateImage(sized(MAX_IMAGE_BYTES)).value);
  assert.match(validateImage(sized(MAX_IMAGE_BYTES + 1)).error, /5 MB/);
});

test('error messages repeat nothing from the input', () => {
  for (const [, value] of INVALID_IMAGES) {
    const { error } = validateImage(value, 'Photo');
    assert.equal(/script|alert|secret|<|>/i.test(error), false, error);
  }
});

test('the validator never fetches anything', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/services/imageValidation.js'), 'utf8');
  assert.equal(/\bfetch\(|require\('(node:)?(https?|net|dns|axios)'\)/.test(source), false);
});

// ── Through the routes ───────────────────────────────────────────────────────

for (const [name, value] of Object.entries(IMAGES)) {
  test(`a complaint can be created with a ${name} image`, async () => {
    const response = await api('/api/reports', { role: 'citizen', method: 'POST', body: { ...COMPLAINT, photo_url: value } });
    assert.equal(response.status, 201);
    const { report } = await response.json();
    assert.equal(report.has_photo, true);
    assert.equal('photo_url' in report, false);
    assert.equal(db.store.reports.find((r) => r.id === report.id).photo_url, value);
  });
}

test('a complaint can be created with no image', async () => {
  const response = await api('/api/reports', { role: 'citizen', method: 'POST', body: COMPLAINT });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).report.has_photo, false);
});

test('an invalid image creates nothing', async () => {
  for (const [label, value] of INVALID_IMAGES) {
    const reports = db.store.reports.length;
    const history = (db.store.report_status_history || []).length;
    const response = await api('/api/reports', { role: 'citizen', method: 'POST', body: { ...COMPLAINT, photo_url: value } });
    assert.equal(response.status, 400, label);
    assert.equal(db.store.reports.length, reports, label);
    assert.equal((db.store.report_status_history || []).length, history, label);
  }
});

test('lists leave out uploaded images and keep addresses', async () => {
  const uploaded = reportAt('VERIFIED');
  uploaded.photo_url = IMAGES.png;
  uploaded.after_photo_url = IMAGES.jpeg;
  const linked = reportAt('VERIFIED');
  linked.photo_url = VALID_ADDRESSES[0];

  const response = await api('/api/reports?limit=500', { role: 'admin' });
  const text = await response.text();
  assert.equal(text.includes('base64'), false);
  const { reports } = JSON.parse(text);
  const first = reports.find((r) => r.id === uploaded.id);
  assert.equal(first.photo_url, null);
  assert.equal(first.after_photo_url, null);
  assert.equal(first.has_photo, true);
  assert.equal(first.has_after_photo, true);
  assert.equal(reports.find((r) => r.id === linked.id).photo_url, VALID_ADDRESSES[0]);
});

test('the citizen list leaves out uploaded images', async () => {
  await api('/api/reports', { role: 'citizen', method: 'POST', body: { ...COMPLAINT, photo_url: IMAGES.webp } });
  const text = await (await api('/api/reports/mine', { role: 'citizen' })).text();
  assert.equal(text.includes('base64'), false);
});

test('complaint details keep the full image', async () => {
  const report = reportAt('VERIFIED');
  report.photo_url = IMAGES.png;
  const { report: detail } = await (await api(`/api/reports/${report.id}`)).json();
  assert.equal(detail.photo_url, IMAGES.png);
});

test('an invalid resolution photo is refused on both routes', async () => {
  for (const [label, value] of INVALID_IMAGES.filter(([, v]) => v)) {
    const report = reportAt('IN_PROGRESS');
    const body = { resolution_description: REPAIRED, after_photo_url: value };
    assert.equal((await api(`/api/reports/${report.id}/status`, { role: 'government', method: 'PATCH', body: { ...body, status: 'RESOLVED' } })).status, 400, label);
    assert.equal((await api(`/api/reports/${report.id}/resolve`, { role: 'government', method: 'PATCH', body })).status, 400, label);
    assert.equal(report.status, 'IN_PROGRESS', label);
    assert.equal(report.after_photo_url, null, label);
  }
});

test('a valid resolution photo is saved on both routes', async () => {
  const viaStatus = reportAt('IN_PROGRESS');
  const body = { resolution_description: REPAIRED, after_photo_url: IMAGES.png };
  assert.equal((await api(`/api/reports/${viaStatus.id}/status`, { role: 'government', method: 'PATCH', body: { ...body, status: 'RESOLVED' } })).status, 200);
  assert.equal(viaStatus.after_photo_url, IMAGES.png);

  const viaResolve = reportAt('IN_PROGRESS');
  assert.equal((await api(`/api/reports/${viaResolve.id}/resolve`, { role: 'government', method: 'PATCH', body })).status, 200);
  assert.equal(viaResolve.after_photo_url, IMAGES.png);
});

test('an existing photo is left alone by a status change', async () => {
  const report = reportAt('SUBMITTED');
  report.photo_url = 'https://old.example/legacy.gif';
  const response = await api(`/api/reports/${report.id}/status`, { role: 'government', method: 'PATCH', body: { status: 'UNDER_REVIEW' } });
  assert.equal(response.status, 200);
  assert.equal(report.photo_url, 'https://old.example/legacy.gif');
});

test('citizens cannot set a resolution photo', async () => {
  const report = reportAt('IN_PROGRESS');
  const body = { status: 'RESOLVED', resolution_description: REPAIRED, after_photo_url: IMAGES.png };
  assert.equal((await api(`/api/reports/${report.id}/status`, { role: 'citizen', method: 'PATCH', body })).status, 403);
  assert.equal(report.after_photo_url, null);
});
