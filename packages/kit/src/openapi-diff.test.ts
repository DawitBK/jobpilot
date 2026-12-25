import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OpenApiRegistry, type RouteDef } from './openapi.js';
import { compareOpenApi } from './openapi-diff.js';

/** Documents made the way the real one is: from Zod schemas. */
const documentOf = (...routes: Partial<RouteDef>[]) => {
  const registry = new OpenApiRegistry({ title: 't', version: '1' });
  for (const r of routes) {
    registry.add({
      method: 'post',
      path: '/things/{id}',
      operationId: 'op',
      summary: 's',
      responses: { 200: { description: 'ok' } },
      ...r,
    });
  }
  return registry.document();
};
const texts = (before: Partial<RouteDef>, after: Partial<RouteDef>) =>
  compareOpenApi(documentOf(before), documentOf(after)).map(
    (c) => `${c.level}: ${c.text.replace('POST /things/{id}: ', '')}`,
  );
const request = (before: z.ZodType, after: z.ZodType) =>
  texts({ request: { body: before } }, { request: { body: after } });
const response = (before: z.ZodType, after: z.ZodType) =>
  texts(
    { responses: { 200: { description: 'ok', schema: before } } },
    { responses: { 200: { description: 'ok', schema: after } } },
  );

describe('what a client sends', () => {
  const base = z
    .object({ name: z.string().max(100), kind: z.enum(['A', 'B']), note: z.string().optional() })
    .strict();

  it('may be given more freedom', () => {
    expect(request(base, base)).toEqual([]);
    expect(
      request(
        base,
        z
          .object({
            name: z.string().max(200).nullable(),
            kind: z.enum(['A', 'B', 'C']).optional(),
            note: z.string().optional(),
            extra: z.number().optional(),
          })
          .strict(),
      ),
    ).toEqual([]);
    expect(request(z.object({ n: z.int() }), z.object({ n: z.number() }))).toEqual([
      // z.int() limits itself to safe integers, z.number() does not: only wider
    ]);
  });

  it.each([
    ['a new required field', base.extend({ age: z.number() }), 'body.age is now required'],
    [
      'an optional field made required',
      base.extend({ note: z.string() }),
      'body.note is now required',
    ],
    ['a field taken away', base.omit({ note: true }), 'body.note is no longer accepted'],
    ['a value taken away', base.extend({ kind: z.enum(['A']) }), 'body.kind no longer accepts "B"'],
    [
      'a shorter limit',
      base.extend({ name: z.string().max(50) }),
      'body.name maxLength went from 100 to 50',
    ],
    [
      'a new limit',
      base.extend({ name: z.string().min(2).max(100) }),
      'body.name minLength went from none to 2',
    ],
    ['another type', base.extend({ name: z.number() }), 'body.name no longer accepts string'],
    [
      'a format',
      base.extend({ name: z.email().max(100) }),
      'body.name format went from none to email',
    ],
  ])('is broken by %s', (_label, after, text) => {
    expect(request(base, after)).toContain(`breaking: ${text}`);
  });

  it('is checked inside lists, unions and records', () => {
    const list = (max: number) => z.object({ tags: z.array(z.string().max(max)) });
    expect(request(list(60), list(30))).toEqual([
      'breaking: body.tags[] maxLength went from 60 to 30',
    ]);
    const maybe = z.object({ at: z.union([z.string(), z.number(), z.null()]) });
    expect(request(maybe, z.object({ at: z.union([z.string(), z.number()]) }))).toEqual([
      'breaking: body.at no longer accepts null',
    ]);
    const record = (max: number) => z.record(z.string(), z.string().max(max));
    expect(request(record(9), record(8))).toEqual(['breaking: body.* maxLength went from 9 to 8']);
  });
});

describe('what a client reads', () => {
  const base = z.object({
    id: z.uuid(),
    state: z.enum(['NEW', 'DONE']),
    total: z.number().nullable(),
  });

  it('may gain fields, and may become more certain', () => {
    expect(response(base, base.extend({ extra: z.string(), total: z.number() }))).toEqual([]);
  });

  it('gets a notice, not a failure, for a new value in a list of values', () => {
    expect(response(base, base.extend({ state: z.enum(['NEW', 'DONE', 'LOST']) }))).toEqual([
      'notice: answer.state may now also be "LOST"',
    ]);
  });

  it.each([
    ['a field taken away', base.omit({ total: true }), 'answer.total is gone'],
    ['a field that may be missing', base.partial({ id: true }), 'answer.id may now be missing'],
    [
      'a field that may be null',
      base.extend({ id: z.uuid().nullable() }),
      'answer.id may now be null',
    ],
    ['another type', base.extend({ total: z.string() }), 'answer.total may now be string'],
    [
      'free text instead of known values',
      base.extend({ state: z.string() }),
      'answer.state is no longer limited to "NEW", "DONE"',
    ],
    ['a list instead of one', z.array(base), 'answer may now be array'],
  ])('is broken by %s', (_label, after, text) => {
    expect(response(base, after)).toContain(`breaking: ${text}`);
  });
});

describe('operations', () => {
  const params = z.object({ id: z.uuid() });

  it('may be added, and may rename a path parameter', () => {
    const before = documentOf({ request: { params } });
    const after = documentOf(
      { path: '/things/{thingId}', request: { params: z.object({ thingId: z.uuid() }) } },
      { path: '/others', operationId: 'other' },
    );
    expect(compareOpenApi(before, after)).toEqual([]);
  });

  it('break when they go, change name, answer differently or need more', () => {
    const before = documentOf({ request: { params } });
    expect(compareOpenApi(before, documentOf({}))[0]!.text).toMatch(
      /path parameter id is no longer/,
    );
    expect(compareOpenApi(before, documentOf({ method: 'get' }))).toEqual([
      { level: 'breaking', text: 'POST /things/{id}: is gone' },
    ]);
    expect(texts({}, { operationId: 'renamed' })).toEqual([
      'breaking: operationId went from op to renamed',
    ]);
    expect(texts({}, { responses: { 201: { description: 'made' } } })).toEqual([
      'breaking: no longer answers 200',
    ]);
    expect(texts({}, { request: { body: z.object({}) } })).toEqual([
      'breaking: now needs a request body',
    ]);
    expect(texts({}, { request: { query: z.object({ q: z.string() }) } })).toEqual([
      'breaking: query parameter q is new and required',
    ]);
    expect(texts({}, { request: { query: z.object({ q: z.string().optional() }) } })).toEqual([]);
  });

  it('break when a public one starts to need a session', () => {
    const open = documentOf({});
    const closed = structuredClone(open) as { paths: Record<string, Record<string, object>> };
    Object.assign(closed.paths['/things/{id}']!['post']!, { security: [{ bearerAuth: [] }] });
    expect(compareOpenApi(open, closed).map((c) => c.text)).toEqual([
      'POST /things/{id}: now needs a bearer token',
    ]);
    expect(compareOpenApi(closed, open)).toEqual([]);
  });
});
