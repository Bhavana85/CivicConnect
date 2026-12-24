/**
 * CivicConnect — complaint image rules in the browser
 *
 * Run with: node --test lib/imageValidation.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { IMAGES, PNG, JPEG, WEBP, sized, INVALID_IMAGES, VALID_ADDRESSES } = require('../../backend/test/fixtures/images.js');

const MAX_BYTES = 5 * 1024 * 1024;

let image: any;

class FakeFileReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(file: Blob) {
    file.arrayBuffer().then((buffer) => {
      this.result = `data:${file.type};base64,${Buffer.from(buffer).toString('base64')}`;
      this.onload?.();
    });
  }
}

test.before(async () => {
  const modulePath: string = './imageValidation.ts';
  image = await import(modulePath);
  (globalThis as any).FileReader = FakeFileReader;
});

const texts = INVALID_IMAGES.filter(([, value]: [string, unknown]) => typeof value === 'string' && value);

for (const [name, value] of Object.entries(IMAGES) as [string, string][]) {
  test(`a valid ${name} upload is accepted and can be displayed`, () => {
    assert.equal(image.imageValueError(value), null);
    assert.equal(image.safeImageSrc(value), value);
  });
}

for (const value of VALID_ADDRESSES as string[]) {
  test(`an HTTPS address is accepted: ${value.slice(0, 50)}`, () => {
    assert.equal(image.imageValueError(value), null);
    assert.equal(image.safeImageSrc(value), value);
  });
}

for (const [label, value] of texts as [string, string][]) {
  test(`refused, as on the backend: ${label}`, () => {
    assert.ok(image.imageValueError(value));
  });
}

test('an image of exactly 5 MB is accepted and one byte more is refused', () => {
  assert.equal(image.imageValueError(sized(MAX_BYTES)), null);
  assert.match(image.imageValueError(sized(MAX_BYTES + 1)), /5 MB/);
});

test('nothing unsafe can reach an image or a link', () => {
  for (const value of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'http://example.test/photo.jpg',
    'https://example.test/evil.svg',
    'vbscript:msgbox(1)',
    'file:///C:/Windows/win.ini',
    '',
    null,
    undefined,
  ]) {
    assert.equal(image.safeImageSrc(value), null, String(value));
  }
});

test('a chosen JPEG, PNG or WebP is read, whatever it claims to be', async () => {
  const files: [Buffer, string, string][] = [
    [JPEG, 'photo.jpg', 'image/jpeg'],
    [PNG, 'photo.png', 'image/png'],
    [WEBP, 'photo.webp', 'image/webp'],
    [PNG, 'renamed.jpg', 'image/jpeg'],
    [WEBP, 'no-type', ''],
  ];
  for (const [bytes, name, type] of files) {
    const value = await image.readImageFile(new File([bytes as BlobPart], name, { type }));
    assert.equal(image.imageValueError(value), null, name);
    assert.ok(value.endsWith(bytes.toString('base64')), name);
  }
  const renamed = await image.readImageFile(new File([PNG], 'renamed.jpg', { type: 'image/jpeg' }));
  assert.ok(renamed.startsWith('data:image/png;base64,'));
});

test('a chosen file that is not a supported image is refused with a clear message', async () => {
  const refused: [string | Buffer, string, string][] = [
    ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'evil.svg', 'image/svg+xml'],
    ['<svg></svg>', 'fake.png', 'image/png'],
    ['<html><script>alert(1)</script></html>', 'page.html', 'text/html'],
    ['<html></html>', 'fake.jpg', 'image/jpeg'],
    ['alert(1)', 'app.js', 'text/javascript'],
    [Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]), 'setup.exe', 'application/octet-stream'],
    [Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]), 'setup.png', 'image/png'],
    ['GIF89a', 'photo.gif', 'image/gif'],
    ['', 'empty.jpg', 'image/jpeg'],
  ];
  for (const [content, name, type] of refused) {
    await assert.rejects(image.readImageFile(new File([content as BlobPart], name, { type })), /not a valid JPEG, PNG or WebP/, name);
  }
});

test('a chosen file over 5 MB is refused before it is read', async () => {
  const file = new File([Buffer.concat([JPEG, Buffer.alloc(MAX_BYTES)])], 'large.jpg', { type: 'image/jpeg' });
  await assert.rejects(image.readImageFile(file), /5 MB/);
});
