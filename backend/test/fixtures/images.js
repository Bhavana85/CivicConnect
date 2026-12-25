/**
 * CivicConnect — small images for tests
 *
 * The PNG and WebP are real 1×1 images. The JPEG is a structurally complete 1×1 file,
 * and sized() pads one out to an exact number of bytes with data after the end marker.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
// A complete (if tiny) JPEG structure: JFIF header, quantisation table, 1x1 frame, Huffman table,
// one scan and the end marker. The image rebuilder checks this structure.
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  Buffer.from('JFIF\0'),
  Buffer.from([0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
  Buffer.from([0xff, 0xdb, 0x00, 0x43, 0x00]), Buffer.alloc(64, 1),
  Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]),
  Buffer.from([0xff, 0xc4, 0x00, 0x14, 0x00, 0x01]), Buffer.alloc(15), Buffer.from([0x00]),
  Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0x00]),
  Buffer.from([0xff, 0xd9]),
]);

const dataUrl = (bytes, type) => `data:${type};base64,${bytes.toString('base64')}`;

const IMAGES = {
  jpeg: dataUrl(JPEG, 'image/jpeg'),
  png: dataUrl(PNG, 'image/png'),
  webp: dataUrl(WEBP, 'image/webp'),
};

/** A valid image header padded to exactly this many bytes. */
function sized(totalBytes) {
  return dataUrl(Buffer.concat([JPEG, Buffer.alloc(totalBytes - JPEG.length)]), 'image/jpeg');
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const HTML = '<html><script>alert(1)</script></html>';

/** Every value here must be refused, wherever an image is accepted. */
const INVALID_IMAGES = [
  ['an SVG data URL', dataUrl(Buffer.from(SVG), 'image/svg+xml')],
  ['an SVG address', 'https://example.test/evil.svg'],
  ['an SVG address with an encoded dot', 'https://example.test/evil%2Esvg'],
  ['an SVG address in upper case', 'https://example.test/EVIL.SVG'],
  ['SVG bytes declared as PNG', dataUrl(Buffer.from(SVG), 'image/png')],
  ['a JavaScript URL', 'javascript:alert(1)'],
  ['a JavaScript URL in mixed case', 'JaVaScRiPt:alert(1)'],
  ['a JavaScript URL with a tab', 'java\tscript:alert(1)'],
  ['a JavaScript URL after a space', ' javascript:alert(1)'],
  ['an HTML data URL', `data:text/html;base64,${Buffer.from(HTML).toString('base64')}`],
  ['a plain HTML data URL', 'data:text/html,<script>alert(1)</script>'],
  ['HTML bytes declared as PNG', dataUrl(Buffer.from(HTML), 'image/png')],
  ['an upper-case data URL', 'DATA:text/html,<script>alert(1)</script>'],
  ['an address of an HTML file', 'https://example.test/page.html'],
  ['an address of a script', 'https://example.test/app.js'],
  ['an address of a program', 'https://example.test/setup.exe'],
  ['an http address', 'http://example.test/photo.jpg'],
  ['an ftp address', 'ftp://example.test/photo.jpg'],
  ['a file address', 'file:///C:/Windows/win.ini'],
  ['a blob address', 'blob:https://example.test/1234'],
  ['a protocol-relative address', '//example.test/photo.jpg'],
  ['a relative path', '/uploads/photo.jpg'],
  ['plain text', 'not a url'],
  ['an address with no host', 'https://'],
  ['an address with spaces', 'https://example.test/a photo.jpg'],
  ['an address with a line break', 'https://example.test/photo.jpg\nX: y'],
  ['an address with a backslash', 'https:\\\\example.test\\photo.jpg'],
  ['an address with broken encoding', 'https://example.test/%E0%A4%A.jpg'],
  ['an address with credentials', 'https://user:secret@example.test/photo.jpg'],
  ['a localhost address', 'https://localhost/photo.jpg'],
  ['a loopback address', 'https://127.0.0.1/photo.jpg'],
  ['a loopback address written as a number', 'https://2130706433/photo.jpg'],
  ['a private network address', 'https://192.168.1.1/photo.jpg'],
  ['a cloud metadata address', 'https://169.254.169.254/latest/meta-data/'],
  ['an IPv6 address', 'https://[::1]/photo.jpg'],
  ['an internal name', 'https://server.internal/photo.jpg'],
  ['a name with no dot', 'https://intranet/photo.jpg'],
  ['an address that is too long', `https://example.test/${'a'.repeat(2048)}.jpg`],
  ['a GIF data URL', dataUrl(Buffer.from('GIF89a'), 'image/gif')],
  ['a BMP data URL', dataUrl(Buffer.from('BM'), 'image/bmp')],
  ['a PDF data URL', dataUrl(Buffer.from('%PDF-1.7'), 'application/pdf')],
  ['a program declared as PNG', dataUrl(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]), 'image/png')],
  ['PNG bytes declared as JPEG', dataUrl(PNG, 'image/jpeg')],
  ['JPEG bytes declared as WebP', dataUrl(JPEG, 'image/webp')],
  ['a declared type in upper case', dataUrl(PNG, 'IMAGE/PNG')],
  ['a data URL with extra parameters', `data:image/png;charset=utf-8;base64,${PNG.toString('base64')}`],
  ['a data URL that is not base64', 'data:image/png,iVBORw0KGgo='],
  ['a data URL with no comma', 'data:image/png;base64'],
  ['a data URL with no data', 'data:image/png;base64,'],
  ['base64 with invalid characters', 'data:image/png;base64,iVBOR!!!w0KGgo='],
  ['base64 with spaces', `data:image/png;base64,${PNG.toString('base64').slice(0, 8)} ${PNG.toString('base64').slice(8)}`],
  ['base64 with the wrong length', 'data:image/png;base64,iVBORw0'],
  ['an image cut off after its signature', dataUrl(PNG.subarray(0, 8), 'image/png')],
  ['a zero-size PNG', dataUrl(Buffer.concat([PNG.subarray(0, 16), Buffer.alloc(8), PNG.subarray(24)]), 'image/png')],
  ['a truncated WebP', dataUrl(WEBP.subarray(0, 24), 'image/webp')],
  ['random bytes declared as JPEG', dataUrl(Buffer.alloc(64, 0x41), 'image/jpeg')],
  ['an empty string', ''],
  ['a number', 12345],
  ['a boolean', true],
  ['an object', { url: 'https://example.test/photo.jpg' }],
  ['an array', ['https://example.test/photo.jpg']],
];

const VALID_ADDRESSES = [
  'https://example.test/photo.jpg',
  'https://example.test/photo.jpeg',
  'https://example.test/photo.PNG',
  'https://example.test/photo.webp',
  'https://images.unsplash.com/photo-1594818898109-44704f1098e3?auto=format&fit=crop&w=800&q=80',
  'https://example.test/images/1.2/photo',
];

module.exports = { PNG, JPEG, WEBP, IMAGES, sized, dataUrl, INVALID_IMAGES, VALID_ADDRESSES };
