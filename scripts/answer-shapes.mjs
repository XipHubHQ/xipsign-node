/**
 * Writes src/answer-shapes.gen.ts from openapi.json: for each operation, by its method and its path
 * as the SDK sends them, the SDK's method that calls it and the shape of the answer it gives where
 * the call goes through, or null where it gives a 204 with no body, as removing a webhook does; and
 * the shape of the API's refusal. A call hands an answer on only where its body is one of these, or
 * its status is that 204 (src/answers.ts). A shape keeps what says which JSON a value is: its
 * types, its members, the members it needs, its items and its branches. It drops what says what a
 * value means, such as a format, a pattern, a bound or an enum, since the API may add a value an
 * older SDK doesn't name. Where a member's const tells branches apart, the shape keeps that member
 * and its values as their tag: a value of a kind they name is held to that kind's branch, and one
 * of a kind the API adds later is taken. A keyword it neither keeps nor drops stops the script, so
 * that a document that comes to say more than the check reads is looked at. `pnpm generate` runs it
 * after scripts/api-version.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const document = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));

/** The methods a path's item names its operations by. */
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** Where a reference to one of the document's schemas points. */
const SCHEMAS = '#/components/schemas/';

/** The API's refusal, which every answer but the one that goes through is. */
const ERROR = `${SCHEMAS}Error`;

/** What a shape keeps: what says which JSON a value is. */
const KEPT = new Set([
  'type',
  'properties',
  'required',
  'items',
  'anyOf',
  'oneOf',
  'additionalProperties',
]);

/** What a shape drops: what says what a value means, or describes it. */
const DROPPED = new Set([
  '$comment',
  'const',
  'contentEncoding',
  'contentMediaType',
  'default',
  'deprecated',
  'description',
  'enum',
  'example',
  'examples',
  'exclusiveMaximum',
  'exclusiveMinimum',
  'format',
  'maxItems',
  'maxLength',
  'maximum',
  'minItems',
  'minLength',
  'minimum',
  'multipleOf',
  'pattern',
  'propertyNames',
  'readOnly',
  'title',
  'uniqueItems',
  'writeOnly',
]);

/**
 * What tells `branches` apart: a member each of them needs, with a const string of its own in each,
 * and those strings. Undefined where no member does.
 */
function tagOf(branches) {
  for (const name of branches[0]?.required ?? []) {
    const values = branches.map((branch) =>
      branch.required?.includes(name) ? branch.properties?.[name]?.const : undefined,
    );
    const apart = new Set(values).size === values.length;
    if (apart && values.every((value) => typeof value === 'string')) return { name, values };
  }
  return undefined;
}

/** The shape of `schema`, found at `at`, with each reference it makes put in its place. */
function shapeOf(schema, at, references = []) {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    throw new Error(`${at} is no schema`);
  }
  if ('$ref' in schema) {
    const reference = schema.$ref;
    const beside = Object.keys(schema).filter(
      (keyword) => keyword !== '$ref' && !DROPPED.has(keyword),
    );
    if (beside.length > 0)
      throw new Error(`${at} refers to ${reference} beside ${beside.join(', ')}`);
    if (references.includes(reference))
      throw new Error(`${at} refers to ${reference} within itself`);
    const target = reference.startsWith(SCHEMAS)
      ? document.components?.schemas?.[reference.slice(SCHEMAS.length)]
      : undefined;
    if (target === undefined) throw new Error(`${at} refers to ${reference}, which isn't a schema`);
    return shapeOf(target, reference, [...references, reference]);
  }
  if (('enum' in schema || 'const' in schema) && !('type' in schema)) {
    throw new Error(`${at} gives an enum or a const with no type`);
  }
  const shape = {};
  for (const [keyword, value] of Object.entries(schema)) {
    if (DROPPED.has(keyword) || keyword.startsWith('x-')) continue;
    if (!KEPT.has(keyword)) throw new Error(`${at} gives ${keyword}, which the check doesn't read`);
    if (keyword === 'properties') {
      shape.properties = Object.fromEntries(
        Object.entries(value).map(([name, member]) => [
          name,
          shapeOf(member, `${at}.properties.${name}`, references),
        ]),
      );
    } else if (keyword === 'items') {
      shape.items = shapeOf(value, `${at}.items`, references);
    } else if (keyword === 'anyOf' || keyword === 'oneOf') {
      shape[keyword] = value.map((branch, index) =>
        shapeOf(branch, `${at}.${keyword}[${index}]`, references),
      );
      const tag = tagOf(value);
      if (tag !== undefined) shape.tag = tag;
    } else if (keyword === 'additionalProperties') {
      // true or false lets a member the document doesn't name through, since the API may add one.
      if (typeof value === 'object') {
        shape.additionalProperties = shapeOf(value, `${at}.additionalProperties`, references);
      }
    } else {
      shape[keyword] = value;
    }
  }
  return shape;
}

/** The schema of `response`'s JSON body, or undefined where it gives none. */
function jsonSchema(response) {
  return response?.content?.['application/json']?.schema;
}

const operations = {};
for (const [path, item] of Object.entries(document.paths ?? {})) {
  for (const method of METHODS) {
    const operation = item[method];
    if (operation === undefined) continue;
    const at = `${method.toUpperCase()} ${path}`;
    if (typeof operation.operationId !== 'string') throw new Error(`${at} gives no operationId`);
    const statuses = Object.keys(operation.responses ?? {});
    const through = statuses.filter((status) => /^2\d\d$/.test(status));
    const answered = operation.responses[through[0]];
    // A removal answers 204 and no body, so there is no shape to hold it to, only its status.
    const bodiless = through[0] === '204' && Object.keys(answered.content ?? {}).length === 0;
    if (through.length !== 1 || (!bodiless && jsonSchema(answered) === undefined)) {
      throw new Error(
        `${at} answers ${through.join(', ') || 'no 2xx'}, where the check reads one 2xx in JSON, or a 204`,
      );
    }
    for (const status of statuses.filter((status) => status !== through[0])) {
      if (jsonSchema(operation.responses[status])?.$ref !== ERROR) {
        throw new Error(`${at} answers ${status} with something other than ${ERROR}`);
      }
    }
    operations[at] = {
      name: operation.operationId,
      answer: bodiless ? null : shapeOf(jsonSchema(answered), `${at} ${through[0]}`),
    };
  }
}

const json = (value) => JSON.stringify(value, null, 2);

writeFileSync(
  new URL('../src/answer-shapes.gen.ts', import.meta.url),
  [
    "// Generated by scripts/answer-shapes.mjs from openapi.json. Don't edit it.",
    '',
    "import type { Operation, Shape } from './shape.js';",
    '',
    '/** Each operation of the API, by its method and its path as the SDK sends them. */',
    `export const OPERATIONS: Readonly<Record<string, Operation>> = ${json(operations)};`,
    '',
    "/** The API's refusal: the document's Error. */",
    `export const REFUSAL: Shape = ${json(shapeOf({ $ref: ERROR }, 'the refusal'))};`,
    '',
  ].join('\n'),
);
