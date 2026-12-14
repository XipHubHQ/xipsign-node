/**
 * The SDK's own messages, each what happened and what to do. Their text never holds a key, a
 * secret or a signature.
 */
export const MESSAGES = {
  /** `new XipSign()` without a key a request can carry. */
  apiKeyMissing:
    'XipSign needs your API key: new XipSign({ apiKey }). Make one at https://developer.xipsign.com/console/keys.',
  /** `new XipSign()` with a base URL that is neither https nor http on this machine. */
  baseUrlNotHttps: 'baseUrl needs an https address.',
  /** `new XipSign()` with an http base URL on this machine and no fetch of the caller's own. */
  baseUrlNeedsFetch:
    'An http baseUrl needs your own fetch: new XipSign({ apiKey, baseUrl, fetch }).',
  /** A call whose answer isn't the API's, such as a gateway's page or an empty body. */
  answerUnreadable: "The answer couldn't be read.",
  /** `verifyWebhook` with a request XipSign didn't sign with your secret. */
  webhookUnverified: "XipSign couldn't verify this webhook. Don't act on it.",
} as const;
