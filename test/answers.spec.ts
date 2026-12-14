import { describe, expect, it } from 'vitest';
import { OPERATIONS, REFUSAL } from '../src/answer-shapes.gen.js';
import { type ApiError, UnreadableAnswerError, XipSign } from '../src/index.js';
import { MESSAGES } from '../src/messages.js';
import { type Answer, operations, standIn } from './stand-in.js';

/**
 * What a call hands on: an answer only where its whole body is one JSON value of the shape the
 * API's document gives it, the operation's answer where the call went through and the API's
 * refusal where it didn't. Any other answer is an UnreadableAnswerError with the answer's status
 * and headers, Retry-After among them.
 */

/** The envelope each call names. */
const ENVELOPE = { path: { id: 'env_1' } };

/** The envelope the document gives as getEnvelope's example. */
const envelope = operations.find((operation) => operation.id === 'getEnvelope')!.example as Record<
  string,
  unknown
>;

/** The first document of that envelope. */
const firstDocument = (envelope['documents'] as Array<Record<string, unknown>>)[0]!;

/** What getEnvelope throws where its answer is `answer`. */
async function thrownFor(answer: Answer): Promise<unknown> {
  const { fetch } = standIn(answer);
  return new XipSign({ apiKey: 'key-a', fetch }).getEnvelope(ENVELOPE).then(
    () => {
      throw new Error(`getEnvelope answered ${answer.status} where it should have thrown`);
    },
    (error: unknown) => error,
  );
}

describe('an answer', () => {
  it('that isn’t the API’s throws an UnreadableAnswerError, with its status and headers', async () => {
    const html = { 'Content-Type': 'text/html' };
    const answers: Answer[] = [
      { status: 502, body: '<html><body>Bad gateway</body></html>', headers: html },
      { status: 503, body: '<html><body>Service unavailable</body></html>', headers: html },
      { status: 200, body: '<html><body>Welcome</body></html>', headers: html },
      { status: 200, body: '' },
      { status: 500, body: '' },
      { status: 200, body: 'null' },
      { status: 200, body: `${JSON.stringify(envelope)},${JSON.stringify(envelope)}` },
      { status: 200, body: [envelope] },
      { status: 200, body: {} },
      { status: 200, body: { ...envelope, title: 5 } },
      {
        status: 200,
        body: { ...envelope, documents: [{ ...firstDocument, size_bytes: '214310' }] },
      },
      { status: 200, body: { ...envelope, sealed_copy: 'none' } },
      { status: 400, body: { error: { code: 1, message: true, request_id: 5 } } },
      { status: 400, body: { error: { code: 'invalid_request' } } },
      { status: 400, body: { message: 'Bad request' } },
      { status: 401, body: '{"error":{"code":"unauthorized","message":"x","request_id":"r"}},{}' },
    ];

    for (const answer of answers) {
      const error = await thrownFor(answer);

      expect(error).toBeInstanceOf(UnreadableAnswerError);
      expect((error as UnreadableAnswerError).message).toBe(MESSAGES.answerUnreadable);
      expect((error as UnreadableAnswerError).status).toBe(answer.status);
      expect((error as UnreadableAnswerError).headers.get('Content-Type')).toBe(
        answer.headers?.['Content-Type'] ?? 'application/json',
      );
    }
  });

  it('that is a gateway’s page keeps its Retry-After on the error', async () => {
    const error = await thrownFor({
      status: 503,
      body: '<html><body>Service unavailable</body></html>',
      headers: { 'Content-Type': 'text/html', 'Retry-After': '30' },
    });

    expect((error as UnreadableAnswerError).headers.get('Retry-After')).toBe('30');
  });

  it('that is the API’s 429 or 503 is its refusal, with Retry-After on the response', async () => {
    const refusal: ApiError = {
      error: { code: 'rate_limit_exceeded', message: 'stand-in', request_id: 'req_1' },
    };
    for (const status of [429, 503]) {
      const { fetch } = standIn({ status, body: refusal, headers: { 'Retry-After': '7' } });
      const { data, error, response } = await new XipSign({ apiKey: 'key-a', fetch }).getEnvelope(
        ENVELOPE,
      );

      expect(data).toBeUndefined();
      expect(error).toEqual(refusal);
      expect(response!.status).toBe(status);
      expect(response!.headers.get('Retry-After')).toBe('7');
    }
  });

  it('of the API’s shape is handed on, with a member or a value the document doesn’t name', async () => {
    const answer = { ...envelope, status: 'archived', note: 'a member the document doesn’t name' };
    const { fetch } = standIn({ status: 200, body: answer });
    const { data, error } = await new XipSign({ apiKey: 'key-a', fetch }).getEnvelope(ENVELOPE);

    expect(error).toBeUndefined();
    expect(data).toEqual(answer);
  });

  it('of the API’s shape is read as JSON whatever its Content-Type says', async () => {
    const { fetch } = standIn({
      status: 200,
      body: envelope,
      headers: { 'Content-Type': 'text/plain' },
    });
    const { data } = await new XipSign({ apiKey: 'key-a', fetch }).getEnvelope(ENVELOPE);

    expect(data).toEqual(envelope);
  });

  it('that never came throws as the runtime gives it', async () => {
    const failure = new TypeError('fetch failed');
    const down: typeof globalThis.fetch = async () => {
      throw failure;
    };

    await expect(new XipSign({ apiKey: 'key-a', fetch: down }).getEnvelope(ENVELOPE)).rejects.toBe(
      failure,
    );
  });

  it('is held to the shape the document gives each operation and the refusal', () => {
    expect(Object.keys(OPERATIONS).sort()).toEqual(
      operations.map((operation) => `${operation.method} ${operation.path}`).sort(),
    );
    for (const operation of operations) {
      expect(OPERATIONS[`${operation.method} ${operation.path}`]!.name).toBe(operation.id);
    }
    expect(REFUSAL.required).toEqual(['error']);
  });
});
