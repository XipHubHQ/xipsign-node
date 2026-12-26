/**
 * XipSign's tools for Vercel's AI SDK, `@xiphub/xipsign-sdk/ai`. Each calls XipSign's API through the
 * client you give, as that client's own method does, and answers what the API answered, its refusal
 * among them. Canceling and sending ask for approval before they run.
 */
import { jsonSchema, tool } from 'ai';
import type { Tool } from 'ai';
import type { CreateEnvelope, ListEnvelopesData } from './client/types.gen.js';
import { TOOL_EXPIRY_DAYS } from './config.js';
import type { XipSign } from './index.js';

/** The milliseconds in a day. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** What findEnvelopes takes: a list's page, and the words to search it by. */
type FindInput = Pick<
  NonNullable<ListEnvelopesData['query']>,
  'state' | 'limit' | 'starting_after'
> & { query?: string };

/** What sendEnvelope takes. */
interface SendInput {
  title: string;
  document: string;
  recipients: CreateEnvelope['recipients'];
  routing?: CreateEnvelope['routing'];
  expires_at?: string;
}

/** What the tools that take an envelope take. */
interface EnvelopeIdInput {
  id: string;
}

/** The bytes of a document, by the name the model gave it. */
export type ReadDocument = (document: string) => Promise<Uint8Array>;

/** What `sendEnvelopeTool` may be given beside the client and the way to read a document. */
export interface SendEnvelopeToolOptions {
  /** How many days an envelope runs where the model names no expiry: 14 unless you name another. */
  expiryDays?: number;
}

const envelopeId = jsonSchema<EnvelopeIdInput>({
  type: 'object',
  properties: { id: { type: 'string', description: "The envelope's id." } },
  required: ['id'],
  additionalProperties: false,
});

/**
 * The tools that find envelopes, read one, give its signed copy and cancel it. Add
 * `sendEnvelopeTool` beside them for the model to send.
 *
 * ```ts
 * const xipsign = new XipSign({ apiKey: process.env.XIPSIGN_KEY! });
 * const tools = xipsignTools(xipsign);
 * ```
 */
export function xipsignTools(xipsign: XipSign): {
  findEnvelopes: Tool<FindInput>;
  getEnvelope: Tool<EnvelopeIdInput>;
  getSignedDocument: Tool<EnvelopeIdInput>;
  voidEnvelope: Tool<EnvelopeIdInput>;
} {
  return {
    findEnvelopes: tool({
      description:
        "Lists your XipSign organization's envelopes, newest first, a page at a time, each with its id, title, status and recipients. Use it to find an envelope by words in its title or in a recipient's name or email address, or to list the envelopes in one state.",
      inputSchema: jsonSchema<FindInput>({
        type: 'object',
        properties: {
          query: {
            type: 'string',
            maxLength: 200,
            description:
              "Words in the envelope's title, or in a recipient's name or email address.",
          },
          state: {
            type: 'string',
            enum: ['waiting', 'completed', 'declined', 'expired', 'canceled'],
            description: 'Only envelopes in this state.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 100,
            description: 'How many envelopes to list.',
          },
          starting_after: {
            type: 'string',
            description: 'The next_cursor of the page before, to list the page after it.',
          },
        },
        additionalProperties: false,
      }),
      execute: async ({ query, ...page }) => {
        const { data, error } =
          query === undefined
            ? await xipsign.listEnvelopes({ query: page })
            : await xipsign.searchEnvelopes({ body: { q: query, ...page } });
        return data ?? error;
      },
    }),
    getEnvelope: tool({
      description:
        'Reads one envelope of your XipSign organization, by its id: its status, its document and where each recipient stands.',
      inputSchema: envelopeId,
      execute: async ({ id }) => {
        const { data, error } = await xipsign.getEnvelope({ path: { id } });
        return data ?? error;
      },
    }),
    getSignedDocument: tool({
      description:
        "Gives a link to download a completed envelope's signed document, sealed, with its certificate of completion as its last pages, and the link's expiry and the file's size and SHA-256.",
      inputSchema: envelopeId,
      execute: async ({ id }) => {
        const { data, error } = await xipsign.getSealedCopy({ path: { id } });
        return data ?? error;
      },
    }),
    voidEnvelope: tool({
      description:
        'Cancels an envelope that is out for signature, which voids it: no recipient can open or sign it after, and no reminder goes out. It cannot be undone.',
      inputSchema: envelopeId,
      needsApproval: true,
      execute: async ({ id }) => {
        const { data, error } = await xipsign.voidEnvelope({
          path: { id },
          headers: { 'Idempotency-Key': crypto.randomUUID() },
        });
        return data ?? error;
      },
    }),
  };
}

/**
 * The tool that sends a document for signature. The model names a document and `readDocument` gives
 * its bytes, so a model reads no file you haven't handed it.
 *
 * ```ts
 * const tools = {
 *   ...xipsignTools(xipsign),
 *   sendEnvelope: sendEnvelopeTool(xipsign, (name) => readFile(join('contracts', basename(name)))),
 * };
 * ```
 */
export function sendEnvelopeTool(
  xipsign: XipSign,
  readDocument: ReadDocument,
  { expiryDays = TOOL_EXPIRY_DAYS }: SendEnvelopeToolOptions = {},
): Tool<SendInput> {
  return tool({
    description: `Sends a PDF for signature: XipSign emails the people named, each a signer, an approver or a person who gets a copy, in the order given, or all at once. Without expires_at, the envelope runs ${expiryDays} days.`,
    inputSchema: jsonSchema<SendInput>({
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 200, description: "The envelope's title." },
        document: { type: 'string', description: 'The PDF to send, by its name.' },
        recipients: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          description:
            "The people, in order: each one's name, email address and role, signer, approver or copy. At least one signs.",
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', maxLength: 200 },
              email: { type: 'string', format: 'email' },
              role: { type: 'string', enum: ['signer', 'approver', 'copy'] },
            },
            required: ['name', 'email'],
            additionalProperties: false,
          },
        },
        routing: {
          type: 'string',
          enum: ['in_order', 'at_once'],
          description: 'Whether each takes their turn in order, the default, or all at once.',
        },
        expires_at: {
          type: 'string',
          format: 'date-time',
          description: 'When the envelope expires, at most 365 days away.',
        },
      },
      required: ['title', 'document', 'recipients'],
      additionalProperties: false,
    }),
    needsApproval: true,
    execute: async ({ title, document, recipients, routing, expires_at: expiresAt }) => {
      const { data, error } = await xipsign.createEnvelope({
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: {
          title,
          documents: [
            {
              name: document,
              content_type: 'application/pdf',
              content_base64: base64Of(await readDocument(document)),
            },
          ],
          recipients,
          ...(routing === undefined ? {} : { routing }),
          expires_at: expiresAt ?? new Date(Date.now() + expiryDays * DAY_MS).toISOString(),
        },
      });
      return data ?? error;
    },
  });
}

/** `bytes` as base64, on any runtime that has `btoa`. */
function base64Of(bytes: Uint8Array): string {
  let binary = '';
  // In pieces, since a call takes only so many arguments.
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}
