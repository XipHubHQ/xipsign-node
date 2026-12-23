import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { XipSign } from '../src/index.js';
import { operations, standIn } from './stand-in.js';

/**
 * An answer's own credential prints as * through util.inspect, as console.log prints it, and is the
 * value the API answered in the answer itself and in its JSON.
 */

/** What of the document's examples holds a credential. */
interface Answered {
  secret: string;
  embed_url: string;
  prepare_url: string;
  url: string;
  documents: Array<{ link: { url: string } }>;
}

/** The example the document gives of the answer to `operation`. */
function example(operation: string): Answered {
  return operations.find((each) => each.id === operation)!.example as Answered;
}

/** Whatever `value` prints as: through `inspect`, at every depth and with what it hides. */
function inspected(value: unknown): string {
  return inspect(value, { depth: Infinity, showHidden: true, getters: true });
}

/** The webhook the specs make. */
const WEBHOOK = {
  headers: { 'Idempotency-Key': 'webhook-1' },
  body: {
    url: 'https://hooks.example-app.com/xipsign',
    events: ['envelope.completed' as const],
  },
};

/** Each call whose answer holds a credential: its operation, the member, and the value answered. */
const HELD: Array<{
  operation: string;
  member: string;
  credential: (answer: Answered) => string;
  call: (xipsign: XipSign) => Promise<{ data?: unknown }>;
}> = [
  {
    operation: 'createWebhook',
    member: 'secret',
    credential: (answer) => answer.secret,
    call: (xipsign) => xipsign.createWebhook(WEBHOOK),
  },
  {
    operation: 'createSigningSession',
    member: 'embed_url',
    credential: (answer) => answer.embed_url,
    call: (xipsign) =>
      xipsign.createSigningSession({
        path: { id: 'env_1' },
        headers: { 'Idempotency-Key': 'session-1' },
        body: { recipient_id: 'rcp_1', origin: 'https://app.lender.example' },
      }),
  },
  {
    operation: 'createDraft',
    member: 'prepare_url',
    credential: (answer) => answer.prepare_url,
    call: (xipsign) =>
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
  },
  {
    operation: 'getSealedCopy',
    member: 'url',
    credential: (answer) => answer.url,
    call: (xipsign) => xipsign.getSealedCopy({ path: { id: 'env_1' } }),
  },
  {
    operation: 'getSigningRequest',
    member: 'url',
    credential: (answer) => answer.documents[0]!.link.url,
    call: (xipsign) => xipsign.getSigningRequest({ path: { id: 'env_1' } }),
  },
];

describe('a credential an answer holds', () => {
  it('prints as * in what a call answers, and is the answer’s own value', async () => {
    for (const { operation, member, credential, call } of HELD) {
      const answer = example(operation);
      const result = await call(new XipSign({ apiKey: 'key-a', fetch: standIn().fetch }));

      expect(inspected(result)).toContain(`${member}: '*'`);
      expect(inspected(result)).not.toContain(credential(answer));
      expect(result.data).toEqual(answer);
      expect(JSON.stringify(result.data)).toContain(credential(answer));
    }
  });

  it('is not a webhook’s own address, which prints as it is', async () => {
    const { data } = await new XipSign({ apiKey: 'key-a', fetch: standIn().fetch }).createWebhook(
      WEBHOOK,
    );

    expect(inspected(data)).toContain(example('createWebhook').url);
  });

  it('that the answer doesn’t hold prints as null', async () => {
    const answer = { ...example('createWebhook'), secret: null };
    const { fetch } = standIn({ status: 201, body: answer });
    const { data } = await new XipSign({ apiKey: 'key-a', fetch }).createWebhook(WEBHOOK);

    expect(inspected(data)).toContain('secret: null');
  });
});
