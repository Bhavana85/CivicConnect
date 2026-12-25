/**
 * CivicConnect — complaint photos lose their hidden data
 *
 * A phone photo can carry the exact GPS position, a thumbnail, XMP, comments, or extra bytes
 * after the picture ends. Uploads are rebuilt without them (JPEG, PNG and WebP), orientation is
 * kept, malformed files are refused, and photos stored earlier are cleaned in the detail response.
 *
 * Run with: npm test
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const express = require('express');

const reportsRouter = require('../src/routes/reports');
const db = require('../src/models/db');
const { validateImage } = require('../src/services/imageValidation');
const { sanitizeImage, readOrientation } = require('../src/services/imageSanitizer');
const { sessionCookie } = require('./helpers/session');
const { PNG, JPEG, WEBP, IMAGES, dataUrl } = require('./fixtures/images');

const LAT = 'GPSLatitude=16.1827439';
const LNG = 'GPSLongitude=75.6984215';
const SECRETS = [LAT, LNG, 'GPS', 'Make=Pixel', 'ns.adobe.com', 'Photoshop', 'SECRET-COMMENT', 'TRAILING-SECRET', 'Software=Camera'];

const containsAny = (buffer, texts = SECRETS) => texts.filter((text) => buffer.includes(Buffer.from(text, 'latin1')));

// ── Builders ─────────────────────────────────────────────────────────────────

function tiff({ orientation, big = true, gps = true }) {
  // IFD0 with Orientation (optional) and a pointer-like GPS text blob after the directory.
  const entries = orientation ? 1 : 0;
  const u16 = (n) => { const b = Buffer.alloc(2); big ? b.writeUInt16BE(n) : b.writeUInt16LE(n); return b; };
  const u32 = (n) => { const b = Buffer.alloc(4); big ? b.writeUInt32BE(n) : b.writeUInt32LE(n); return b; };
  const parts = [Buffer.from(big ? 'MM' : 'II'), u16(42), u32(8), u16(entries)];
  if (orientation) parts.push(u16(0x0112), u16(3), u32(1), u16(orientation), u16(0));
  parts.push(u32(0));
  if (gps) parts.push(Buffer.from(`${LAT} ${LNG} Make=Pixel Software=Camera`, 'latin1'));
  return Buffer.concat(parts);
}

const segment = (marker, payload) => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
};
const exifSegment = (options) => segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff(options)]));
const xmpSegment = () => segment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Photoshop GPS</x:xmpmeta>', 'latin1'));
const iptcSegment = () => segment(0xed, Buffer.from('Photoshop 3.0\0 GPS', 'latin1'));
const comment = () => segment(0xfe, Buffer.from('SECRET-COMMENT GPS', 'latin1'));
const icc = () => segment(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0', 'latin1'), Buffer.from([1, 1, 9, 9, 9])]));

/** JPEG.subarray pieces: [SOI][JFIF]...rest. */
const JFIF_END = 2 + 18; // SOI + APP0 JFIF (marker + length + 16)
function jpegWith(extra = [], { trailing = null } = {}) {
  return Buffer.concat([JPEG.subarray(0, JFIF_END), ...extra, JPEG.subarray(JFIF_END), ...(trailing ? [Buffer.from(trailing)] : [])]);
}

/** The marker bytes of every segment before the scan, from a clean JPEG. */
function jpegMarkers(bytes) {
  const markers = [];
  let pos = 2;
  while (pos < bytes.length) {
    const marker = bytes[pos + 1];
    markers.push(marker);
    if (marker === 0xd9) break;
    const length = bytes.readUInt16BE(pos + 2);
    pos += 2 + length;
    if (marker === 0xda) { while (!(bytes[pos] === 0xff && bytes[pos + 1] !== 0x00 && !(bytes[pos + 1] >= 0xd0 && bytes[pos + 1] <= 0xd7))) pos += 1; }
  }
  return markers;
}
const app1 = (bytes) => { const at = bytes.indexOf(Buffer.from([0xff, 0xe1])); return at === -1 ? null : bytes.subarray(at + 4 + 6, at + 2 + bytes.readUInt16BE(at + 2)); };

function pngChunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}
const pngChunks = (bytes) => {
  const out = []; let pos = 8;
  while (pos < bytes.length) { const len = bytes.readUInt32BE(pos); out.push(bytes.toString('latin1', pos + 4, pos + 8)); pos += 12 + len; }
  return out;
};
function pngWith(extraChunks, { trailing = null } = {}) {
  // PNG fixture: signature + IHDR + IDAT + IEND. Insert extras after IHDR, before IDAT.
  const ihdrEnd = 8 + 25;
  return Buffer.concat([PNG.subarray(0, ihdrEnd), ...extraChunks, PNG.subarray(ihdrEnd), ...(trailing ? [Buffer.from(trailing)] : [])]);
}

function riff(chunks) {
  const body = Buffer.concat(chunks.map(({ type, data }) => {
    const head = Buffer.alloc(8); head.write(type, 0, 'latin1'); head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  }));
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.write('WEBP', 8, 'latin1'); head.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([head, body]);
}
const VP8_DATA = WEBP.subarray(20, 20 + WEBP.readUInt32LE(16));
function webpExtended({ exif, xmp = true, trailing = null }) {
  const flags = 0x08 | 0x04;
  const vp8x = Buffer.concat([Buffer.from([flags, 0, 0, 0]), Buffer.from([0, 0, 0, 0, 0, 0])]);
  const chunks = [{ type: 'VP8X', data: vp8x }, { type: 'VP8 ', data: VP8_DATA }];
  if (exif) chunks.push({ type: 'EXIF', data: exif });
  if (xmp) chunks.push({ type: 'XMP ', data: Buffer.from('<x:xmpmeta>Photoshop GPS ns.adobe.com</x:xmpmeta>', 'latin1') });
  const file = riff(chunks);
  return trailing ? Buffer.concat([file, Buffer.from(trailing)]) : file;
}
const webpChunkTypes = (bytes) => {
  const out = []; let pos = 12; const end = 8 + bytes.readUInt32LE(4);
  while (pos < end) { const size = bytes.readUInt32LE(pos + 4); out.push(bytes.toString('latin1', pos, pos + 4)); pos += 8 + size + (size & 1); }
  return out;
};

// ── JPEG ─────────────────────────────────────────────────────────────────────

test('the fixture JPEG is already clean and passes through unchanged', () => {
  assert.ok(sanitizeImage(JPEG).bytes.equals(JPEG));
});

test('JPEG: GPS EXIF, XMP, IPTC, comments and trailing data are removed', () => {
  const dirty = jpegWith([exifSegment({ orientation: 1 }), xmpSegment(), iptcSegment(), comment()], { trailing: 'TRAILING-SECRET' });
  assert.ok(containsAny(dirty).length >= 5, 'the test file really carries the secrets');
  const { type, bytes } = sanitizeImage(dirty);
  assert.equal(type, 'jpeg');
  assert.deepEqual(containsAny(bytes), []);
  assert.deepEqual(jpegMarkers(bytes), [0xe0, 0xdb, 0xc0, 0xc4, 0xda, 0xd9]);
  assert.equal(bytes.at(-2), 0xff);
  assert.equal(bytes.at(-1), 0xd9, 'ends exactly at the end-of-image marker');
});

test('JPEG: orientation is kept as the only EXIF content (both byte orders)', () => {
  for (const big of [true, false]) {
    for (const orientation of [3, 6, 8]) {
      const { bytes } = sanitizeImage(jpegWith([exifSegment({ orientation, big })]));
      assert.deepEqual(containsAny(bytes), [], `big=${big} o=${orientation}`);
      assert.equal(readOrientation(app1(bytes)), orientation);
      assert.equal(app1(bytes).length, 26, 'a minimal block with one entry');
      assert.deepEqual(jpegMarkers(bytes).slice(0, 2), [0xe0, 0xe1], 'EXIF follows the JFIF header');
    }
  }
});

test('JPEG: no orientation, or orientation 1, writes no EXIF at all', () => {
  assert.equal(app1(sanitizeImage(jpegWith([exifSegment({ gps: true })])).bytes), null);
  assert.equal(app1(sanitizeImage(jpegWith([exifSegment({ orientation: 1 })])).bytes), null);
});

