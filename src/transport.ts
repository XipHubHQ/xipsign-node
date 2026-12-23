/**
 * Where the key goes, an API key or a connected app's access token alike. `new XipSign()` takes an
 * https base URL, or http on this machine only with a fetch of the caller's own, since the
 * runtime's fetch takes a proxy from the environment (`NODE_USE_ENV_PROXY`) or from a dispatcher
 * the host sets, for any address, and Node gives no per-request way round one without a dependency.
 * The key goes in the headers given beside each request to the base URL's origin as it goes to the
 * fetch, which sends its own copy of the request with them, so that no request a call hands back
 * carries it. A client sends with the one key `new XipSign()` took, by the one fetch that adds it,
 * to the one origin it took, so a call that gives a key or a fetch of its own, or an address at
 * another origin, is refused before it is sent. A call given a `client` of its own goes by that
 * client, with nothing of this one.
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
 * The fetch the client sends with: it gives each request as it came to the caller's fetch or else
 * the runtime's, called as the runtime's is, `(request, init)`, with the request's own headers in
 * `init`, the key added where the request goes to `base`'s origin and no Authorization header where
 * it goes anywhere else. `init`'s headers take the place of the request's in the copy the fetch makes
 * and sends. That copy follows the caller's signal through the client's request, which the client
 * holds until the call settles: a copy made here would sit between the two, held by no one once this
 * returns, and a garbage collection would cut the signal off from the request sent.
 */
export function signingFetch(
  apiKey: string,
  base: URL,
  ownFetch: typeof globalThis.fetch | undefined,
): typeof globalThis.fetch {
  const authorization = `Bearer ${apiKey}`;
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (url.origin === base.origin) headers.set('Authorization', authorization);
    else headers.delete('Authorization');
    return (ownFetch ?? globalThis.fetch)(input, { ...init, headers });
  };
}

/**
 * The client's first request interceptor. It refuses a call that gives a key of its own, by `auth`,
 * a key or a function that gives one, or by an Authorization header among its own headers, rather
 * than send it under the client's key; nothing else puts an Authorization header on the request a
 * call hands back, since the key goes on the copy that is sent. And it refuses a call that gives a
 * `fetch` of its own, which would take the place of `send`, the fetch that adds the key, and send
 * with none. And it refuses a call whose address is at another origin than `base`, such as by a
 * `baseUrl` of its own, which would go without the key and could carry a document over plain http.
 */
export function refuseCallOptions(base: URL, send: typeof globalThis.fetch) {
  return (request: Request, options: ResolvedRequestOptions): Request => {
    if (options.auth !== undefined || request.headers.has('Authorization')) {
      throw new TypeError(MESSAGES.callKeyRefused);
    }
    if (options.fetch !== send) throw new TypeError(MESSAGES.callFetchRefused);
    if (new URL(request.url).origin !== base.origin) {
      throw new TypeError(MESSAGES.callOriginRefused);
    }
    return request;
  };
}
