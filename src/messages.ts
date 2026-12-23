/**
 * The SDK's own messages, each what happened and what to do. Their text never holds a key, a
 * secret or a signature.
 */
export const MESSAGES = {
  /** `new XipSign()` without a key a request can carry. */
  apiKeyMissing:
    'XipSign needs your API key or access token: new XipSign({ apiKey }). Make a key at https://developer.xipsign.com/console/keys.',
  /** `new XipSign()` with a base URL that is neither https nor http on this machine. */
  baseUrlNotHttps: 'baseUrl needs an https address.',
  /** `new XipSign()` with an http base URL on this machine and no fetch of the caller's own. */
  baseUrlNeedsFetch:
    'An http baseUrl needs your own fetch: new XipSign({ apiKey, baseUrl, fetch }).',
  /** A call that gives a key of its own, by `auth` or by an Authorization header. */
  callKeyRefused: 'A call takes no key of its own: make a new XipSign({ apiKey }) for each key.',
  /** A call that gives a `fetch` of its own. */
  callFetchRefused:
    'A call takes no fetch of its own: give yours to new XipSign({ apiKey, fetch }).',
  /** A call whose address is at another origin than the client's, as by a `baseUrl` of its own. */
  callOriginRefused:
    "A call goes to the client's own origin: make a new XipSign({ apiKey, baseUrl }) for another.",
  /** A call whose answer isn't the API's, such as a gateway's page or an empty body. */
  answerUnreadable: "The answer couldn't be read.",
  /** A call whose path parameter is missing, empty, "." or "..", which would take it off its route. */
  pathParameterMissing: (operation: string, name: string): string =>
    `${operation} needs ${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}: ${operation}({ path: { ${name} } }).`,
  /** `verifyWebhook` with a request XipSign didn't sign with your secret. */
  webhookUnverified: "XipSign couldn't verify this webhook. Don't act on it.",
} as const;