test('JPEG: a colour profile is kept and other application data is not', () => {
  const dirty = jpegWith([icc(), segment(0xe5, Buffer.from('GPS Make=Pixel')), segment(0xe0, Buffer.from('JFXX\0GPS'))]);
  const { bytes } = sanitizeImage(dirty);
  assert.deepEqual(jpegMarkers(bytes), [0xe0, 0xe2, 0xdb, 0xc0, 0xc4, 0xda, 0xd9]);
  assert.deepEqual(containsAny(bytes), []);
});

test('JPEG: picture data with stuffed bytes, restart markers and several scans is preserved', () => {
  const scanData = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0x00, 0xff, 0xd1, 0x78]);
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00];
  const file = Buffer.concat([
    JPEG.subarray(0, JPEG.length - 12 - 2), // up to (not including) the fixture's scan and EOI
    Buffer.from(sos), scanData, Buffer.from(sos), Buffer.from([0x99]), Buffer.from([0xff, 0xd9]),
  ]);
  const { bytes } = sanitizeImage(file);
  assert.ok(bytes.includes(scanData), 'entropy-coded data, stuffing and restarts are untouched');
  assert.equal(jpegMarkers(bytes).filter((m) => m === 0xda).length, 2);
});

test('JPEG: malformed files are refused, not repaired', () => {
  const cases = {
    'cut off inside a segment': JPEG.subarray(0, 30),
    'no end marker': JPEG.subarray(0, JPEG.length - 2),
    'segment longer than the file': Buffer.concat([JPEG.subarray(0, 4), Buffer.from([0xff, 0xff]), JPEG.subarray(6)]),
    'segment length below 2': Buffer.concat([JPEG.subarray(0, 2), Buffer.from([0xff, 0xdb, 0x00, 0x01]), JPEG.subarray(2)]),
    'no picture data': Buffer.concat([JPEG.subarray(0, JFIF_END), Buffer.from([0xff, 0xd9])]),
    'scan before any frame': Buffer.concat([JPEG.subarray(0, JFIF_END), JPEG.subarray(JPEG.length - 14)]),
    'unsupported marker': jpegWith([segment(0xf3, Buffer.from('x'))]),
    'stray byte between segments': Buffer.concat([JPEG.subarray(0, JFIF_END), Buffer.from([0x00]), JPEG.subarray(JFIF_END)]),
    'only a signature': Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  };
  for (const [label, bytes] of Object.entries(cases)) {
    assert.equal(sanitizeImage(bytes), null, label);
    assert.ok(validateImage(dataUrl(bytes, 'image/jpeg')).error, label);
  }
});

// ── PNG ──────────────────────────────────────────────────────────────────────

test('PNG: text, EXIF, time chunks and trailing data are removed', () => {
  const dirty = pngWith([
    pngChunk('tEXt', Buffer.from('Comment\0SECRET-COMMENT GPS Make=Pixel')),
    pngChunk('zTXt', Buffer.from('k\0\0GPS')),
    pngChunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0ns.adobe.com Photoshop')),
    pngChunk('eXIf', tiff({ orientation: 1 })),
    pngChunk('tIME', Buffer.alloc(7)),
    pngChunk('prVt', Buffer.from('private GPS')),
    pngChunk('pHYs', Buffer.alloc(9)),
  ], { trailing: 'TRAILING-SECRET' });
  assert.ok(containsAny(dirty).length >= 5);
  const { type, bytes } = sanitizeImage(dirty);
  assert.equal(type, 'png');
  assert.deepEqual(containsAny(bytes), []);
  assert.deepEqual(pngChunks(bytes), ['IHDR', 'pHYs', 'IDAT', 'IEND']);
  assert.ok(bytes.subarray(-12).equals(PNG.subarray(-12)), 'ends at IEND');
});

test('PNG: orientation is kept in a new minimal eXIf chunk', () => {
  const { bytes } = sanitizeImage(pngWith([pngChunk('eXIf', tiff({ orientation: 6, big: false }))]));
  assert.deepEqual(pngChunks(bytes), ['IHDR', 'eXIf', 'IDAT', 'IEND']);
  assert.deepEqual(containsAny(bytes), []);
  const at = bytes.indexOf('eXIf');
  assert.equal(readOrientation(bytes.subarray(at + 4, at + 4 + bytes.readUInt32BE(at - 4))), 6);
});

test('PNG: the fixture is unchanged, and chunk order is kept', () => {
  assert.ok(sanitizeImage(PNG).bytes.equals(PNG));
});

