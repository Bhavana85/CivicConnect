/**
 * CivicConnect — complaint image validation
 *
 * A complaint image is either an uploaded JPEG, PNG or WebP stored as a base64
 * data URL, or (where a caller allows it) an HTTPS address. Uploads are checked against
 * their actual bytes, never just the declared type, and are then rebuilt without hidden
 * metadata (GPS position, camera, thumbnails, trailing data) by imageSanitizer.js; a file that
 * is not well formed is refused.
 *
 * Addresses are never fetched here, so the server cannot be used to reach other
 * systems. That also means the content behind an address cannot be verified: the
 * frontend only ever displays it as an image.
 */

'use strict';

const { sanitizeDataUrl } = require('./imageSanitizer');

// Matches the limit the report form has always used. Base64 adds about a third,
// so the largest image still fits the 10 MB request limit in app.js.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_URL_LENGTH = 2048;

const IMAGE_TYPES = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const URL_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];

const MAX_DATA_URL_LENGTH = 'data:image/jpeg;base64,'.length + Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const UNSUPPORTED = 'must be a JPEG, PNG or WebP image.';

const ascii = (bytes, start, end) => bytes.toString('latin1', start, end);

/** Identifies an image from its bytes, or returns null when they are not a valid header. */
function detectImageType(bytes) {
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[3] >= 0xc0 && bytes[3] !== 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 33
    && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    && ascii(bytes, 12, 16) === 'IHDR'
    && bytes.readUInt32BE(16) > 0
    && bytes.readUInt32BE(20) > 0
  ) {
    return 'png';
  }
  if (
    bytes.length >= 20
    && ascii(bytes, 0, 4) === 'RIFF'
    && ascii(bytes, 8, 12) === 'WEBP'
    && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(bytes, 12, 16))
    && bytes.readUInt32LE(4) + 8 <= bytes.length
  ) {
    return 'webp';
  }
  return null;
}

function checkDataUrl(value, label) {
  if (value.length > MAX_DATA_URL_LENGTH + 2) return `${label} must be 5 MB or smaller.`;

  const comma = value.indexOf(',');
  const header = comma === -1 ? '' : value.slice(0, comma);
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64$/.exec(header);
  const declared = match && IMAGE_TYPES[match[1]];
  if (!declared) return `${label} ${UNSUPPORTED}`;

  const encoded = value.slice(comma + 1);
  if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    return `${label} is not valid image data.`;
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) return `${label} is not valid image data.`;
  if (bytes.length > MAX_IMAGE_BYTES) return `${label} must be 5 MB or smaller.`;
  if (detectImageType(bytes) !== declared) return `${label} is not valid image data.`;
  return null;
}

const UPLOAD_ONLY = (label) => `${label} must be an uploaded JPEG, PNG or WebP image.`;

// Local and internal addresses are refused because staff browsers would request them.
function isPublicHostname(hostname) {
  if (hostname === 'localhost' || !hostname.includes('.')) return false;
  if (/\.(localhost|local|internal|intranet|lan|home)$/.test(hostname)) return false;
  return !/^\d+\.\d+\.\d+\.\d+$/.test(hostname) && !hostname.startsWith('[');
}

function checkUrl(value, label) {
  const invalid = `${label} must be an uploaded image or an HTTPS image address.`;
  if (value.length > MAX_URL_LENGTH || /[\s\u0000-\u001f\u007f\\]/.test(value)) return invalid;

  let url;
  try {
    url = new URL(value);
  } catch {
    return invalid;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !isPublicHostname(url.hostname)) return invalid;

  let name;
  try {
    name = decodeURIComponent(url.pathname.split('/').pop()).toLowerCase();
  } catch {
    return invalid;
  }
  const dot = name.lastIndexOf('.');
  if (dot !== -1 && !URL_EXTENSIONS.includes(name.slice(dot + 1))) return `${label} ${UNSUPPORTED}`;
  return null;
}

/**
 * Checks an optional image value. Returns { value } with null when there is no
 * image, or { error } with a message that is safe to show.
 */
function validateImage(value, label = 'Photo', { allowUrl = true } = {}) {
  if (value === undefined || value === null) return { value: null };
  if (typeof value !== 'string' || !value) {
    return { error: allowUrl ? `${label} must be an uploaded image or an HTTPS image address.` : UPLOAD_ONLY(label) };
  }
  if (!value.startsWith('data:')) {
    if (!allowUrl) return { error: UPLOAD_ONLY(label) };
    const urlError = checkUrl(value, label);
    return urlError ? { error: urlError } : { value };
  }
  const error = checkDataUrl(value, label);
  if (error) return { error };
  // Rebuild the image without hidden metadata and without anything after the picture ends.
  const cleaned = sanitizeDataUrl(value);
  return cleaned ? { value: cleaned } : { error: `${label} is not valid image data.` };
}

module.exports = { MAX_IMAGE_BYTES, detectImageType, validateImage };
