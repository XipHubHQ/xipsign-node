# @xiphub/xipsign-sdk

XipSign's API for TypeScript and JavaScript, generated from its OpenAPI document, and a check that
each webhook came from XipSign.

## Install

```sh
npm install @xiphub/xipsign-sdk
```

## Send a document

Make a key in the [developer console](https://developer.xipsign.com/console/keys), then:

```ts
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { XipSign } from '@xiphub/xipsign-sdk';

const xipsign = new XipSign({ apiKey: process.env.XIPSIGN_KEY! });
const pdf = await readFile('Closing agreement.pdf');

const { data, error } = await xipsign.createEnvelope({
  headers: { 'Idempotency-Key': randomUUID() },
  body: {
    title: 'Closing agreement, 12 Alder Court',
    documents: [
      {
        name: 'Closing agreement.pdf',
        content_type: 'application/pdf',
        content_base64: pdf.toString('base64'),
      },
    ],
    recipients: [{ name: 'Jordan Reyes', email: 'jordan.reyes@example.com', role: 'signer' }],
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  },
});
```

Each method is an operation of the API, named by its operation id, and answers `{ data, error }`,
`error` being the API's refusal. It throws an `UnreadableAnswerError`, with the answer's `status`
and `headers`, where the answer isn't the API's, and the runtime's own error where none came.

## Verify a webhook

```ts
import { verifyWebhook } from '@xiphub/xipsign-sdk';

const event = await verifyWebhook({
  body: await request.text(),
  headers: request.headers,
  secret: process.env.XIPSIGN_WEBHOOK_SECRET!,
});
```

It answers the event, or throws a `WebhookVerificationError` whose `reason` says why.
