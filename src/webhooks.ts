/**
 * The check that a webhook came from XipSign: Standard Webhooks' `v1` signature, the base64
 * HMAC-SHA256, under your signing secret, of the request's `webhook-id`, a dot, its
 * `webhook-timestamp`, a dot and its body as it came. The signature is compared by Web Crypto's
 * `verify`, in constant time.
 */
import type { Webhooks } from './client/types.gen.js';
import { WEBHOOK_TOLERANCE_SECONDS } from './config.js';
import { MESSAGES } from './messages.js';

/** What a signing secret starts with, before the base64 of its key. */
const SECRET_PREFIX = 'whsec_';

/** The version of the scheme each signature this check takes starts with. */
const SIGNATURE_VERSION = 'v1';

/**
 * An event XipSign posts to a webhook of yours, one of those the API's document names, told apart
 * by its `type`. An event added to the API later is read too, its `type` none of these.
 */
export type WebhookEvent = Webhooks['body'];

/** Why `verifyWebhook` refused a request. */
export type WebhookVerificationReason =
  | 'secret_invalid'
  | 'tolerance_invalid'
  | 'headers_missing'
  | 'timestamp_invalid'
  | 'timestamp_outside_tolerance'
  | 'body_invalid'
  | 'signature_mismatch';

/** What `verifyWebhook` throws: one message, with `reason` saying why. */
export class WebhookVerificationError extends Error {
  /** Why the request wasn't taken. */
  readonly reason: WebhookVerificationReason;

  constructor(reason: WebhookVerificationReason) {
    super(MESSAGES.webhookUnverified);
    this.name = 'WebhookVerificationError';
    this.reason = reason;
  }
}

/** A request's headers as Node gives them: an object of names to values. */
type HeaderRecord = Readonly<Record<string, string | readonly string[] | undefined>>;

/** A request's headers: a `Headers`, or an object of names to values. */
export type WebhookHeaders = Headers | HeaderRecord;

/** What `verifyWebhook` takes. */
export interface VerifyWebhookOptions {
  /**
   * The request's body as it came: its bytes, or their text. A body parsed as JSON and written
   * again isn't the one XipSign signed.
   */
  readonly body: string | Uint8Array | ArrayBuffer;
  /** The request's headers. */
  readonly headers: WebhookHeaders;
  /** The webhook's signing secret, `whsec_...`, or each of them while you hold two. */
  readonly secret: string | readonly string[];
  /**
   * How far the request's `webhook-timestamp` may be from now, either way, in seconds, 0 or more:
   * `WEBHOOK_TOLERANCE_SECONDS` unless you give another.
   */
  readonly toleranceSeconds?: number;
}

/**
 * The event a webhook carries, once its signature is XipSign's under your secret and its
 * `webhook-timestamp` is no further from now than the tolerance. Otherwise it throws a
 * `WebhookVerificationError`. Take each event once: XipSign sends one that isn't taken again, with
 * the same `webhook-id`.
 */
export async function verifyWebhook(options: VerifyWebhookOptions): Promise<WebhookEvent> {
  const keys = await keysOf(options.secret);
  const tolerance = options.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new WebhookVerificationError('tolerance_invalid');
  }
  const id = headerOf(options.headers, 'webhook-id');
  const timestamp = headerOf(options.headers, 'webhook-timestamp');
  const signatures = headerOf(options.headers, 'webhook-signature');
  if (!id || !timestamp || !signatures) throw new WebhookVerificationError('headers_missing');
  if (!/^\d+$/.test(timestamp)) throw new WebhookVerificationError('timestamp_invalid');
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > tolerance) {
    throw new WebhookVerificationError('timestamp_outside_tolerance');
  }
  const body = bytesOfBody(options.body);
  const prefix = new TextEncoder().encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix);
  signed.set(body, prefix.length);
  if (!(await signedByAny(keys, signatures, signed))) {
    throw new WebhookVerificationError('signature_mismatch');
  }
  try {
    return JSON.parse(new TextDecoder().decode(body)) as WebhookEvent;
  } catch {
    throw new WebhookVerificationError('body_invalid');
  }
}

/** The HMAC key of each secret given, or `secret_invalid` where one isn't `whsec_` and base64. */
async function keysOf(secret: string | readonly string[]): Promise<CryptoKey[]> {
  const secrets: readonly unknown[] =
    typeof secret === 'string' ? [secret] : Array.isArray(secret) ? secret : [];
  if (secrets.length === 0) throw new WebhookVerificationError('secret_invalid');
  return Promise.all(
    secrets.map((one) => {
      const bytes =
        typeof one === 'string' && one.startsWith(SECRET_PREFIX)
          ? base64Bytes(one.slice(SECRET_PREFIX.length))
          : undefined;
      if (bytes === undefined || bytes.length === 0) {
        throw new WebhookVerificationError('secret_invalid');
      }
      return globalThis.crypto.subtle.importKey(
        'raw',
        bytes,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify'],
      );
    }),
  );
}

/** A header's value, by its name in any case, or undefined where the request has none. */
function headerOf(headers: WebhookHeaders, name: string): string | undefined {
  if (isHeaders(headers)) return headers.get(name) ?? undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name || value === undefined) continue;
    return typeof value === 'string' ? value : value.join(' ');
  }
  return undefined;
}

/** Whether `headers` is a `Headers`, of this runtime or another's. */
function isHeaders(headers: WebhookHeaders): headers is Headers {
  return typeof (headers as { get?: unknown }).get === 'function';
}

/** The body's bytes, or `body_invalid` where it's neither bytes nor text. */
function bytesOfBody(body: unknown): Uint8Array {
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  throw new WebhookVerificationError('body_invalid');
}

/** Whether any `v1` signature in the header is the HMAC of `signed` under any of the keys. */
async function signedByAny(
  keys: readonly CryptoKey[],
  header: string,
  signed: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  for (const entry of header.split(' ')) {
    const comma = entry.indexOf(',');
    if (comma < 0 || entry.slice(0, comma) !== SIGNATURE_VERSION) continue;
    const signature = base64Bytes(entry.slice(comma + 1));
    if (signature === undefined) continue;
    for (const key of keys) {
      if (await globalThis.crypto.subtle.verify('HMAC', key, signature, signed)) return true;
    }
  }
  return false;
}

/** The bytes `text` holds in base64, or undefined where it isn't base64. */
function base64Bytes(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return undefined;
  try {
    return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}