test('PNG: malformed files are refused', () => {
  const corrupt = Buffer.from(PNG); corrupt[corrupt.length - 20] ^= 0xff; // inside IDAT data: checksum fails
  const noEnd = PNG.subarray(0, PNG.length - 12);
  const noData = Buffer.concat([PNG.subarray(0, 33), PNG.subarray(PNG.length - 12)]);
  const cases = {
    'bad checksum': corrupt,
    'no IEND': noEnd,
    'no picture data': noData,
    'cut off': PNG.subarray(0, 40),
    'IHDR not first': Buffer.concat([PNG.subarray(0, 8), pngChunk('gAMA', Buffer.alloc(4)), PNG.subarray(8)]),
    'unknown required chunk': pngWith([pngChunk('ABCD', Buffer.from('x'))]),
    'chunk longer than file': Buffer.concat([PNG.subarray(0, 33), Buffer.from([0x7f, 0xff, 0xff, 0xff]), Buffer.from('IDAT')]),
    'bad chunk name': pngWith([pngChunk('a1b2', Buffer.from('x'))]),
  };
  for (const [label, bytes] of Object.entries(cases)) {
    assert.equal(sanitizeImage(bytes), null, label);
    assert.ok(validateImage(dataUrl(bytes, 'image/png')).error, label);
  }
});

// ── WebP ─────────────────────────────────────────────────────────────────────

test('WebP: EXIF, XMP, their flags and trailing data are removed', () => {
  const dirty = webpExtended({ exif: Buffer.concat([Buffer.from('Exif\0\0'), tiff({ orientation: 1 })]), trailing: 'TRAILING-SECRET' });
  assert.ok(containsAny(dirty).length >= 4);
  const { type, bytes } = sanitizeImage(dirty);
  assert.equal(type, 'webp');
  assert.deepEqual(containsAny(bytes), []);
  assert.deepEqual(webpChunkTypes(bytes), ['VP8X', 'VP8 ']);
  assert.equal(bytes[20] & 0x0c, 0, 'EXIF and XMP flags are cleared');
  assert.equal(8 + bytes.readUInt32LE(4), bytes.length, 'the container size matches');
});

test('WebP: orientation is kept (extended files only)', () => {
  const { bytes } = sanitizeImage(webpExtended({ exif: tiff({ orientation: 8 }) }));
  assert.deepEqual(webpChunkTypes(bytes), ['VP8X', 'VP8 ', 'EXIF']);
  assert.equal(bytes[20] & 0x08, 0x08, 'the EXIF flag matches the chunk');
  assert.deepEqual(containsAny(bytes), []);
  const at = bytes.indexOf('EXIF');
  assert.equal(readOrientation(bytes.subarray(at + 8, at + 8 + bytes.readUInt32LE(at + 4))), 8);
});

test('WebP: a simple file is unchanged, and extra bytes after the container are dropped', () => {
  assert.ok(sanitizeImage(WEBP).bytes.equals(WEBP));
  const { bytes } = sanitizeImage(Buffer.concat([WEBP, Buffer.from('TRAILING-SECRET')]));
  assert.ok(bytes.equals(WEBP));
});

test('WebP: malformed files are refused', () => {
  const badSize = Buffer.from(WEBP); badSize.writeUInt32LE(0xffffff, 4);
  const cases = {
    'container larger than the file': badSize,
    'cut off': WEBP.subarray(0, 24),
    'chunk longer than the container': riff([{ type: 'VP8 ', data: VP8_DATA }]).fill(0x7f, 16, 20),
    'unexpected first chunk': riff([{ type: 'EXIF', data: Buffer.alloc(8) }, { type: 'VP8 ', data: VP8_DATA }]),
    'no picture data': riff([{ type: 'VP8X', data: Buffer.alloc(10) }]),
    'bad VP8X': riff([{ type: 'VP8X', data: Buffer.alloc(4) }, { type: 'VP8 ', data: VP8_DATA }]),
  };
  for (const [label, bytes] of Object.entries(cases)) {
    assert.equal(sanitizeImage(bytes), null, label);
    assert.ok(validateImage(dataUrl(bytes, 'image/webp')).error, label);
  }
});

// ── Whole-file guarantees ────────────────────────────────────────────────────

