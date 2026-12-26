import { inspect } from 'node:util';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { type ApiError, UnreadableAnswerError, XipSign } from '../src/index.js';
import { MESSAGES } from '../src/messages.js';
import { signingFetch } from '../src/transport.js';
import { standIn } from './stand-in.js';

/**
 * Where the key goes: on the request sent to the base URL's origin alone, never on anything a call
 * answers or throws, and never over http but to this machine, by a fetch of the caller's own. A
 * call whose answer is cut off rejects as the runtime gives it, with no key in what it throws, and
 * the caller's signal reaches the request sent, after a garbage collection too.
 */

/** A key made for the specs by repetition, so that it is no key's, and is found wherever it is printed. */
const KEY = `stand-in-${'k'.repeat(40)}`;

/** The envelope each call names. */
const ENVELOPE = { path: { id: 'env_1' } };

const refusal: ApiError = {
  error: { code: 'unauthorized', message: 'stand-in', request_id: 'req_1' },
};

/** Whatever `value` prints as: through `inspect`, at every depth and with what it hides, and as JSON. */
function printed(value: unknown): string {
  const inspected = inspect(value, { depth: Infinity, showHidden: true, getters: true });
  return `${inspected}\n${JSON.stringify(value) ?? ''}`;
}

/** What `call` rejects with, or undefined where it resolves. */
async function rejection(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** What `act` throws, or undefined where it throws nothing. */
function thrownBy(act: () => unknown): unknown {
  try {
    act();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The names and values `headers` holds, in its order. */
function entries(headers: Headers): Array<[string, string]> {
  const all: Array<[string, string]> = [];
  headers.forEach((value, name) => all.push([name, value]));
  return all;
}

/** A task later: past the job that ran before it, whose objects a collection no longer keeps. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(() => resolve(), 0));
}

/**
 * A full garbage collection, the collector taken as jest's leak detector takes it, with no flag on
 * the command line: the flag set here gives a new context the collector.
 */
function collectGarbage(): void {
  setFlagsFromString('--expose-gc');
  (runInNewContext('gc') as () => void)();
}

describe('the key', () => {
  it('goes on the request sent, and on nothing a call answers', async () => {
    const { fetch, requests } = standIn();
    const result = await new XipSign({ apiKey: KEY, fetch }).getEnvelope(ENVELOPE);

    expect(requests[0]!.headers.get('Authorization')).toBe(`Bearer ${KEY}`);
    expect(result.error).toBeUndefined();
    expect(result.request!.headers.get('Authorization')).toBeNull();
    expect(printed(result)).not.toContain(KEY);
  });

  it('goes in the headers beside the request a fetch of yours is given, the request carrying none', async () => {
    const { fetch: answer } = standIn();
    const given: Array<Parameters<typeof globalThis.fetch>> = [];
    const fetch: typeof globalThis.fetch = (input, init) => {
      given.push([input, init]);
      return answer(input, init);
    };
    const result = await new XipSign({ apiKey: KEY, fetch }).getEnvelope(ENVELOPE);

    // Called as the runtime's fetch is: the call's own request, and an init whose headers are the
    // request's with the key added, since an init's headers take the place of the request's.
    expect(given).toHaveLength(1);
    const [input, init] = given[0]!;
    expect(input).toBe(result.request);
    expect(result.request!.headers.get('Authorization')).toBeNull();
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${KEY}`);
    headers.delete('Authorization');
    expect(entries(headers)).toEqual(entries(result.request!.headers));
  });

  it('that is a connected app’s access token goes the same way', async () => {
    const token = `stand-in-${'t'.repeat(40)}`;
    const { fetch, requests } = standIn();
    const xipsign = new XipSign({ apiKey: token, fetch });

    const results = [
      await xipsign.getConnection(),
      await xipsign.listSigningRequests(),
      await xipsign.getSigningRequest(ENVELOPE),
      await xipsign.signSigningRequest({
        ...ENVELOPE,
        headers: { 'Idempotency-Key': 'sign-1' },
        body: { instruction: 'Sign the closing agreement.' },
      }),
      await xipsign.createWebhook({
        headers: { 'Idempotency-Key': 'webhook-1' },
        body: { url: 'https://hooks.example-app.com/xipsign', events: ['envelope.completed'] },
      }),
      await xipsign.deleteWebhook({ path: { id: 'wh_1' } }),
    ];

    expect(requests.map((request) => request.headers.get('Authorization'))).toEqual(
      results.map(() => `Bearer ${token}`),
    );
    for (const result of results) {
      expect(result.error).toBeUndefined();
      expect(result.request!.headers.get('Authorization')).toBeNull();
      expect(printed(result)).not.toContain(token);
    }

    for (const baseUrl of ['https://elsewhere.example.com', 'http://api.xipsign.com']) {
      const error = await rejection(xipsign.getConnection({ baseUrl }));
      expect((error as TypeError).message).toBe(MESSAGES.callOriginRefused);
      expect(printed(error)).not.toContain(token);
    }
    expect(requests).toHaveLength(results.length);

    const refusing = new XipSign({
      apiKey: token,
      fetch: standIn({ status: 401, body: refusal }).fetch,
    });
    const refused = await refusing.getConnection();
    expect(refused.error).toEqual(refusal);
    expect(printed(refused)).not.toContain(token);
    const thrown = await rejection(refusing.getConnection({ throwOnError: true }));
    expect(thrown).toEqual(refusal);
    expect(printed(thrown)).not.toContain(token);
  });

  it('is on nothing a refusal answers or throws', async () => {
    const { fetch } = standIn({ status: 401, body: refusal });
    const xipsign = new XipSign({ apiKey: KEY, fetch });

    const result = await xipsign.getEnvelope(ENVELOPE);
    expect(result.error).toEqual(refusal);
    expect(result.request!.headers.get('Authorization')).toBeNull();
    expect(printed(result)).not.toContain(KEY);

    const thrown = await rejection(xipsign.getEnvelope({ ...ENVELOPE, throwOnError: true }));
    expect(thrown).toEqual(refusal);
    expect(printed(thrown)).not.toContain(KEY);
  });

  it('is on nothing a call throws where the answer isn’t the API’s or none came', async () => {
    const page = standIn({
      status: 502,
      body: '<html>Bad gateway</html>',
      headers: { 'Content-Type': 'text/html' },
    });
    const unreadable = await rejection(
      new XipSign({ apiKey: KEY, fetch: page.fetch }).getEnvelope(ENVELOPE),
    );
    expect(unreadable).toBeInstanceOf(UnreadableAnswerError);
    expect(printed(unreadable)).not.toContain(KEY);

    const failure = new TypeError('fetch failed');
    const down: typeof globalThis.fetch = async () => {
      throw failure;
    };
    const unreached = await rejection(
      new XipSign({ apiKey: KEY, fetch: down }).getEnvelope(ENVELOPE),
    );
    expect(unreached).toBe(failure);
    expect(printed(unreached)).not.toContain(KEY);
  });

  it('is on nothing the client shows', () => {
    const { fetch } = standIn();
    expect(printed(new XipSign({ apiKey: KEY, fetch }))).not.toContain(KEY);
  });

  it('is the one a call goes with: a call that gives its own is refused, with nothing sent', async () => {
    const own = `own-${'o'.repeat(40)}`;
    const calls: Array<(xipsign: XipSign) => Promise<unknown>> = [
      (xipsign) => xipsign.getEnvelope({ ...ENVELOPE, auth: own }),
      (xipsign) => xipsign.getEnvelope({ ...ENVELOPE, auth: () => own }),
      (xipsign) => xipsign.getEnvelope({ ...ENVELOPE, auth: async () => own }),
      (xipsign) => xipsign.getEnvelope({ ...ENVELOPE, auth: '' }),
      (xipsign) =>
        xipsign.getEnvelope({ ...ENVELOPE, headers: { Authorization: `Bearer ${own}` } }),
      (xipsign) => xipsign.getEnvelope({ ...ENVELOPE, headers: { authorization: own } }),
      (xipsign) =>
        xipsign.getEnvelope({
          ...ENVELOPE,
          headers: new Headers({ Authorization: `Bearer ${own}` }),
        }),
      (xipsign) => xipsign.listEnvelopes({ auth: own }),
      (xipsign) => xipsign.getConnection({ auth: own }),
    ];

    for (const call of calls) {
      const { fetch, requests } = standIn();
      const error = await rejection(call(new XipSign({ apiKey: KEY, fetch })));

      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).message).toBe(MESSAGES.callKeyRefused);
      expect(requests).toHaveLength(0);
      expect(printed(error)).not.toContain(KEY);
      expect(printed(error)).not.toContain(own);
    }
  });

  it('goes by the client’s one fetch: a call that gives its own is refused, with nothing sent', async () => {
    const { fetch, requests } = standIn();
    const own = standIn();
    const xipsign = new XipSign({ apiKey: KEY, fetch });

    const error = await rejection(xipsign.getEnvelope({ ...ENVELOPE, fetch: own.fetch }));

    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).message).toBe(MESSAGES.callFetchRefused);
    expect(requests).toHaveLength(0);
    expect(own.requests).toHaveLength(0);
    expect(printed(error)).not.toContain(KEY);
  });

  it('goes to the base URL’s origin alone, on a copy of the request', async () => {
    const { fetch, requests } = standIn();
    const send = signingFetch(KEY, new URL('https://api.example.com'), fetch);

    const own = new Request('https://api.example.com/envelopes/env_1');
    await send(own);
    expect(own.headers.get('Authorization')).toBeNull();
    expect(requests[0]!.headers.get('Authorization')).toBe(`Bearer ${KEY}`);

    for (const elsewhere of [
      'https://elsewhere.example.com/envelopes/env_1',
      'http://api.example.com/envelopes/env_1',
      'https://api.example.com:8443/envelopes/env_1',
    ]) {
      await send(new Request(elsewhere, { headers: { Authorization: 'Bearer another' } }));
      expect(requests.at(-1)!.url).toBe(elsewhere);
      expect(requests.at(-1)!.headers.get('Authorization')).toBeNull();
    }
  });
});

describe('the base URL', () => {
  it('is refused where it isn’t https or http on this machine, with or without a fetch', () => {
    const { fetch } = standIn();
    for (const baseUrl of [
      'http://api.example.com',
      'http://localhost.example.com',
      'http://127.0.0.1.example.com',
      'http://0.0.0.0:4010',
      'http://[::ffff:127.0.0.1]:4010',
      'ftp://api.example.com',
      'api.example.com',
      '',
    ]) {
      for (const options of [
        { apiKey: KEY, baseUrl },
        { apiKey: KEY, baseUrl, fetch },
      ]) {
        const error = thrownBy(() => new XipSign(options));

        expect(error).toBeInstanceOf(TypeError);
        expect((error as TypeError).message).toBe(MESSAGES.baseUrlNotHttps);
        expect((error as TypeError).cause).toBeUndefined();
        expect(printed(error)).not.toContain(KEY);
      }
    }
  });

  it('takes http on this machine only with a fetch of your own', async () => {
    for (const baseUrl of [
      'http://localhost:4010',
      'http://127.0.0.1:4010',
      'http://127.10.20.30',
      'http://[::1]:4010',
    ]) {
      const needsFetch = thrownBy(() => new XipSign({ apiKey: KEY, baseUrl }));
      expect(needsFetch).toBeInstanceOf(TypeError);
      expect((needsFetch as TypeError).message).toBe(MESSAGES.baseUrlNeedsFetch);
      expect(printed(needsFetch)).not.toContain(KEY);

      const { fetch, requests } = standIn();
      const { error } = await new XipSign({ apiKey: KEY, baseUrl, fetch }).getEnvelope(ENVELOPE);
      expect(error).toBeUndefined();
      expect(requests[0]!.url).toBe(`${new URL(baseUrl).origin}/envelopes/env_1`);
      expect(requests[0]!.headers.get('Authorization')).toBe(`Bearer ${KEY}`);
    }
  });

  it('takes https with the runtime’s fetch or your own', async () => {
    expect(() => new XipSign({ apiKey: KEY, baseUrl: 'https://api.example.com' })).not.toThrow();

    const { fetch, requests } = standIn();
    await new XipSign({ apiKey: KEY, baseUrl: 'https://api.example.com', fetch }).getEnvelope(
      ENVELOPE,
    );
    expect(requests[0]!.url).toBe('https://api.example.com/envelopes/env_1');
  });
});

describe('an answer cut off after its headers', () => {
  /** The start of an envelope, all of the body that arrives. */
  const START = new TextEncoder().encode('{"id":"env_1",');

  it('rejects with the error its body fails with', async () => {
    const failure = new TypeError('terminated');
    const fetch: typeof globalThis.fetch = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(START);
          },
          pull(controller) {
            controller.error(failure);
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const error = await rejection(new XipSign({ apiKey: KEY, fetch }).getEnvelope(ENVELOPE));
    expect(error).toBe(failure);
    expect(printed(error)).not.toContain(KEY);
  });

  it('rejects with the reason of the caller’s signal, aborted while the body is read', async () => {
    const abort = new AbortController();
    // As the runtime's fetch does, the body fails with the reason of the signal of the request it
    // is sent. The request is held whole, so that the signal it follows stays reachable.
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(START);
            request.signal.addEventListener(
              'abort',
              () => controller.error(request.signal.reason),
              { once: true },
            );
          },
          pull() {
            // The body is read past what arrived: the caller gives up here.
            abort.abort();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const error = await rejection(
      new XipSign({ apiKey: KEY, fetch }).getEnvelope({ ...ENVELOPE, signal: abort.signal }),
    );
    expect(error).toBe(abort.signal.reason);
    expect((error as DOMException).name).toBe('AbortError');
    expect(printed(error)).not.toContain(KEY);
  });

  it('rejects with the reason of the caller’s signal, aborted after a garbage collection while the body is read', async () => {
    const abort = new AbortController();
    // The requests the stand-in makes, held while the body is read, as the runtime's fetch holds its
    // own through the socket it reads from.
    const sent: Request[] = [];
    let stalled: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => {
      stalled = () => resolve();
    });
    // As the runtime's fetch does, the stand-in makes a request of its own of what it is given, and
    // the body fails with the reason of that request's signal.
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      sent.push(request);
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(START);
            request.signal.addEventListener(
              'abort',
              () => controller.error(request.signal.reason),
              { once: true },
            );
          },
          pull() {
            // The body is read past what arrived, and waits.
            stalled();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const call = rejection(
      new XipSign({ apiKey: KEY, fetch }).getEnvelope({ ...ENVELOPE, signal: abort.signal }),
    );
    await reading;
    // A full collection takes what no one holds of what the call made, and the caller gives up
    // after it.
    await nextTask();
    collectGarbage();
    await nextTask();
    collectGarbage();
    abort.abort();

    const outcome = await Promise.race([
      call,
      new Promise((resolve) => {
        setTimeout(() => resolve('still reading a second after the abort'), 1000);
      }),
    ]);
    expect(outcome).toBe(abort.signal.reason);
    expect(sent).toHaveLength(1);
  });
});
