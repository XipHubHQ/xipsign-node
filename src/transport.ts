/**
 * Where the key goes. `new XipSign()` takes an https base URL, or http on this machine only with a
 * fetch of the caller's own, since the runtime's fetch takes a proxy from the environment
 * (`NODE_USE_ENV_PROXY`) or from a dispatcher the host sets, for any address, and Node gives no
 * per-request way round one without a dependency. The key is added to a copy of each request to the
 * base URL's origin, as it goes to the fetch, so that no request a call hands back carries it. A
 * client sends with the one key `new XipSign()` took, so a call that gives a key of its own is
 * refused before it is sent.
 */
import type { ResolvedRequestOptions } from './client/client/index.js';
import { MESSAGES } from './messages.js';

/** A base URL's host that names this machine, as a URL writes it: 127.0.0.0/8, or ::1. */
const LOOPBACK = /^(?:127(?:\.\d{1,3}){3}|\[::1\])$/;

/** `baseUrl` as a URL, where it is https, or http on this machine with a fetch of the caller's own. */
export function checkedBaseUrl(
  baseUrl: string | undefined,
  ownFetch: typeof globalThis.fetch | undefined,
): URL {
  let url: URL;
  try {
    url = new URL(baseUrl ?? '');
  } catch {
    throw new TypeError(MESSAGES.baseUrlNotHttps);
  }
  if (url.protocol === 'https:') return url;
  if (url.protocol !== 'http:' || !(url.hostname === 'localhost' || LOOPBACK.test(url.hostname))) {
    throw new TypeError(MESSAGES.baseUrlNotHttps);
  }
  if (typeof ownFetch !== 'function') throw new TypeError(MESSAGES.baseUrlNeedsFetch);
  return url;
}

/**
 * The fetch the client sends with: it sends a copy of each request, with the key on it where the
 * request goes to `base`'s origin and with no Authorization header where it goes anywhere else, by
 * the caller's fetch or else the runtime's.
 */
export function signingFetch(
  apiKey: string,
  base: URL,
  ownFetch: typeof globalThis.fetch | undefined,
): typeof globalThis.fetch {
  const authorization = `Bearer ${apiKey}`;
  return (input, init) => {
    const request = new Request(input, init);
    const headers = new Headers(request.headers);
    if (new URL(request.url).origin === base.origin) headers.set('Authorization', authorization);
    else headers.delete('Authorization');
    return (ownFetch ?? globalThis.fetch)(new Request(request, { headers }));
  };
}

/**
 * The client's first request interceptor: refuses a call that gives a key of its own, by `auth`, a
 * key or a function that gives one, or by an Authorization header among its own headers, rather
 * than send it under the client's key. Nothing else puts an Authorization header on the request a
 * call hands back: the key goes on the copy that is sent.
 */
export function refuseCallKey(request: Request, options: ResolvedRequestOptions): Request {
  if (options.auth !== undefined || request.headers.has('Authorization')) {
    throw new TypeError(MESSAGES.callKeyRefused);
  }
  return request;
}
