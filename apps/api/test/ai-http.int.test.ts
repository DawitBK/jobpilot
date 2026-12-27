import type { RequestListener } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { providerFactory } from '../src/ai/provider.js';
import { createOutboundFetch, type OutboundFetch } from '../src/common/outbound.js';
import {
  closeContext,
  makeJob,
  myProfile,
  signUp,
  startContext,
  type Session,
  type TestContext,
} from './helpers.js';
import { selfSigned, startTls, type LocalServer } from './local-tls.js';

/**
 * The real providers and the real outbound door, against a TLS server that answers the way a vendor can: slowly, not at all, too
 * busy, with nonsense, with a refusal, with half an answer. The vendor is played by this machine; no real one is ever called.
 */
const PLAYED_ON = '127.0.0.2';
const HOSTS = { groq: 'api.groq.com', anthropic: 'api.anthropic.com' };
type Vendor = keyof typeof HOSTS;
const KEY = 'test-key-that-must-not-leak-0001';

let ctx: TestContext;
let vendorServer: LocalServer;
let answer: RequestListener;
let addresses: string[];
let writer: Session;
let applicationId: string;

beforeAll(async () => {
  const tls = selfSigned(Object.values(HOSTS));
  vendorServer = await startTls(tls, PLAYED_ON, 0, (req, res) => answer(req, res));
  const door = createOutboundFetch({
    resolve: async () => addresses,
    isPublic: (a) => a === PLAYED_ON,
    ca: tls.cert,
  });
  const http: OutboundFetch = (raw, init) => {
    const url = new URL(raw);
    url.port = String(vendorServer.port); // 443 needs a privileged process
    return door(url, { ...init, timeoutMs: 400 });
  };
  ctx = await startContext({ aiProviderFactory: providerFactory(http) });

  writer = await signUp(ctx, 'Http Writer');
  const profile = await myProfile(ctx, writer);
  await ctx
    .http()
    .post(`/api/v1/candidates/${profile.id}/skills`)
    .set(writer.auth)
    .send({ skillName: 'typescript', proficiency: 'ADVANCED', yearsExperience: 5 });
  const job = await makeJob(ctx, writer, {
    title: 'Platform Engineer',
    requiredSkills: ['typescript'],
  });
  const found = await ctx.http().get(`/api/v1/applications?jobId=${job.id}`).set(writer.auth);
  applicationId = found.body.items[0].id;
  const moved = await ctx
    .http()
    .post(`/api/v1/applications/${applicationId}/transition`)
    .set(writer.auth)
    .send({ to: 'SHORTLISTED' });
  expect(moved.status).toBe(200);
});
afterAll(async () => {
  await closeContext(ctx);
  await vendorServer.close();
});
beforeEach(() => {
  addresses = [PLAYED_ON];
  vendorServer.requests.length = 0;
});

const connect = async (vendor: Vendor) =>
  expect(
    (
      await ctx
        .http()
        .put('/api/v1/ai/connection')
        .set(writer.auth)
        .send({ vendor, apiKey: KEY, model: 'model-1' })
    ).status,
  ).toBe(200);
const generate = () =>
  ctx
    .http()
    .post(`/api/v1/applications/${applicationId}/documents/generate`)
    .set(writer.auth)
    .send({ kind: 'RESUME' });
const json =
  (body: unknown, status = 200, headers: Record<string, string> = {}): RequestListener =>
  (_req, res) =>
    res
      .writeHead(status, { 'content-type': 'application/json', ...headers })
      .end(JSON.stringify(body));

const DOCUMENT = JSON.stringify({ content: 'Uses TypeScript every day.', claims: [] });
/** The first part of an answer that still parses as a whole document: the most dangerous kind of half. */
const HALF = `${DOCUMENT} {"content": "and then`;

/** How each vendor says the same thing. */
const says: Record<
  Vendor,
  { text: (text: string) => unknown; refuses: unknown[]; cutOff: (text: string) => unknown[] }
> = {
  groq: {
    text: (content) => ({
      model: 'model-1',
      choices: [{ message: { content }, finish_reason: 'stop' }],
    }),
    refuses: [
      { choices: [{ message: { content: null, refusal: 'I cannot.' }, finish_reason: 'stop' }] },
      { choices: [{ message: { content: DOCUMENT }, finish_reason: 'content_filter' }] },
    ],
    cutOff: (content) => [{ choices: [{ message: { content }, finish_reason: 'length' }] }],
  },
  anthropic: {
    text: (text) => ({
      model: 'model-1',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
    }),
    refuses: [
      { content: [], stop_reason: 'refusal' },
      { content: [{ type: 'text', text: DOCUMENT }], stop_reason: 'refusal' },
    ],
    cutOff: (text) => [
      { content: [{ type: 'text', text }], stop_reason: 'max_tokens' },
      { content: [{ type: 'text', text }], stop_reason: 'model_context_window_exceeded' },
      { content: [], stop_reason: 'max_tokens' }, // it spent everything on thinking
    ],
  },
};

