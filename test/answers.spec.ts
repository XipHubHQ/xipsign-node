import { describe, expect, it } from 'vitest';
import { OPERATIONS, REFUSAL } from '../src/answer-shapes.gen.js';
import { type ApiError, UnreadableAnswerError, XipSign } from '../src/index.js';
import { MESSAGES } from '../src/messages.js';
import { type Answer, operations, standIn } from './stand-in.js';

/**
 * What a call hands on: an answer only where its whole body is one JSON value of the shape the
 * API's document gives it, the operation's answer where the call went through and the API's
 * refusal where it didn't, or, for an operation that answers with no body, where its status is 204.
 * Any other answer is an UnreadableAnswerError with the answer's status and headers, Retry-After
 * among them.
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

  it('names an approver who approved and a turn handed on, as the SDK’s types hold them', async () => {
    const recipient = (envelope['recipients'] as Array<Record<string, unknown>>)[0]!;
    const answer = {
      ...envelope,
      recipients: [
        {
          ...recipient,
          role: 'approver',
          status: 'approved',
          approved_at: '2026-12-10T21:12:04.000Z',
        },
        {
          ...recipient,
          status: 'handed_off',
          handed_off_at: '2026-12-10T21:12:04.000Z',
          handed_off_to: '01JF8Q4ZK3M7T2V9W5X1YH0RAK',
        },
        { ...recipient, role: 'signer', host_email: 'casey.morgan@example.com' },
      ],
    };
    const { fetch } = standIn({ status: 200, body: answer });
    const { data } = await new XipSign({ apiKey: 'key-a', fetch }).getEnvelope(ENVELOPE);

    const approved = data!.recipients.filter(
      (each) => each.role === 'approver' && each.status === 'approved',
    );
    const handedOn = data!.recipients.filter((each) => each.status === 'handed_off');
    expect(approved.map((each) => each.approved_at)).toEqual(['2026-12-10T21:12:04.000Z']);
    expect(handedOn.map((each) => each.handed_off_to)).toEqual(['01JF8Q4ZK3M7T2V9W5X1YH0RAK']);
    expect(data!.recipients.at(-1)!.host_email).toBe('casey.morgan@example.com');
  });

  it('is handed on with a role, a status or a field’s kind added later', async () => {
    const recipient = (envelope['recipients'] as Array<Record<string, unknown>>)[0]!;
    const later = {
      ...envelope,
      recipients: [{ ...recipient, role: 'witness', status: 'sealed', nickname: 'added later' }],
    };
    const read = standIn({ status: 200, body: later });
    const { data } = await new XipSign({ apiKey: 'key-a', fetch: read.fetch }).getEnvelope(
      ENVELOPE,
    );
    expect(data).toEqual(later);

    const waiting = operations.find((operation) => operation.id === 'getSigningRequest')!
      .example as { fields: Array<Record<string, unknown>> };
    const fields = [{ ...waiting.fields[0], kind: 'stamp', note: 'added later' }];
    const signing = standIn({ status: 200, body: { ...waiting, fields } });
    const request = await new XipSign({ apiKey: 'key-a', fetch: signing.fetch }).getSigningRequest(
      ENVELOPE,
    );
    expect(request.data).toEqual({ ...waiting, fields });
  });

  it('is handed on with a filled value of a later kind, and holds a named one to its own', async () => {
    const waiting = operations.find((operation) => operation.id === 'getSigningRequest')!
      .example as { filled: Array<Record<string, unknown>> };
    const filled = (value: Record<string, unknown>) => ({
      ...waiting,
      filled: [{ ...waiting.filled[0], kind: value['kind'], value }],
    });

    const later = filled({ kind: 'rating', stars: 5 });
    const read = standIn({ status: 200, body: later });
    const { data } = await new XipSign({ apiKey: 'key-a', fetch: read.fetch }).getSigningRequest(
      ENVELOPE,
    );
    expect(data).toEqual(later);

    // A day's member, under the kind of a text.
    const short = standIn({ status: 200, body: filled({ kind: 'text', day: '2026-12-10' }) });
    const call = new XipSign({ apiKey: 'key-a', fetch: short.fetch }).getSigningRequest(ENVELOPE);
    await expect(call).rejects.toBeInstanceOf(UnreadableAnswerError);
  });

  it('that is a refusal with a code added later is its refusal', async () => {
    const refusal = {
      error: { code: 'a_code_added_later', message: 'stand-in', request_id: 'req_1' },
    };
    const { fetch } = standIn({ status: 409, body: refusal });
    const { error } = await new XipSign({ apiKey: 'key-a', fetch }).getEnvelope(ENVELOPE);

    expect(error).toEqual(refusal);
  });

  it('with no body is the whole answer of a webhook’s removal only as a 204', async () => {
    const webhook = { path: { id: 'wh_1' } };
    const removed = await new XipSign({ apiKey: 'key-a', fetch: standIn().fetch }).deleteWebhook(
      webhook,
    );
    expect(removed.error).toBeUndefined();
    expect(removed.response!.status).toBe(204);

    for (const answer of [
      { status: 200, body: '<html><body>Welcome</body></html>' },
      { status: 200, body: '' },
      { status: 200, body: {} },
    ]) {
      const { fetch } = standIn(answer);
      const call = new XipSign({ apiKey: 'key-a', fetch }).deleteWebhook(webhook);

      await expect(call).rejects.toBeInstanceOf(UnreadableAnswerError);
    }

    const notFound = { error: { code: 'not_found', message: 'stand-in', request_id: 'req_1' } };
    const { fetch } = standIn({ status: 404, body: notFound });
    const missing = await new XipSign({ apiKey: 'key-a', fetch }).deleteWebhook(webhook);
    expect(missing.error).toEqual(notFound);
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
