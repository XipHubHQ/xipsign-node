import { asSchema } from 'ai';
import { describe, expect, it } from 'vitest';
import { sendEnvelopeTool, xipsignTools } from '../src/ai.js';
import { XipSign } from '../src/index.js';
import { standIn } from './stand-in.js';

/**
 * The AI SDK's tools: each calls the operation it names through the client it is given, answers the
 * API's answer or its refusal, and those that cancel or send ask for approval first. The model reads
 * no file: the tool that sends takes its bytes from the function it was made with.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const PDF = new TextEncoder().encode('%PDF-1.7\n');

const RECIPIENTS = [{ name: 'Jordan Reyes', email: 'jordan.reyes@example.com' }];

function client(answer?: Parameters<typeof standIn>[0]) {
  const { fetch, requests } = standIn(answer);
  return { xipsign: new XipSign({ apiKey: 'stand-in-key', fetch }), requests };
}

/** Runs a tool as the AI SDK does once a call of it is allowed. */
function run(tool: { execute?: unknown }, input: unknown): Promise<unknown> {
  const execute = tool.execute as (input: unknown, options: unknown) => Promise<unknown>;
  return execute(input, { toolCallId: 'call_1', messages: [] });
}

describe('the tools that find, read and cancel', () => {
  it('list by state, and search where there are words to search by', async () => {
    const { xipsign, requests } = client();
    const { findEnvelopes } = xipsignTools(xipsign);

    await run(findEnvelopes, { state: 'waiting' });
    await run(findEnvelopes, { query: 'Alder Court', state: 'waiting' });

    const [list, search] = requests;
    expect(list?.method).toBe('GET');
    expect(new URL(list!.url).search).toContain('state=waiting');
    expect(new URL(search!.url).pathname).toBe('/envelopes/search');
    expect(await search!.json()).toEqual({ q: 'Alder Court', state: 'waiting' });
  });

  it('call the operation each names, and cancel with a key of its own for the request', async () => {
    const { xipsign, requests } = client();
    const tools = xipsignTools(xipsign);

    await run(tools.getEnvelope, { id: 'env_1' });
    await run(tools.getSignedDocument, { id: 'env_1' });
    await run(tools.voidEnvelope, { id: 'env_1' });

    expect(requests.map((request) => [request.method, new URL(request.url).pathname])).toEqual([
      ['GET', '/envelopes/env_1'],
      ['GET', '/envelopes/env_1/sealed-copy'],
      ['POST', '/envelopes/env_1/void'],
    ]);
    expect(requests[2]?.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('answer the refusal the API gives', async () => {
    const refusal = { error: { code: 'not_found', message: 'stand-in', request_id: 'req_1' } };
    const { xipsign } = client({ status: 404, body: refusal });

    await expect(run(xipsignTools(xipsign).getEnvelope, { id: 'env_1' })).resolves.toEqual(refusal);
  });

  it('ask for approval to cancel, and hold no tool that sends', () => {
    const tools = xipsignTools(client().xipsign);

    expect(tools.voidEnvelope.needsApproval).toBe(true);
    expect(Object.keys(tools)).toEqual([
      'findEnvelopes',
      'getEnvelope',
      'getSignedDocument',
      'voidEnvelope',
    ]);
  });
});

describe('the tool that sends', () => {
  it('asks for approval, and sends the bytes its function gives for the name', async () => {
    const { xipsign, requests } = client();
    const names: string[] = [];
    const send = sendEnvelopeTool(xipsign, async (name) => {
      names.push(name);
      return PDF;
    });

    await run(send, { title: 'Closing agreement', document: 'a.pdf', recipients: RECIPIENTS });

    expect(send.needsApproval).toBe(true);
    expect(names).toEqual(['a.pdf']);
    const body = (await requests[0]!.json()) as {
      documents: Array<{ name: string; content_base64: string }>;
      expires_at: string;
    };
    expect(body.documents[0]?.name).toBe('a.pdf');
    expect(atob(body.documents[0]!.content_base64)).toBe('%PDF-1.7\n');
    const runs = Date.parse(body.expires_at) - Date.now();
    expect(runs).toBeGreaterThan(13.9 * DAY_MS);
    expect(runs).toBeLessThanOrEqual(14 * DAY_MS);
  });

  it('offers the model an approver beside a signer and a copy, and sends the one it names', async () => {
    const { xipsign, requests } = client();
    const send = sendEnvelopeTool(xipsign, async () => PDF);
    const recipients = [
      { name: 'Jordan Reyes', email: 'jordan.reyes@example.com', role: 'signer' },
      { name: 'Riley Chen', email: 'riley.chen@example.com', role: 'approver' },
    ];

    await run(send, { title: 'Closing agreement', document: 'a.pdf', recipients });

    expect(await asSchema(send.inputSchema).jsonSchema).toMatchObject({
      properties: {
        recipients: { items: { properties: { role: { enum: ['signer', 'approver', 'copy'] } } } },
      },
    });
    expect(((await requests[0]!.json()) as { recipients: unknown }).recipients).toEqual(recipients);
  });

  it('keeps the expiry the model names', async () => {
    const { xipsign, requests } = client();
    const send = sendEnvelopeTool(xipsign, async () => PDF, { expiryDays: 3 });

    await run(send, {
      title: 'Closing agreement',
      document: 'a.pdf',
      recipients: RECIPIENTS,
      expires_at: '2027-01-09T14:02:11.000Z',
    });

    expect(((await requests[0]!.json()) as { expires_at: string }).expires_at).toBe(
      '2027-01-09T14:02:11.000Z',
    );
  });
});
