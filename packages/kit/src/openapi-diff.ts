/**
 * Finds the changes between two OpenAPI documents that would break a client written against the older one. It understands the JSON
 * Schema that Zod generates for this repository's contracts (openapi.ts), not everything the standard allows.
 *
 * One question answers both directions. A REQUEST that was valid must still be accepted: everything the old schema allows must fit
 * the new one. A RESPONSE must still be what the client knows: everything the new schema allows must fit the old one.
 */

export interface Change {
  /** `breaking` fails the check; a `notice` is worth reading and does not. */
  level: 'breaking' | 'notice';
  /** One line, stable between runs, so it can be quoted where a deliberate change is written down. */
  text: string;
}

type Direction = 'request' | 'response';

interface Schema {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  pattern?: string;
  format?: string;
  [limit: string]: unknown;
}
interface Parameter {
  name: string;
  in: string;
  required?: boolean;
  schema?: Schema;
}
interface Body {
  required?: boolean;
  content?: Record<string, { schema?: Schema }>;
}
interface Operation {
  operationId?: string;
  parameters?: Parameter[];
  requestBody?: Body;
  responses?: Record<string, Body>;
  security?: unknown[];
}
export interface OpenApiLike {
  paths?: Record<string, Record<string, unknown>>;
}

/** Limits that get stricter as the number goes up, and those that get stricter as it goes down. */
const LOWER_LIMITS = ['minLength', 'minItems', 'minimum', 'exclusiveMinimum', 'minProperties'];
const UPPER_LIMITS = ['maxLength', 'maxItems', 'maximum', 'exclusiveMaximum', 'maxProperties'];

/** The separate shapes a schema allows, each with at most one type: `["string","null"]` and `anyOf` both become two. */
function alternatives(schema: Schema): Schema[] {
  const { anyOf, oneOf, allOf, ...rest } = schema;
  if (allOf) {
    const merged = allOf.reduce<Schema>(
      (all, part) => ({
        ...all,
        ...part,
        properties: { ...all.properties, ...part.properties },
        required: [...(all.required ?? []), ...(part.required ?? [])],
      }),
      rest,
    );
    return alternatives(merged);
  }
  const union = anyOf ?? oneOf;
  if (union) return union.flatMap((part) => alternatives({ ...rest, ...part }));
  if (Array.isArray(rest.type)) return rest.type.map((type) => ({ ...rest, type }));
  if ('const' in rest) return [{ ...rest, enum: [rest.const] }];
  return [rest];
}

const typeOf = (s: Schema): string =>
  (s.type as string | undefined) ??
  (s.enum?.length && s.enum.every((v) => typeof v === typeof s.enum![0])
    ? typeof s.enum[0]
    : 'anything');
const sameType = (inner: Schema, outer: Schema) =>
  typeOf(outer) === 'anything' ||
  typeOf(inner) === typeOf(outer) ||
  (typeOf(inner) === 'integer' && typeOf(outer) === 'number');

/** What stops everything `inner` allows from fitting `outer`. Request: inner is the old schema. Response: inner is the new one. */
function misfits(inner: Schema, outer: Schema, at: string, dir: Direction): Change[] {
  const outers = alternatives(outer);
  return alternatives(inner).flatMap((one) => {
    const candidates = outers.filter((o) => sameType(one, o));
    if (candidates.length === 0) {
      const type = typeOf(one);
      return [
        breaking(
          dir === 'request' ? `${at} no longer accepts ${type}` : `${at} may now be ${type}`,
        ),
      ];
    }
    const tries = candidates.map((o) => compareOne(one, o, at, dir));
    const weight = (t: Change[]) =>
      t.filter((c) => c.level === 'breaking').length * 1000 + t.length;
    return tries.reduce((best, t) => (weight(t) < weight(best) ? t : best));
  });
}

const breaking = (text: string): Change => ({ level: 'breaking', text });

function compareOne(inner: Schema, outer: Schema, at: string, dir: Direction): Change[] {
  const found: Change[] = [];
  const [older, newer] = dir === 'request' ? [inner, outer] : [outer, inner];

  if (outer.enum) {
    if (!inner.enum) {
      found.push(
        breaking(
          dir === 'request'
            ? `${at} now accepts only ${list(outer.enum)}`
            : `${at} is no longer limited to ${list(outer.enum)}`,
        ),
      );
    } else {
      const extra = inner.enum.filter((v) => !outer.enum!.includes(v));
      if (extra.length > 0) {
        found.push(
          dir === 'request'
            ? breaking(`${at} no longer accepts ${list(extra)}`)
            : { level: 'notice', text: `${at} may now also be ${list(extra)}` },
        );
      }
    }
  }
  for (const [names, stricter] of [
    [LOWER_LIMITS, (a: number, b: number) => a > b],
    [UPPER_LIMITS, (a: number, b: number) => a < b],
  ] as const) {
    for (const name of names) {
      const limit = outer[name];
      if (typeof limit !== 'number') continue;
      const had = inner[name];
      if (typeof had !== 'number' || stricter(limit, had)) {
        found.push(
          breaking(`${at} ${name} went from ${older[name] ?? 'none'} to ${newer[name] ?? 'none'}`),
        );
      }
    }
  }
  // A regular expression cannot be compared for strictness, so any other one counts as stricter.
  for (const name of ['format', 'pattern'] as const) {
    if (outer[name] !== undefined && outer[name] !== inner[name]) {
      if (name === 'pattern' && outer.format !== undefined && outer.format === inner.format)
        continue;
      found.push(
        breaking(`${at} ${name} went from ${older[name] ?? 'none'} to ${newer[name] ?? 'none'}`),
      );
    }
  }
  if (outer.items) found.push(...misfits(inner.items ?? {}, outer.items, `${at}[]`, dir));
  if (typeOf(outer) === 'object') found.push(...compareObjects(inner, outer, at, dir));
  return found;
}

