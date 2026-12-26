/**
 * What the specs send to in place of the API: a fetch that keeps each request it is sent and
 * answers it with the answer a spec gives, or with the example the API's document gives of the
 * answer to its operation where the call goes through.
 */
import { readFileSync } from 'node:fs';

/** The API's document, in what the specs read of it. */
export interface ApiDocument {
  info: { version: string };
  servers: Array<{ url: string }>;
  paths: Record<string, Record<string, DocumentOperation>>;
  webhooks: Record<
    string,
    { post: { requestBody: { content: Record<string, { example?: unknown }> } } }
  >;
}

interface DocumentOperation {
  operationId: string;
  responses: Record<string, { content?: Record<string, { example?: unknown }> }>;
}

export const apiDocument = JSON.parse(
  readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'),
) as ApiDocument;

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/**
 * Every operation the document names: its id, its method and its path, and the status and the
 * example of its answer where the call goes through.
 */
export const operations = Object.entries(apiDocument.paths).flatMap(([path, item]) =>
  METHODS.flatMap((method) => {
    const operation = item[method];
    if (operation === undefined) return [];
    const success = Object.entries(operation.responses).find(([code]) => code.startsWith('2'));
    return [
      {
        id: operation.operationId,
        method: method.toUpperCase(),
        path,
        status: Number(success?.[0]),
        example: success?.[1].content?.['application/json']?.example,
      },
    ];
  }),
);

/** What a stand-in answers: a status, a body, sent as it is where it is text and as JSON else, and headers. */
export interface Answer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

/** The example the document gives of the answer to the operation `request` calls. */
function example(request: Request): Answer {
  const path = new URL(request.url).pathname;
  const operation = operations.find(
    (candidate) =>
      candidate.method === request.method &&
      new RegExp(`^${candidate.path.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(path),
  );
  if (operation === undefined)
    throw new Error(`No operation of the document is ${request.method} ${path}`);
  return { status: operation.status, body: operation.example };
}

/** A fetch that keeps each request and answers it with `answer`, or with the document's example. */
export function standIn(answer?: Answer) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    const { status, body, headers } = answer ?? example(request);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
  };
  return { fetch, requests };
}
