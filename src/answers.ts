/**
 * The check each answer passes before the client reads it. An answer is the API's only where its
 * whole body is one JSON value of the shape the API's document gives it
 * (src/answer-shapes.gen.ts): the operation's answer where the call went through, and the API's
 * refusal where it didn't; or, for an operation that answers with no body, its status is 204. Any
 * other answer, such as a gateway's page, an empty body where one is due, two objects or a
 * refusal's look-alike, is an UnreadableAnswerError, which keeps the answer's status and
 * headers and none of its body. An answer whose body doesn't arrive whole, cut off or aborted by
 * the caller's signal, rejects with the runtime's own error.
 */
import { OPERATIONS, REFUSAL } from './answer-shapes.gen.js';
import type { ResolvedRequestOptions } from './client/client/index.js';
import { MESSAGES } from './messages.js';
import { fits } from './shape.js';

/** What a call throws where the answer isn't the API's: its status and its headers. */
export class UnreadableAnswerError extends Error {
  /** The answer's HTTP status. */
  readonly status: number;
  /** The answer's headers, `Retry-After` among them where it came with one. */
  readonly headers: Headers;

  constructor(response: Response) {
    super(MESSAGES.answerUnreadable);
    this.name = 'UnreadableAnswerError';
    this.status = response.status;
    this.headers = new Headers(response.headers);
  }
}

/** The client's response interceptor: hands the answer on where it is the API's, and throws where it isn't. */
export async function checkAnswer(
  response: Response,
  _request: Request,
  options: ResolvedRequestOptions,
): Promise<Response> {
  const shape = response.ok ? OPERATIONS[`${options.method} ${options.url}`]?.answer : REFUSAL;
  if (shape === null) {
    // The operation answers with no body: the status is its whole answer.
    if (response.status !== 204) throw new UnreadableAnswerError(response);
    return response;
  }
  // Outside the try: a body that doesn't arrive whole rejects here as the runtime gives it.
  const text = await response.clone().text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new UnreadableAnswerError(response);
  }
  if (shape === undefined || !fits(shape, body)) throw new UnreadableAnswerError(response);
  return response;
}

/**
 * The client's error interceptor: keeps the API's refusal as the call's `error`, and throws
 * anything else, so that `error` is only ever the API's refusal. A failure to reach the API, or to
 * read the whole of its answer, throws as the runtime gives it.
 */
export function keepRefusals(error: unknown): unknown {
  if (fits(REFUSAL, error)) return error;
  throw error;
}