function compareObjects(inner: Schema, outer: Schema, at: string, dir: Direction): Change[] {
  const found: Change[] = [];
  const has = inner.properties ?? {};
  const wants = outer.properties ?? {};
  for (const [name, schema] of Object.entries(has)) {
    const path = `${at}.${name}`;
    if (wants[name]) found.push(...misfits(schema, wants[name], path, dir));
    else if (dir === 'request' && !takesAny(outer)) {
      found.push(breaking(`${path} is no longer accepted`));
    }
  }
  for (const name of Object.keys(wants)) {
    if (dir === 'response' && !has[name]) found.push(breaking(`${at}.${name} is gone`));
  }
  for (const name of outer.required ?? []) {
    if (inner.required?.includes(name)) continue;
    if (dir === 'request') found.push(breaking(`${at}.${name} is now required`));
    else if (has[name]) found.push(breaking(`${at}.${name} may now be missing`));
  }
  if (
    typeof outer.additionalProperties === 'object' &&
    typeof inner.additionalProperties === 'object'
  ) {
    found.push(...misfits(inner.additionalProperties, outer.additionalProperties, `${at}.*`, dir));
  }
  return found;
}
const takesAny = (s: Schema) =>
  s.additionalProperties === true || typeof s.additionalProperties === 'object';
const list = (values: unknown[]) => values.map((v) => JSON.stringify(v)).join(', ');

const schemasOf = (body: Body | undefined) =>
  Object.fromEntries(
    Object.entries(body?.content ?? {}).map(([type, c]) => [type, c.schema ?? {}]),
  );

/** Path parameters are matched by position, because a client never sends their names. */
const keyOf = (path: string) => path.replace(/\{[^}]+\}/g, '{}');
const paramKey = (p: Parameter, path: string) =>
  p.in === 'path'
    ? `path ${path.split('{').findIndex((s) => s.startsWith(`${p.name}}`))}`
    : `${p.in} ${p.name}`;

function compareOperations(
  before: Operation,
  after: Operation,
  was: string,
  now: string,
): Change[] {
  const found: Change[] = [];
  if (before.operationId !== after.operationId) {
    found.push(breaking(`operationId went from ${before.operationId} to ${after.operationId}`));
  }
  if (!before.security?.length && after.security?.length)
    found.push(breaking('now needs a bearer token'));

  const olds = new Map((before.parameters ?? []).map((p) => [paramKey(p, was), p]));
  const news = new Map((after.parameters ?? []).map((p) => [paramKey(p, now), p]));
  for (const [key, p] of olds) {
    const next = news.get(key);
    const at = `${p.in} parameter ${p.name}`;
    if (!next) found.push(breaking(`${at} is no longer accepted`));
    else {
      if (next.required && !p.required) found.push(breaking(`${at} is now required`));
      found.push(...misfits(p.schema ?? {}, next.schema ?? {}, at, 'request'));
    }
  }
  for (const [key, p] of news) {
    if (!olds.has(key) && p.required)
      found.push(breaking(`${p.in} parameter ${p.name} is new and required`));
  }

  const sent = schemasOf(before.requestBody);
  const read = schemasOf(after.requestBody);
  if (!before.requestBody && after.requestBody?.required)
    found.push(breaking('now needs a request body'));
  for (const [type, schema] of Object.entries(sent)) {
    if (!after.requestBody) found.push({ level: 'notice', text: 'no longer reads a request body' });
    else if (!read[type]) found.push(breaking(`no longer reads ${type}`));
    else found.push(...misfits(schema, read[type], 'body', 'request'));
  }

  for (const [status, response] of Object.entries(before.responses ?? {})) {
    const next = after.responses?.[status];
    if (!next) {
      found.push(breaking(`no longer answers ${status}`));
      continue;
    }
    const answers = schemasOf(next);
    for (const [type, schema] of Object.entries(schemasOf(response))) {
      const at = status === 'default' ? 'error' : 'answer';
      if (!answers[type]) found.push(breaking(`${status} no longer answers ${type}`));
      else found.push(...misfits(answers[type], schema, at, 'response'));
    }
  }
  return found;
}

/** Every change from `before` to `after` that a client could trip over, each naming its operation. */
export function compareOpenApi(before: OpenApiLike, after: OpenApiLike): Change[] {
  const now = new Map(
    Object.entries(after.paths ?? {}).map(([path, item]) => [keyOf(path), { path, item }]),
  );
  return Object.entries(before.paths ?? {}).flatMap(([path, item]) =>
    Object.entries(item).flatMap(([method, operation]) => {
      const name = `${method.toUpperCase()} ${path}`;
      const next = now.get(keyOf(path));
      const changes = next?.item[method]
        ? compareOperations(operation as Operation, next.item[method] as Operation, path, next.path)
        : [breaking('is gone')];
      const seen = new Set<string>();
      return changes
        .map((c) => ({ ...c, text: `${name}: ${c.text}` }))
        .filter((c) => (seen.has(c.text) ? false : (seen.add(c.text), true)));
    }),
  );
}
