import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_VERSION,
  type VerifyWebhookOptions,
  WEBHOOK_TOLERANCE_SECONDS,
  type WebhookEvent,
  type WebhookVerificationReason,
  WebhookVerificationError,
  verifyWebhook,
} from '../src/index.js';
import { MESSAGES } from '../src/messages.js';
import { apiDocument } from './stand-in.js';

/**
 * The check that a webhook came from XipSign, against deliveries signed as XipSign's server signs
 * them: `v1,` and the base64 HMAC-SHA256, under the secret's bytes, of `{id}.{timestamp}.{body}`,
 * one for each active secret, separated by a space.
 */

/** Signing secrets as XipSign writes them, `whsec_` and 32 bytes in base64, made for the spec. */
const SECRET = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;
const OTHER_SECRET = `whsec_${Buffer.alloc(32, 9).toString('base64')}`;

/** The clock every spec reads, in Unix seconds. */
const NOW = Date.parse('2026-12-11T23:30:00.000Z') / 1000;

const EVENT: WebhookEvent = {
  id: 'evt_1',
  type: 'envelope.completed',
  api_version: API_VERSION,
  created_at: '2026-12-11T23:29:58.000Z',
  data: {
    id: 'env_1',
    title: 'Closing agreement, 12 Alder Court',
    status: 'completed',
    seal_failure: null,
    sealed_copy: {
      size_bytes: 1024,
      sha256: 'a'.repeat(64),
      sealed_at: '2026-12-11T23:29:58.000Z',
    },
    routing: 'in_order',
    created_at: '2026-12-11T23:02:11.000Z',
    expires_at: '2027-01-09T14:02:11.000Z',
    documents: [],
    recipients: [],
  },
};
const BODY = JSON.stringify(EVENT);

/** The `webhook-signature` XipSign's server sends for `body`, under each of `secrets`. */
function signatureOf(secrets: string[], id: string, timestamp: number, body: string): string {
  return secrets
    .map((secret) => {
      const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
      const signed = `${id}.${timestamp}.${body}`;
      return `v1,${createHmac('sha256', key).update(signed).digest('base64')}`;
    })
    .join(' ');
}

/** A delivery of `body` signed under `secrets` at `timestamp`, as its headers carry it. */
function headersOf(body = BODY, timestamp = NOW, secrets = [SECRET]): Record<string, string> {
  return {
    'webhook-id': 'msg_1',
    'webhook-timestamp': String(timestamp),
    'webhook-signature': signatureOf(secrets, 'msg_1', timestamp, body),
  };
}