test('random and truncated inputs never throw', () => {
  for (const base of [JPEG, PNG, WEBP, jpegWith([exifSegment({ orientation: 6 })]), webpExtended({ exif: tiff({ orientation: 6 }) })]) {
    for (let cut = 0; cut < base.length; cut += 1) {
      assert.doesNotThrow(() => sanitizeImage(base.subarray(0, cut)));
    }
    for (let i = 0; i < 300; i += 1) {
      const mutated = Buffer.from(base);
      mutated[Math.floor(Math.random() * mutated.length)] = Math.floor(Math.random() * 256);
      assert.doesNotThrow(() => sanitizeImage(mutated));
    }
  }
});

test('the result is stable: cleaning twice gives the same bytes', () => {
  for (const dirty of [jpegWith([exifSegment({ orientation: 6 }), comment()]), pngWith([pngChunk('eXIf', tiff({ orientation: 3 }))]), webpExtended({ exif: tiff({ orientation: 6 }) })]) {
    const once = sanitizeImage(dirty).bytes;
    assert.ok(sanitizeImage(once).bytes.equals(once));
  }
});

// ── Through the routes ───────────────────────────────────────────────────────

const USERS = { admin: 1, citizen: 2, government: 3 };
const COMPLAINT = { category: 'pothole', title: 'Pothole', lat: 16.18, lng: 75.69 };
let server;
let baseUrl;
const api = (apiPath, { role, method = 'GET', body } = {}) => fetch(`${baseUrl}${apiPath}`, {
  method,
  headers: { 'Content-Type': 'application/json', ...(role ? { Cookie: sessionCookie(USERS[role]) } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const storedReport = (status, fields = {}) => {
  const report = { ...db.store.reports[0], id: ++db.store.nextId, status, photo_url: null, after_photo_url: null, ...fields };
  db.store.reports.push(report);
  return report;
};

test.before(async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/reports', reportsRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

const DIRTY = {
  jpeg: [jpegWith([exifSegment({ orientation: 6 }), xmpSegment(), comment()], { trailing: 'TRAILING-SECRET' }), 'image/jpeg'],
  png: [pngWith([pngChunk('tEXt', Buffer.from('Comment\0SECRET-COMMENT GPS Make=Pixel')), pngChunk('eXIf', tiff({ orientation: 3 }))], { trailing: 'TRAILING-SECRET' }), 'image/png'],
  webp: [webpExtended({ exif: tiff({ orientation: 6 }), trailing: 'TRAILING-SECRET' }), 'image/webp'],
};
const storedBytes = (value) => Buffer.from(value.split(',')[1], 'base64');

for (const [name, [bytes, mime]] of Object.entries(DIRTY)) {
  test(`a ${name} complaint photo is stored without hidden data`, async () => {
    const response = await api('/api/reports', { role: 'citizen', method: 'POST', body: { ...COMPLAINT, photo_url: dataUrl(bytes, mime) } });
    assert.equal(response.status, 201);
    const { report } = await response.json();
    const stored = db.store.reports.find((r) => r.id === report.id).photo_url;
    assert.deepEqual(containsAny(storedBytes(stored)), []);
    assert.ok(stored.startsWith(`data:${mime};base64,`));
  });

  test(`a ${name} resolution photo is stored without hidden data, on both routes`, async () => {
    const viaStatus = storedReport('IN_PROGRESS');
    const body = { resolution_description: 'Repaired by the ward team', after_photo_url: dataUrl(bytes, mime) };
    assert.equal((await api(`/api/reports/${viaStatus.id}/status`, { role: 'government', method: 'PATCH', body: { ...body, status: 'RESOLVED' } })).status, 200);
    assert.deepEqual(containsAny(storedBytes(viaStatus.after_photo_url)), []);
    const viaResolve = storedReport('IN_PROGRESS');
    assert.equal((await api(`/api/reports/${viaResolve.id}/resolve`, { role: 'government', method: 'PATCH', body })).status, 200);
    assert.deepEqual(containsAny(storedBytes(viaResolve.after_photo_url)), []);
  });

  test(`the detail response cleans a ${name} photo stored earlier, for everyone who can see it`, async () => {
    const report = storedReport('VERIFIED', { photo_url: dataUrl(bytes, mime), after_photo_url: dataUrl(bytes, mime) });
    assert.ok(containsAny(storedBytes(report.photo_url)).length > 0, 'the stored row is dirty');
    for (const role of [undefined, 'citizen', 'government']) {
      const { report: detail } = await (await api(`/api/reports/${report.id}`, { role })).json();
      assert.deepEqual(containsAny(storedBytes(detail.photo_url)), [], String(role));
      assert.deepEqual(containsAny(storedBytes(detail.after_photo_url)), [], String(role));
    }
    assert.ok(containsAny(storedBytes(report.photo_url)).length > 0, 'stored rows are not changed by a read');
  });
}

test('the reporter sees the cleaned photo of their own unpublished complaint', async () => {
  const [bytes, mime] = DIRTY.jpeg;
  const report = storedReport('SUBMITTED', { user_id: USERS.citizen, photo_url: dataUrl(bytes, mime) });
  const { report: detail } = await (await api(`/api/reports/${report.id}`, { role: 'citizen' })).json();
  assert.deepEqual(containsAny(storedBytes(detail.photo_url)), []);
});

test('a stored upload that is not a well-formed image is withheld, not served', async () => {
  const report = storedReport('VERIFIED', { photo_url: dataUrl(Buffer.concat([JPEG.subarray(0, 30), Buffer.from(LAT)]), 'image/jpeg') });
  const text = await (await api(`/api/reports/${report.id}`)).text();
  assert.equal(text.includes(LAT), false);
  assert.equal(JSON.parse(text).report.photo_url, null);
});

test('a stored web address is returned as it is', async () => {
  const report = storedReport('VERIFIED', { photo_url: 'https://old.example/legacy.jpg' });
  assert.equal((await (await api(`/api/reports/${report.id}`)).json()).report.photo_url, 'https://old.example/legacy.jpg');
});

test('a malformed photo creates no complaint', async () => {
  const before = db.store.reports.length;
  const response = await api('/api/reports', { role: 'citizen', method: 'POST', body: { ...COMPLAINT, photo_url: dataUrl(JPEG.subarray(0, 40), 'image/jpeg') } });
  assert.equal(response.status, 400);
  assert.equal(db.store.reports.length, before);
});

// ── Web addresses ────────────────────────────────────────────────────────────

test('a complaint photo must be an upload: a web address is refused, for any role', async () => {
  for (const role of ['citizen', 'government', 'admin']) {
    for (const url of ['https://example.test/photo.jpg', 'https://images.unsplash.com/photo-1.jpg?w=800']) {
      const before = db.store.reports.length;
      const response = await api('/api/reports', { role, method: 'POST', body: { ...COMPLAINT, photo_url: url } });
      assert.equal(response.status, 400, `${role} ${url}`);
      assert.match((await response.json()).error, /uploaded JPEG, PNG or WebP/);
      assert.equal(db.store.reports.length, before);
    }
  }
});

test('validateImage: addresses are refused only when the caller asks for uploads only', () => {
  assert.ok(validateImage('https://example.test/photo.jpg').value);
  assert.match(validateImage('https://example.test/photo.jpg', 'Photo', { allowUrl: false }).error, /uploaded/);
  assert.match(validateImage(12345, 'Photo', { allowUrl: false }).error, /uploaded/);
  assert.deepEqual(validateImage(null, 'Photo', { allowUrl: false }), { value: null });
  assert.ok(validateImage(IMAGES.png, 'Photo', { allowUrl: false }).value);
});

test('a web address is refused for a new resolution photo', async () => {
  const report = storedReport('IN_PROGRESS');
  const body = { resolution_description: 'Repaired by the ward team', after_photo_url: 'https://example.test/after.jpg' };
  assert.equal((await api(`/api/reports/${report.id}/resolve`, { role: 'government', method: 'PATCH', body })).status, 400);
  assert.equal((await api(`/api/reports/${report.id}/status`, { role: 'government', method: 'PATCH', body: { ...body, status: 'RESOLVED' } })).status, 400);
  assert.equal(report.status, 'IN_PROGRESS');
  assert.equal(report.after_photo_url, null);
});

test('a resolution photo address stored earlier stays as it is', async () => {
  const stored = 'https://example.test/old-after.jpg';
  const report = storedReport('RESOLVED', { after_photo_url: stored });
  const { report: detail } = await (await api(`/api/reports/${report.id}`)).json();
  assert.equal(detail.after_photo_url, stored);
});
