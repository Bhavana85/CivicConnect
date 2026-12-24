/**
 * CivicConnect — complaint image rules for the browser
 *
 * Follows backend/src/services/imageValidation.js so people see a clear message
 * straight away. The backend check is the one that counts.
 */

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_INPUT_ACCEPT = 'image/jpeg,image/png,image/webp';

const MAX_URL_LENGTH = 2048;
const URL_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
const HEADER_BYTES = 32;

const TYPE_NAMES: Record<string, string> = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const MIME_TYPES: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const UNSUPPORTED = 'Please choose a JPEG, PNG or WebP image.';
const TOO_LARGE = 'Photo must be 5 MB or smaller.';
const INVALID_DATA = 'This file is not a valid JPEG, PNG or WebP image.';
const INVALID_ADDRESS = 'Please use an uploaded image or an HTTPS image address.';

const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
const uint32 = (bytes: Uint8Array, at: number) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, false);
const uint32LE = (bytes: Uint8Array, at: number) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, true);

/** Identifies an image from its first bytes, given the size of the whole file. */
export function detectImageType(bytes: Uint8Array, totalBytes: number): string | null {
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[3] >= 0xc0 && bytes[3] !== 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 24
    && totalBytes >= 33
    && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)
    && ascii(bytes, 12, 16) === 'IHDR'
    && uint32(bytes, 16) > 0
    && uint32(bytes, 20) > 0
  ) {
    return 'png';
  }
  if (
    bytes.length >= 20
    && ascii(bytes, 0, 4) === 'RIFF'
    && ascii(bytes, 8, 12) === 'WEBP'
    && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(bytes, 12, 16))
    && uint32LE(bytes, 4) + 8 <= totalBytes
  ) {
    return 'webp';
  }
  return null;
}

function base64Bytes(encoded: string) {
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  return (encoded.length / 4) * 3 - padding;
}

function dataUrlError(value: string): string | null {
  const comma = value.indexOf(',');
  const header = comma === -1 ? '' : value.slice(0, comma);
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64$/.exec(header);
  const declared = match ? TYPE_NAMES[match[1]] : undefined;
  if (!declared) return UNSUPPORTED;

  const encoded = value.slice(comma + 1);
  if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return INVALID_DATA;
  const totalBytes = base64Bytes(encoded);
  if (totalBytes > MAX_IMAGE_BYTES) return TOO_LARGE;

  const head = atob(encoded.slice(0, Math.ceil(HEADER_BYTES / 3) * 4));
  const bytes = Uint8Array.from(head, (char) => char.charCodeAt(0));
  return detectImageType(bytes, totalBytes) === declared ? null : INVALID_DATA;
}

function isPublicHostname(hostname: string) {
  if (hostname === 'localhost' || !hostname.includes('.')) return false;
  if (/\.(localhost|local|internal|intranet|lan|home)$/.test(hostname)) return false;
  return !/^\d+\.\d+\.\d+\.\d+$/.test(hostname) && !hostname.startsWith('[');
}

function urlError(value: string): string | null {
  if (value.length > MAX_URL_LENGTH || /[\s\u0000-\u001f\u007f\\]/.test(value)) return INVALID_ADDRESS;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return INVALID_ADDRESS;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !isPublicHostname(url.hostname)) return INVALID_ADDRESS;

  let name: string;
  try {
    name = decodeURIComponent(url.pathname.split('/').pop() || '').toLowerCase();
  } catch {
    return INVALID_ADDRESS;
  }
  const dot = name.lastIndexOf('.');
  return dot !== -1 && !URL_EXTENSIONS.includes(name.slice(dot + 1)) ? UNSUPPORTED : null;
}

/** The message for an unacceptable image value, or null when it is acceptable. */
export function imageValueError(value: string): string | null {
  return value.startsWith('data:') ? dataUrlError(value) : urlError(value);
}

/** The value to display, or null when it must not reach an image or link. */
export function safeImageSrc(value?: string | null): string | null {
  if (!value) return null;
  if (value.startsWith('data:')) {
    return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]/.test(value) ? value : null;
  }
  return urlError(value) ? null : value;
}

/**
 * Checks a chosen file's actual bytes and reads it. The result uses the detected
 * type, because a browser takes the declared one from the file name.
 */
export async function readImageFile(file: File): Promise<string> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error(TOO_LARGE);
  const head = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const type = detectImageType(head, file.size);
  if (!type) throw new Error(INVALID_DATA);

  const result = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(INVALID_DATA));
    reader.readAsDataURL(file);
  });
  return `data:${MIME_TYPES[type]};base64,${result.slice(result.indexOf(',') + 1)}`;
}
