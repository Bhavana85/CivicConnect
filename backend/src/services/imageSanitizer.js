/**
 * CivicConnect — remove hidden data from complaint photos
 *
 * A phone photo can carry the exact GPS position, the time, the camera and an embedded
 * preview picture, and some files have extra bytes after the picture ends. Complaint
 * locations are shown only approximately to the public, so a photo must not give the exact
 * place away. This module rebuilds an image from an allow-list of the parts needed to show it:
 *
 *   JPEG  keeps the picture segments, the JFIF header, the colour profile and Adobe marker;
 *         drops EXIF, XMP, IPTC, comments, thumbnails and every other APPn segment, and
 *         everything after the end-of-image marker.
 *   PNG   keeps the picture and colour chunks; drops text, EXIF and time chunks, unknown
 *         extra chunks, and everything after IEND. Chunk checksums are verified.
 *   WebP  keeps the picture, animation and colour-profile chunks; drops EXIF, XMP and unknown
 *         chunks, clears their flags, and drops everything after the RIFF container.
 *
 * Orientation is the one piece of EXIF that changes how a photo looks (phones store pictures
 * sideways and say so in EXIF). It is kept: a new minimal EXIF holding only the orientation
 * number is written.
 *
 * A file that is not structurally valid (truncated, bad lengths, bad checksums, unknown required
 * parts, no picture data) is refused: sanitizeImage returns null. Nothing here decodes pixels,
 * runs external programs or reads outside the given buffer.
 */

'use strict';

// ── Orientation ──────────────────────────────────────────────────────────────

/** The EXIF orientation (1-8) from a TIFF block, or null when absent or unreadable. */
function readOrientation(tiff) {
  if (!Buffer.isBuffer(tiff) || tiff.length < 8) return null;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!little && !big) return null;
  const u16 = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd < 8 || ifd + 2 > tiff.length) return null;
  const entries = Math.min(u16(ifd), 256);
  for (let i = 0; i < entries; i += 1) {
    const at = ifd + 2 + i * 12;
    if (at + 12 > tiff.length) return null;
    if (u16(at) === 0x0112) {
      if (u16(at + 2) !== 3 || u32(at + 4) !== 1) return null;
      const value = u16(at + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** A new TIFF block that holds only the orientation. */
function orientationTiff(orientation) {
  return Buffer.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian header, first directory at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT, 1
    0x00, 0x00, 0x00, 0x00, // no next directory
  ]);
}

class MalformedImage extends Error {}
const bad = (why) => { throw new MalformedImage(why); };

const startsWith = (buffer, text) => buffer.length >= text.length && buffer.toString('latin1', 0, text.length) === text;

// ── JPEG ─────────────────────────────────────────────────────────────────────

const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const KEPT_TABLE_MARKERS = new Set([0xc4, 0xcc, 0xdb, 0xdc, 0xdd]); // DHT, DAC, DQT, DNL, DRI

function cleanJpeg(input) {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) bad('not a JPEG');
  const parts = [];
  let orientation = null;
  let sawFrame = false;
  let sawScan = false;
  let leadingJfif = false;
  let pos = 2;

  for (;;) {
    if (pos >= input.length || input[pos] !== 0xff) bad('expected a marker');
    while (pos < input.length && input[pos] === 0xff) pos += 1; // fill bytes
    if (pos >= input.length) bad('truncated');
    const marker = input[pos];
    pos += 1;

    if (marker === 0xd9) { // end of image: anything after it is discarded
      if (!sawScan) bad('no picture data');
      break;
    }
    if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) bad('unexpected marker');
    if (marker === 0x01) continue; // TEM, no payload

    if (pos + 2 > input.length) bad('truncated');
    const length = input.readUInt16BE(pos);
    if (length < 2 || pos + length > input.length) bad('bad segment length');
    const payload = input.subarray(pos + 2, pos + length);
    const segment = Buffer.concat([Buffer.from([0xff, marker]), input.subarray(pos, pos + length)]);
    pos += length;

    if (SOF_MARKERS.has(marker)) {
      sawFrame = true;
      parts.push(segment);
    } else if (KEPT_TABLE_MARKERS.has(marker)) {
      parts.push(segment);
    } else if (marker === 0xda) { // start of scan: header, then entropy-coded data up to the next marker
      if (!sawFrame) bad('scan before frame');
      let end = pos;
      for (;;) {
        if (end + 1 >= input.length) bad('truncated scan');
        if (input[end] === 0xff) {
          const next = input[end + 1];
          if (next === 0xff) { end += 1; continue; }
          if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
          end += 2;
          continue;
        }
        end += 1;
      }
      parts.push(segment, input.subarray(pos, end));
      pos = end;
      sawScan = true;
    } else if (marker === 0xe0) {
      if (startsWith(payload, 'JFIF\0')) { if (parts.length === 0) leadingJfif = true; parts.push(segment); }
    } else if (marker === 0xe1) {
      if (orientation === null && startsWith(payload, 'Exif\0\0')) orientation = readOrientation(payload.subarray(6));
    } else if (marker === 0xe2) {
      if (startsWith(payload, 'ICC_PROFILE\0')) parts.push(segment);
    } else if (marker === 0xee) {
      if (startsWith(payload, 'Adobe')) parts.push(segment);
    } else if ((marker >= 0xe3 && marker <= 0xef) || marker === 0xfe) {
      // other application segments and comments: dropped
    } else {
      bad('unsupported marker'); // reserved, arithmetic-table-less extensions and anything unknown
    }
  }

  if (!sawFrame || !sawScan) bad('no picture data');
  if (orientation && orientation > 1) {
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), orientationTiff(orientation)]);
    const header = Buffer.from([0xff, 0xe1, 0x00, 0x00]);
    header.writeUInt16BE(exif.length + 2, 2);
    parts.splice(leadingJfif ? 1 : 0, 0, Buffer.concat([header, exif]));
  }
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts, Buffer.from([0xff, 0xd9])]);
}

