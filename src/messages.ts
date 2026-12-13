/**
 * The SDK's own messages, each what happened and what to do. Their text never holds a key, a
 * secret or a signature.
 */
export const MESSAGES = {
  /** `new XipSign()` without a key a request can carry. */
  apiKeyMissing:
    'XipSign needs your API key: new XipSign({ apiKey }). Make one at https://developer.xipsign.com/console/keys.',
  /** `verifyWebhook` with a request XipSign didn't sign with your secret. */
  webhookUnverified: "XipSign couldn't verify this webhook. Don't act on it.",
} as const;
