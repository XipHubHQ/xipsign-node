import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { API_VERSION, type ApiError, type CreateEnvelope, XipSign } from '../src/index.js';
import { MESSAGES } from '../src/messages.js';

/**
 * The client: each of its methods sends the request the API's document names, on the document's
 * server unless another is given, with the key as a bearer token and the version the SDK was
 * generated from.
 */

interface ApiDocument {
  info: { version: string };
  servers: Array<{ url: string }>;
  paths: Record<string, Record<string, { operationId: string }>>;
}

const apiDocument = JSON.parse(
  readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'),
) as ApiDocument;

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** Every operation the document names: its id, its method and its path. */
const operations = Object.entries(apiDocument.paths).flatMap(([path, item]) =>
  METHODS.filter((method) => item[method]).map((method) => ({
    id: item[method]!.operationId,
    method,
    path,
  })),
);

/** The envelope each call names. */
const ENVELOPE = { path: { id: 'env_1' } };

/** The template the call that sends from one names. */
const TEMPLATE = { path: { id: 'tpl_1' } };

/** The envelope the spec makes, as the SDK's types take it. */
const NEW_ENVELOPE: CreateEnvelope = {
  title: 'Closing agreement, 12 Alder Court',
  documents: [
    {
      name: 'Closing agreement.pdf',
      content_type: 'application/pdf',
      content_base64: 'JVBERi0xLjcK',
    },
  ],
  recipients: [{ name: 'Jordan Reyes', email: 'jordan.reyes@example.com', role: 'signer' }],
  expires_at: '2027-01-09T14:02:11.000Z',
};

/** One call of each operation, by its operation id, with arguments the SDK's types take. */
const calls: Record<string, (xipsign: XipSign) => Promise<unknown>> = {
  createEnvelope: (xipsign) =>
    xipsign.createEnvelope({ headers: { 'Idempotency-Key': 'create-1' }, body: NEW_ENVELOPE }),
  listEnvelopes: (xipsign) => xipsign.listEnvelopes({ query: { state: 'waiting', limit: 20 } }),
  searchEnvelopes: (xipsign) => xipsign.searchEnvelopes({ body: { q: 'Alder Court' } }),
  getEnvelope: (xipsign) => xipsign.getEnvelope(ENVELOPE),
  getSealedCopy: (xipsign) => xipsign.getSealedCopy(ENVELOPE),
  voidEnvelope: (xipsign) =>
    xipsign.voidEnvelope({ ...ENVELOPE, headers: { 'Idempotency-Key': 'void-1' } }),
  createSigningSession: (xipsign) =>
    xipsign.createSigningSession({
      ...ENVELOPE,
      headers: { 'Idempotency-Key': 'session-1' },
      body: { recipient_id: 'rcp_1', origin: 'https://app.lender.example' },
    }),
  convertDocument: (xipsign) =>
    xipsign.convertDocument({
      body: { name: 'Closing agreement.docx', content_base64: 'UEsDBA==' },
    }),
  createEnvelopeFromTemplate: (xipsign) =>
    xipsign.createEnvelopeFromTemplate({
      ...TEMPLATE,
      headers: { 'Idempotency-Key': 'template-1' },
      body: {
        title: NEW_ENVELOPE.title,
        recipients: [{ name: 'Jordan Reyes', email: 'jordan.reyes@example.com' }],
        expires_at: NEW_ENVELOPE.expires_at,
      },
    }),
  createDraft: (xipsign) =>
    xipsign.createDraft({
      headers: { 'Idempotency-Key': 'draft-1' },
      body: {
        sender_email: 'maya@example.com',
        documents: [
          {
            name: 'Closing agreement.pdf',
            url: 'https://files.example.com/agreement.pdf',
            sha256: '0'.repeat(64),
            origin: 'file-2291@v3',
          },
        ],
      },
    }),
};

/** The id each call names in its path: the template's for the call that sends from one. */
const PATH_IDS: Record<string, string> = { createEnvelopeFromTemplate: TEMPLATE.path.id };

/** A fetch that answers every request with `body` and `status`, keeping each request. */
function standIn(status = 200, body: unknown = {}) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    requests.push(new Request(input, init));
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { fetch, requests };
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

