import { checkAnswer, keepRefusals } from './answers.js';
import { API_VERSION } from './api-version.gen.js';
import { createClient, createConfig } from './client/client/index.js';
import { client as documentClient } from './client/client.gen.js';
import { XipSignApi } from './client/sdk.gen.js';
import { hideCredentials } from './masking.js';
import { MESSAGES } from './messages.js';
import { checkPath } from './path-guard.js';
import { checkedBaseUrl, refuseCallOptions, signingFetch } from './transport.js';

export { UnreadableAnswerError } from './answers.js';
export { API_VERSION };
export type * from './client/types.gen.js';
export { WEBHOOK_TOLERANCE_SECONDS } from './config.js';
export {
  verifyWebhook,
  WebhookVerificationError,
  type VerifyWebhookOptions,
  type WebhookEvent,
  type WebhookHeaders,
  type WebhookVerificationReason,
} from './webhooks.js';

/** What `new XipSign()` takes. */
export interface XipSignOptions {
  /**
   * Your API key, made in the developer console, or the access token of an app a person connected
   * to their organization, which the calls for connected apps take. Keep it on your server.
   */
  apiKey: string;
  /**
   * Where the API answers: `https://api.xipsign.com` unless you name another. It is an https
   * address, or http on this machine, `localhost`, `127.0.0.0/8` or `[::1]`, with your own `fetch`.
   */
  baseUrl?: string;
  /**
   * The fetch each request is sent with: the runtime's own unless you give one. It is called as the
   * runtime's is, `(request, init)`, with the key in `init`'s headers. An http `baseUrl` needs one of
   * yours.
   */
  fetch?: typeof fetch;
}

/**
 * XipSign's API, one method for each operation its document names, each named by its operation
 * id. Each request carries your key or access token and the version of the API this SDK was
 * generated from, `API_VERSION`, and nothing a method answers or throws carries either. A method
 * answers `{ data, error }`: `data` where the call went through, and `error`, the API's refusal,
 * where it didn't. It throws an `UnreadableAnswerError` where the answer isn't the API's, and the
 * runtime's own error where no answer came. An object of an answer that holds a credential, such as
 * a link to a document or a webhook's signing secret, prints it as * in console.log and
 * util.inspect. Pass on the member rather than the object: React's development build warns where
 * such an object goes from a server component to a client one.
 *
 * ```ts
 * const xipsign = new XipSign({ apiKey: process.env.XIPSIGN_KEY! });
 * const { data, error } = await xipsign.getEnvelope({ path: { id } });
 * ```
 */
export class XipSign extends XipSignApi {
  constructor(options: XipSignOptions) {
    if (!sendable(options?.apiKey)) throw new TypeError(MESSAGES.apiKeyMissing);
    const baseUrl = options.baseUrl ?? documentClient.getConfig().baseUrl;
    const base = checkedBaseUrl(baseUrl, options.fetch);
    const send = signingFetch(options.apiKey, base, options.fetch);
    const client = createClient(
      createConfig({
        baseUrl,
        fetch: send,
        headers: { 'Xip-Version': API_VERSION },
        // An answer is read as JSON whatever its Content-Type says, once checkAnswer has found it the API's.
        parseAs: 'json',
        responseTransformer: hideCredentials,
      }),
    );
    client.interceptors.request.use(refuseCallOptions(base, send));
    client.interceptors.request.use(checkPath);
    client.interceptors.response.use(checkAnswer);
    client.interceptors.error.use(keepRefusals);
    super({ client });
  }
}

/** Whether `apiKey` is a key a request can carry: text, and text a header can hold. */
function sendable(apiKey: unknown): apiKey is string {
  if (typeof apiKey !== 'string' || apiKey.trim() === '') return false;
  try {
    new Headers().set('Authorization', `Bearer ${apiKey}`);
    return true;
  } catch {
    // The runtime's own error quotes the value, so it goes no further.
    return false;
  }
}
