/**
 * The SDK's defaults: the one place each is set, which the code and its specs read, and which a
 * call may replace with a value of its own.
 */

/**
 * How far a webhook's `webhook-timestamp` may be from now, either way, in seconds, for
 * `verifyWebhook` to take it, unless the call gives its own `toleranceSeconds`: Standard Webhooks'
 * five minutes.
 */
export const WEBHOOK_TOLERANCE_SECONDS = 300;