const refusal: ApiError = {
  error: { code: 'unauthorized', message: 'stand-in', request_id: 'req_1' },
};

describe('new XipSign()', () => {
  it('refuses to start without a key a request can carry, and never quotes it', () => {
    for (const apiKey of ['', '   ', undefined, 'stand-in-key\nsecond line']) {
      const error = thrownBy(() => new XipSign({ apiKey } as { apiKey: string }));

      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).message).toBe(MESSAGES.apiKeyMissing);
      expect((error as TypeError).cause).toBeUndefined();
    }
    expect(() => new XipSign(undefined as unknown as { apiKey: string })).toThrow(TypeError);
  });

  it('sends to the document’s server unless given another', async () => {
    const own = standIn();
    await new XipSign({ apiKey: 'key-a', fetch: own.fetch }).getEnvelope(ENVELOPE);
    expect(own.requests[0]!.url).toBe(`${apiDocument.servers[0]!.url}/envelopes/env_1`);

    const other = standIn();
    const baseUrl = 'https://api.example.com';
    await new XipSign({ apiKey: 'key-a', baseUrl, fetch: other.fetch }).getEnvelope(ENVELOPE);
    expect(other.requests[0]!.url).toBe(`${baseUrl}/envelopes/env_1`);
  });

  it('sends the key as a bearer token and the version the SDK was generated from', async () => {
    const { fetch, requests } = standIn();
    await new XipSign({ apiKey: 'key-a', fetch }).getEnvelope(ENVELOPE);

    expect(requests[0]!.headers.get('Authorization')).toBe('Bearer key-a');
    expect(requests[0]!.headers.get('Xip-Version')).toBe(API_VERSION);
    expect(API_VERSION).toBe(apiDocument.info.version);
  });

  it('sends a call’s body as JSON, and its own headers beside the key and the version', async () => {
    const { fetch, requests } = standIn(201);
    await new XipSign({ apiKey: 'key-a', fetch }).createEnvelope({
      headers: { 'Idempotency-Key': 'create-1' },
      body: NEW_ENVELOPE,
    });
    const request = requests[0]!;

    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(request.headers.get('Idempotency-Key')).toBe('create-1');
    expect(request.headers.get('Authorization')).toBe('Bearer key-a');
    expect(request.headers.get('Xip-Version')).toBe(API_VERSION);
    expect(await request.json()).toEqual(NEW_ENVELOPE);
  });

  it('keeps each client’s key to itself', async () => {
    const a = standIn();
    const b = standIn();
    const first = new XipSign({ apiKey: 'key-a', fetch: a.fetch });
    const second = new XipSign({ apiKey: 'key-b', fetch: b.fetch });

    await first.getEnvelope(ENVELOPE);
    await second.getEnvelope(ENVELOPE);

    expect(a.requests[0]!.headers.get('Authorization')).toBe('Bearer key-a');
    expect(b.requests[0]!.headers.get('Authorization')).toBe('Bearer key-b');
  });

  it('answers a refusal as `error`, or throws it where the call asks', async () => {
    const { fetch } = standIn(401, refusal);
    const xipsign = new XipSign({ apiKey: 'key-a', fetch });

    const { data, error, response } = await xipsign.getEnvelope(ENVELOPE);
    expect(data).toBeUndefined();
    expect(error).toEqual(refusal);
    expect(response?.status).toBe(401);

    const thrown = xipsign.getEnvelope({ ...ENVELOPE, throwOnError: true });
    await expect(thrown).rejects.toEqual(refusal);
  });

  it('has one method for each operation the document names, sending its method and path', async () => {
    expect(Object.keys(calls).sort()).toEqual(operations.map((operation) => operation.id).sort());

    for (const operation of operations) {
      const { fetch, requests } = standIn();
      await calls[operation.id]!(new XipSign({ apiKey: 'key-a', fetch }));
      const path = operation.path.replace(/\{[^}]+\}/g, PATH_IDS[operation.id] ?? ENVELOPE.path.id);

      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe(operation.method.toUpperCase());
      expect(new URL(requests[0]!.url).pathname).toBe(path);
    }
  });
});