/** The request fails with this answer, and nothing about the application, the plan or the record changes. */
async function failsWith(status: number, code: string, detail?: RegExp) {
  const r = await generate();
  expect(r.body.code).toBe(code);
  expect(r.status).toBe(status);
  if (detail) expect(r.body.detail).toMatch(detail);
  expect(JSON.stringify(r.body)).not.toContain(KEY);
  const app = await ctx.http().get(`/api/v1/applications/${applicationId}`).set(writer.auth);
  expect(app.body.state).toBe('SHORTLISTED');
  const docs = await ctx
    .http()
    .get(`/api/v1/applications/${applicationId}/documents`)
    .set(writer.auth);
  expect(docs.body.history).toEqual([]);
  const billing = await ctx.http().get('/api/v1/billing').set(writer.auth);
  expect(
    billing.body.quotas.find((q: { resource: string }) => q.resource === 'aiGenerations').used,
  ).toBe(0);
}

describe.each(['groq', 'anthropic'] as const)('when the AI vendor (%s) misbehaves', (vendor) => {
  beforeAll(() => connect(vendor));

  it('never answers', async () => {
    answer = () => undefined;
    await failsWith(502, 'ai-unreachable', /too long/);
  });

  it('starts an answer and stops', async () => {
    answer = (_req, res) => void res.writeHead(200).write('{"model":');
    await failsWith(502, 'ai-unreachable', /too long/);
  });

  it('drops the connection half way', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-length': '500' });
      res.write('{"model":', () => res.destroy());
    };
    await failsWith(502, 'ai-unreachable', /request failed/);
  });

  it('asks us to slow down, and says for how long when it knows', async () => {
    answer = json({ error: { message: `limit for ${KEY}` } }, 429, { 'retry-after': '17' });
    await failsWith(503, 'ai-busy', /in 17 seconds/);
    answer = json({}, 429, { 'retry-after': 'Fri, 01 Jan 2100 00:00:00 GMT' });
    await failsWith(503, 'ai-busy', /shortly/);
    answer = json({ type: 'error' }, vendor === 'anthropic' ? 529 : 503);
    await failsWith(503, 'ai-busy', /shortly/);
  });

  it('rejects the key, or breaks', async () => {
    answer = json({ error: { message: `bad key ${KEY}` } }, 401);
    await failsWith(502, 'ai-key-rejected');
    answer = json({ error: {} }, 500);
    await failsWith(502, 'ai-provider-error', /500/);
  });

  it('answers with something that is not its own protocol', async () => {
    answer = (_req, res) => res.end('<html>Sign in to the wifi</html>');
    await failsWith(502, 'ai-bad-response', /expected format/);
    for (const body of [null, [], 'text', {}, { choices: [], content: 'text' }, { choices: {} }]) {
      answer = json(body);
      await failsWith(502, 'ai-bad-response');
    }
  });

  it('answers in prose, or in JSON of another shape, instead of the document that was asked for', async () => {
    for (const text of [
      'Sure! Here is a lovely resume.',
      '{"content": 5}',
      '{"content": ""}',
      '{"claims": []}',
      '{"content": "unfinished',
      '   ',
    ]) {
      answer = json(says[vendor].text(text));
      await failsWith(502, 'ai-bad-response');
    }
  });

  it('refuses, even when it sends text along', async () => {
    for (const body of says[vendor].refuses) {
      answer = json(body);
      await failsWith(502, 'ai-refused');
    }
  });

  it('is cut off, even when the part that arrived could pass for a whole document', async () => {
    for (const text of [HALF, DOCUMENT]) {
      for (const body of says[vendor].cutOff(text)) {
        answer = json(body);
        await failsWith(502, 'ai-cut-off');
      }
    }
  });

  it('is reached by a name that now points inside our network', async () => {
    addresses = ['127.0.0.1'];
    await failsWith(422, 'base-url-refused');
    expect(vendorServer.requests).toEqual([]);
  });

  it('says the same when a person tests the connection in Settings', async () => {
    const test = () => ctx.http().post('/api/v1/ai/connection/test').set(writer.auth);
    answer = json({}, 429);
    expect((await test()).body.code).toBe('ai-busy');
    answer = json(says[vendor].text('OK'));
    expect((await test()).body).toMatchObject({ ok: true, vendor, model: 'model-1' });
  });
});

describe('when it behaves', () => {
  it('writes the document, checks it, and sends the key only to the vendor', async () => {
    await connect('anthropic');
    answer = json(says.anthropic.text(DOCUMENT));
    const r = await generate();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ version: 1, provider: 'anthropic', model: 'model-1' });
    expect(r.body.content).toContain('Uses TypeScript every day.');
    expect(vendorServer.requests).toHaveLength(1);
    expect(vendorServer.requests[0]).toMatchObject({
      method: 'POST',
      url: '/v1/messages',
      headers: { 'x-api-key': KEY },
    });
    expect(JSON.stringify(r.body)).not.toContain(KEY);
  });
});
