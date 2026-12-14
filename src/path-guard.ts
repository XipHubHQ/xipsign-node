/**
 * The check each call's path passes before it is sent. A parameter of the path that is missing,
 * empty, "." or ".." puts the call on another route, since the URL drops a dot segment: an empty id
 * makes getEnvelope read the org's list as an envelope. Such a call is refused before it is sent.
 */
import { OPERATIONS } from './answer-shapes.gen.js';
import type { ResolvedRequestOptions } from './client/client/index.js';
import { MESSAGES } from './messages.js';

/** Where a parameter sits in a path's template, `{id}`. */
const PARAMETER = /\{([^}]+)\}/g;

/** The texts a path parameter can't be: each takes the call off its route. */
const OFF_ROUTE = new Set(['', '.', '..']);

/** The client's request interceptor: refuses a call whose path parameter would take it off its route. */
export function checkPath(request: Request, options: ResolvedRequestOptions): Request {
  for (const match of options.url.matchAll(PARAMETER)) {
    // The generated serializer reads {id*}, {.id} and {;id} as id.
    const name = (match[1] ?? '').replace(/^[.;]/, '').replace(/\*$/, '');
    const value = options.path?.[name];
    if (typeof value === 'number' || (typeof value === 'string' && !OFF_ROUTE.has(value))) continue;
    const operation = OPERATIONS[`${options.method} ${options.url}`]?.name ?? options.url;
    throw new TypeError(MESSAGES.pathParameterMissing(operation, name));
  }
  return request;
}
