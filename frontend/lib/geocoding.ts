// OpenStreetMap Nominatim access shared by the report form and the Government dashboard.
//
// - The optional contact address comes from NEXT_PUBLIC_CONTACT_EMAIL. When it is empty the
//   `email=` parameter is left out entirely. NEXT_PUBLIC_ values are bundled into the browser
//   code, so use an address you are happy to expose to OpenStreetMap and to page visitors.
// - Nominatim's usage policy allows at most one request per second, so calls are queued with a
//   minimum gap, and a call whose AbortSignal has fired is dropped before it is sent.
// - Lookups are only started by an explicit action (a map click, a submitted search, opening a
//   complaint), never on each keystroke.
// - Where results are shown, the page must credit OpenStreetMap contributors.

const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const MIN_GAP_MS = 1100;

export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

export type NominatimEndpoint = 'reverse' | 'search';

export function nominatimUrl(endpoint: NominatimEndpoint, params: Record<string, string>): string {
  const query = new URLSearchParams(params);
  const email = (process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? '').trim();
  if (email) query.set('email', email);
  return `${NOMINATIM_BASE}/${endpoint}?${query.toString()}`;
}

let queue: Promise<unknown> = Promise.resolve();
let lastStartedAt = 0;

function abortError(): Error {
  const err = new Error('Lookup cancelled.');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export function nominatimFetch(
  endpoint: NominatimEndpoint,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response> {
  const run = async (): Promise<Response> => {
    if (signal?.aborted) throw abortError();
    const wait = lastStartedAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (signal?.aborted) throw abortError();
    lastStartedAt = Date.now();
    return fetch(nominatimUrl(endpoint, params), { signal });
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}