// ── PNG ──────────────────────────────────────────────────────────────────────

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEPT = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'hIST', 'pHYs', 'acTL', 'fcTL', 'fdAT']);
const PNG_CRITICAL = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND']);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(...buffers) {
  let c = 0xffffffff;
  for (const buffer of buffers) {
    for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(head.subarray(4), data), 0);
  return Buffer.concat([head, data, tail]);
}

function cleanPng(input) {
  if (input.length < 33 || !input.subarray(0, 8).equals(PNG_SIGNATURE)) bad('not a PNG');
  const chunks = [];
  let orientation = null;
  let sawData = false;
  let sawEnd = false;
  let pos = 8;

  while (pos < input.length) {
    if (pos + 12 > input.length) bad('truncated chunk');
    const length = input.readUInt32BE(pos);
    if (length > 0x7fffffff || pos + 12 + length > input.length) bad('bad chunk length');
    const type = input.toString('latin1', pos + 4, pos + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) bad('bad chunk type');
    const data = input.subarray(pos + 8, pos + 8 + length);
    if (input.readUInt32BE(pos + 8 + length) !== crc32(input.subarray(pos + 4, pos + 8), data)) bad('bad checksum');
    if (chunks.length === 0 && (type !== 'IHDR' || length !== 13)) bad('IHDR must come first');
    pos += 12 + length;

    if (type === 'eXIf') {
      if (orientation === null) orientation = readOrientation(data);
    } else if (PNG_KEPT.has(type)) {
      if (type === 'IDAT') sawData = true;
      chunks.push(input.subarray(pos - 12 - length, pos));
    } else if (type[0] >= 'A' && type[0] <= 'Z' && !PNG_CRITICAL.has(type)) {
      bad('unknown required chunk');
    } // other extra chunks (text, time, unknown): dropped

    if (type === 'IEND') { sawEnd = true; break; } // anything after IEND is discarded
  }

  if (!sawData || !sawEnd) bad('no picture data');
  if (orientation && orientation > 1) chunks.splice(1, 0, pngChunk('eXIf', orientationTiff(orientation)));
  return Buffer.concat([PNG_SIGNATURE, ...chunks]);
}

