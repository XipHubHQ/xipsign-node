import { describe, expect, it } from 'vitest';
import { XipSign } from '../src/index.js';
import { MESSAGES } from '../src/messages.js';
import { operations, standIn } from './stand-in.js';

/**
 * A call's path: a parameter of it that is missing, empty, "." or ".." would take the call to
 * another route, so the call is refused before it is sent, naming the method and what it needs.
 */

/** Each operation whose path takes a parameter, which is its id in every one the document names. */
const withId = operations.filter((operation) => operation.path.includes('{id}'));

/** A call of `operation` as a caller in JavaScript might make it, its path given as `path`. */
function call(xipsign: XipSign, operation: string, options: { path?: unknown }): Promise<unknown> {
  const methods = xipsign as unknown as Record<string, (options: object) => Promise<unknown>>;
  return methods[operation]!(options);
}

describe('a path parameter', () => {
  it('that is missing, empty, "." or ".." refuses the call before it is sent', async () => {
    expect(withId.map((operation) => operation.id).sort()).toEqual([
      'createEnvelopeFromTemplate',
      'createSigningSession',
      'deleteWebhook',
      'getEnvelope',
      'getSealedCopy',
      'getSigningRequest',
      'signSigningRequest',
      'voidEnvelope',
    ]);

    for (const operation of withId) {
      for (const path of [
        undefined,
        {},
        { id: undefined },
        { id: null },
        { id: '' },
        { id: '.' },
        { id: '..' },
        { id: [] },
        { id: ['.'] },
        { id: {} },
      ]) {
        const { fetch, requests } = standIn();
        const error = await call(new XipSign({ apiKey: 'key-a', fetch }), operation.id, {
          path,
        }).then(
          () => undefined,
          (thrown: unknown) => thrown,
        );

        expect(error).toBeInstanceOf(TypeError);
        expect((error as TypeError).message).toBe(
          MESSAGES.pathParameterMissing(operation.id, 'id'),
        );
        expect(requests).toHaveLength(0);
      }
    }
  });

  it('that names a resource lets the call go to its route', async () => {
    for (const operation of withId) {
      for (const id of ['env_1', '...', '.env', 'a.b']) {
        const { fetch, requests } = standIn();
        await call(new XipSign({ apiKey: 'key-a', fetch }), operation.id, { path: { id } });

        expect(new URL(requests[0]!.url).pathname).toBe(operation.path.replace('{id}', id));
      }
    }
  });
});