/** What `verifyWebhook` refuses `options` with, which must be a `WebhookVerificationError`. */
async function refusalOf(options: VerifyWebhookOptions): Promise<WebhookVerificationError> {
  const thrown: unknown = await verifyWebhook(options).catch((error: unknown) => error);
  expect(thrown).toBeInstanceOf(WebhookVerificationError);
  return thrown as WebhookVerificationError;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('verifyWebhook()', () => {
  it('answers the event of a delivery XipSign signed, whatever form its body and headers take', async () => {
    const headers = headersOf();
    const capitalized = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name.replace(/^w/, 'W'), value]),
    );
    const bytes = new TextEncoder().encode(BODY);
    const forms: VerifyWebhookOptions[] = [
      { body: BODY, headers, secret: SECRET },
      { body: bytes, headers: new Headers(headers), secret: SECRET },
      { body: bytes.slice().buffer, headers: capitalized, secret: SECRET },
    ];

    for (const options of forms) {
      expect(await verifyWebhook(options)).toEqual(EVENT);
    }
  });

  it('takes a signature under any secret it was sent under, and any secret you hold', async () => {
    const both = headersOf(BODY, NOW, [OTHER_SECRET, SECRET]);
    const signatures = both['webhook-signature']!.split(' ');
    const forms: VerifyWebhookOptions[] = [
      { body: BODY, headers: both, secret: SECRET },
      { body: BODY, headers: { ...both, 'webhook-signature': signatures }, secret: SECRET },
      { body: BODY, headers: headersOf(), secret: [OTHER_SECRET, SECRET] },
    ];

    for (const options of forms) {
      expect(await verifyWebhook(options)).toEqual(EVENT);
    }
  });

  it('takes a timestamp as far from now as its tolerance, either way, and no farther', async () => {
    // Each tolerance a call gives, undefined where it gives none, and how far it reaches.
    const tolerances: Array<[number | undefined, number]> = [
      [undefined, WEBHOOK_TOLERANCE_SECONDS],
      [60, 60],
      [0, 0],
    ];

    for (const [toleranceSeconds, edge] of tolerances) {
      const at = (timestamp: number): VerifyWebhookOptions => ({
        body: BODY,
        headers: headersOf(BODY, timestamp),
        secret: SECRET,
        toleranceSeconds,
      });
      for (const timestamp of [NOW - edge, NOW + edge]) {
        expect(await verifyWebhook(at(timestamp))).toEqual(EVENT);
      }
      for (const timestamp of [NOW - edge - 1, NOW + edge + 1]) {
        expect((await refusalOf(at(timestamp))).reason).toBe('timestamp_outside_tolerance');
      }
    }
  });

  it('refuses a delivery it can’t verify, saying why, in its one message', async () => {
    const headers = headersOf();
    const signature = headers['webhook-signature']!;
    const delivery: VerifyWebhookOptions = { body: BODY, headers, secret: SECRET };
    const without = (name: string): VerifyWebhookOptions => ({
      ...delivery,
      headers: Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name)),
    });
    const changed = (name: string, value: string): VerifyWebhookOptions => ({
      ...delivery,
      headers: { ...headers, [name]: value },
    });
    const cases: Array<[WebhookVerificationReason, VerifyWebhookOptions]> = [
      ['secret_invalid', { ...delivery, secret: SECRET.slice('whsec_'.length) }],
      ['secret_invalid', { ...delivery, secret: 'whsec_not base64' }],
      ['secret_invalid', { ...delivery, secret: 'whsec_' }],
      ['secret_invalid', { ...delivery, secret: [] }],
      ['tolerance_invalid', { ...delivery, toleranceSeconds: -1 }],
      ['tolerance_invalid', { ...delivery, toleranceSeconds: NaN }],
      ['tolerance_invalid', { ...delivery, toleranceSeconds: Infinity }],
      ['tolerance_invalid', { ...delivery, toleranceSeconds: '300' as unknown as number }],
      ['headers_missing', without('webhook-id')],
      ['headers_missing', without('webhook-timestamp')],
      ['headers_missing', without('webhook-signature')],
      ['headers_missing', changed('webhook-id', '')],
      ['timestamp_invalid', changed('webhook-timestamp', '1.5')],
      ['body_invalid', { ...delivery, body: EVENT as unknown as string }],
      ['signature_mismatch', { ...delivery, body: `${BODY} ` }],
      ['signature_mismatch', { ...delivery, secret: OTHER_SECRET }],
      ['signature_mismatch', changed('webhook-id', 'msg_2')],
      ['signature_mismatch', changed('webhook-signature', signature.replace('v1,', 'v2,'))],
      ['signature_mismatch', changed('webhook-signature', 'v1,not base64')],
    ];

    for (const [reason, options] of cases) {
      const refusal = await refusalOf(options);
      expect(refusal.reason).toBe(reason);
      expect(refusal.message).toBe(MESSAGES.webhookUnverified);
    }
  });

  it('answers each event of a recipient’s turn, told apart by its type', async () => {
    for (const type of ['recipient.signed', 'recipient.approved', 'recipient.handed_off']) {
      const delivery = apiDocument.webhooks[type]!.post.requestBody.content['application/json']!;
      const body = JSON.stringify(delivery.example);
      const event = await verifyWebhook({ body, headers: headersOf(body), secret: SECRET });

      expect(event).toEqual(delivery.example);
      if (
        event.type !== 'recipient.signed' &&
        event.type !== 'recipient.approved' &&
        event.type !== 'recipient.handed_off'
      ) {
        throw new Error(`${type} was read as ${event.type}`);
      }
      expect(event.data.recipient_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    }
  });

  it('answers an event added later, with what it carries', async () => {
    const recipient = { role: 'witness', status: 'sealed', host_email: 'casey.morgan@example.com' };
    const later = {
      ...EVENT,
      type: 'envelope.archived',
      note: 'a member added later',
      data: { ...EVENT.data, recipients: [recipient] },
    };
    const body = JSON.stringify(later);
    const event: unknown = await verifyWebhook({ body, headers: headersOf(body), secret: SECRET });

    expect(event).toEqual(later);
  });

  it('refuses a body XipSign signed that isn’t JSON', async () => {
    const body = 'not JSON';
    const refusal = await refusalOf({ body, headers: headersOf(body), secret: SECRET });

    expect(refusal.reason).toBe('body_invalid');
  });
});