// ── WebP ─────────────────────────────────────────────────────────────────────

const WEBP_KEPT = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
const WEBP_EXIF_FLAG = 0x08;
const WEBP_XMP_FLAG = 0x04;

function cleanWebp(input) {
  if (input.length < 20 || input.toString('latin1', 0, 4) !== 'RIFF' || input.toString('latin1', 8, 12) !== 'WEBP') bad('not a WebP');
  const end = 8 + input.readUInt32LE(4);
  if (end > input.length || end < 20) bad('bad container size');

  const chunks = [];
  let orientation = null;
  let extended = false;
  let sawImage = false;
  let pos = 12;

  while (pos < end) {
    if (pos + 8 > end) bad('truncated chunk');
    const type = input.toString('latin1', pos, pos + 4);
    const size = input.readUInt32LE(pos + 4);
    const dataEnd = pos + 8 + size;
    if (dataEnd > end) bad('bad chunk length');
    if (chunks.length === 0 && !['VP8 ', 'VP8L', 'VP8X'].includes(type)) bad('unexpected first chunk');
    let data = input.subarray(pos + 8, dataEnd);
    pos = Math.min(dataEnd + (size & 1), end);

    if (type === 'EXIF') {
      if (startsWith(data, 'Exif\0\0')) data = data.subarray(6);
      if (orientation === null) orientation = readOrientation(data);
    } else if (WEBP_KEPT.has(type)) {
      if (type === 'VP8X') {
        if (size !== 10 || chunks.length !== 0) bad('bad VP8X');
        extended = true;
        data = Buffer.from(data);
        data[0] &= ~(WEBP_EXIF_FLAG | WEBP_XMP_FLAG);
      }
      if (type === 'VP8 ' || type === 'VP8L' || type === 'ANMF') sawImage = true;
      chunks.push({ type, data });
    } // EXIF, XMP and unknown chunks: dropped
  }

  if (!sawImage) bad('no picture data');
  if (extended && orientation && orientation > 1) {
    chunks[0].data[0] |= WEBP_EXIF_FLAG;
    chunks.push({ type: 'EXIF', data: orientationTiff(orientation) });
  }

  const body = chunks.map(({ type, data }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  });
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'latin1');
  riff.write('WEBP', 8, 'latin1');
  riff.writeUInt32LE(4 + body.reduce((total, part) => total + part.length, 0), 4);
  return Buffer.concat([riff, ...body]);
}

// ── Public API ───────────────────────────────────────────────────────────────

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** The cleaned bytes and their type, or null when the bytes are not a well-formed image. */
function sanitizeImage(bytes) {
  try {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return { type: 'jpeg', bytes: cleanJpeg(bytes) };
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return { type: 'png', bytes: cleanPng(bytes) };
    if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
      return { type: 'webp', bytes: cleanWebp(bytes) };
    }
    return null;
  } catch (err) {
    if (err instanceof MalformedImage || err instanceof RangeError) return null;
    throw err;
  }
}

/** A cleaned data URL for an uploaded image data URL, or null when it is malformed. */
function sanitizeDataUrl(value) {
  if (typeof value !== 'string') return null;
  const comma = value.indexOf(',');
  if (comma === -1 || !value.startsWith('data:')) return null;
  const cleaned = sanitizeImage(Buffer.from(value.slice(comma + 1), 'base64'));
  return cleaned ? `data:${MIME[cleaned.type]};base64,${cleaned.bytes.toString('base64')}` : null;
}

/**
 * For photos already stored: a cleaned copy of an uploaded image, the value unchanged when it
 * is an address, and null for stored upload data that is not a well-formed image.
 */
function cleanStoredImage(value) {
  if (typeof value !== 'string' || !value.startsWith('data:')) return value ?? null;
  return sanitizeDataUrl(value);
}

module.exports = { sanitizeImage, sanitizeDataUrl, cleanStoredImage, readOrientation, orientationTiff };
