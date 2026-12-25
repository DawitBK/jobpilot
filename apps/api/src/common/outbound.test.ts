import { createServer as createHttpServer, type RequestListener } from 'node:http';
import https from 'node:https';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { selfSigned, startTls, type LocalServer } from '../../test/local-tls.js';
import { HttpJobFeedFetcher, parseFeed } from '../jobs/feeds.js';
import {
  assertPublicHttpsUrl,
  createOutboundFetch,
  isPublicAddress,
  outboundFetch,
} from './outbound.js';

/**
 * Two real TLS servers on the same port: one plays the public site, the other something inside the network. Only the first
 * address counts as public here, so a request that reaches the second one got past the guard.
 */
const PUBLIC = '127.0.0.2';
const PRIVATE = '127.0.0.1';
const HOST = 'feed.example.test';
const OTHER = 'other.example.test';
const FEED =
  '<rss><channel><item><title>Engineer at Contoso</title><link>https://a.test/1</link></item></channel></rss>';

const tls = selfSigned([HOST, OTHER]);
let site: LocalServer;
let inside: LocalServer;
let answer: RequestListener;
/** What the name server says, one entry per question; the last one repeats. */
let dns: Record<string, string[][]>;
let asked: string[];

const resolve = async (host: string) => {
  asked.push(host);
  const answers = dns[host];
  if (!answers) throw new Error('ENOTFOUND');
  return answers.length > 1 ? answers.shift()! : answers[0]!;
};
const isPublic = (address: string) => address === PUBLIC;
const http = createOutboundFetch({ resolve, isPublic, ca: tls.cert });
const url = (path = '/', host = HOST) => `https://${host}:${site.port}${path}`;

beforeAll(async () => {
  site = await startTls(tls, PUBLIC, 0, (req, res) => answer(req, res));
  inside = await startTls(tls, PRIVATE, site.port, (_req, res) => res.end('internal secret'));
});
afterAll(async () => {
  await site.close();
  await inside.close();
});
beforeEach(() => {
  answer = (_req, res) => res.end('hello');
  dns = { [HOST]: [[PUBLIC]], [OTHER]: [[PUBLIC]] };
  asked = [];
  site.requests.length = 0;
  site.serverNames.length = 0;
});
/** No test but the last, which does it on purpose, may ever touch the inside server. */
let insideExpected = 0;
afterEach(() => expect(inside.connections()).toBe(insideExpected));

describe('which addresses are public', () => {
  it.each([
    ['loopback', ['127.0.0.1', '127.255.255.254', '::1', '0:0:0:0:0:0:0:1']],
    ['private', ['10.1.2.3', '172.16.5.5', '172.31.255.255', '192.168.0.9']],
    ['link-local and cloud metadata', ['169.254.169.254', 'fe80::1', 'fe80::1%eth0', 'febf::1']],
    ['cloud services on other addresses', ['100.100.100.200', '192.0.0.192', '168.63.129.16']],
    ['carrier-grade NAT', ['100.64.1.1', '100.127.255.255']],
    ['multicast', ['224.0.0.1', '239.255.255.250', 'ff02::1']],
    [
      'reserved, broadcast and "this network"',
      ['0.0.0.0', '0.1.2.3', '240.0.0.1', '255.255.255.255', '::'],
    ],
    [
      'documentation and benchmarking',
      ['192.0.2.1', '198.51.100.1', '203.0.113.1', '198.18.0.1', '2001:db8::1', '3fff::1'],
    ],
    ['IPv6 private ranges', ['fc00::1', 'fd00:ec2::254', 'fec0::1']],
    [
      'IPv4 written inside IPv6',
      [
        '::ffff:127.0.0.1',
        '::ffff:7f00:1',
        '::ffff:8.8.8.8',
        '::127.0.0.1',
        '64:ff9b::a00:1',
        '64:ff9b:1::a00:1',
        '2002:7f00:1::',
        '2001:0:7f00:1::',
      ],
    ],
    [
      'anything that is not a plain address',
      ['', 'localhost', '2130706433', '0x7f.1', '0177.0.0.1', '127.1'],
    ],
  ])('refuses %s', (_label, addresses) => {
    for (const a of addresses) expect(isPublicAddress(a), a).toBe(false);
  });

  it('accepts ordinary public addresses, right up to the edges of the refused ranges', () => {
    for (const a of [
      '8.8.8.8',
      '1.1.1.1',
      '9.255.255.255',
      '11.0.0.0',
      '100.63.255.255',
      '100.128.0.0',
      '126.255.255.255',
      '128.0.0.1',
      '172.15.255.255',
      '172.32.0.1',
      '192.167.255.255',
      '192.169.0.0',
      '223.255.255.255',
      '2606:4700::1111',
      '2a00:1450:4001:80b::200e',
      '2001:4860:4860::8888',
    ]) {
      expect(isPublicAddress(a), a).toBe(true);
    }
  });
});

describe('which URLs are refused before anything is sent', () => {
  it.each([
    ['a decimal address', 'https://2130706433/', 'host-not-public'],
    ['a hexadecimal address', 'https://0x7f.0.0.1/', 'host-not-public'],
    ['an octal address', 'https://0177.0.0.1/', 'host-not-public'],
    ['a short address', 'https://127.1/', 'host-not-public'],
    ['full-width digits', 'https://１２７.0.0.1/', 'host-not-public'],
    ['a trailing dot', 'https://127.0.0.1./', 'host-not-public'],
    ['IPv6 loopback', 'https://[::1]/', 'host-not-public'],
    ['IPv4 inside IPv6', 'https://[::ffff:169.254.169.254]/', 'host-not-public'],
    ['plain http', 'http://example.com/', 'url-not-https'],
    ['another protocol', 'file:///etc/passwd', 'url-not-https'],
    ['credentials', 'https://user:pass@example.com/', 'url-has-credentials'],
    ['not a URL', 'example', 'invalid-url'],
  ])('%s', async (_label, bad, code) => {
    await expect(assertPublicHttpsUrl(bad)).rejects.toMatchObject({ status: 422, code });
    await expect(outboundFetch(bad)).rejects.toMatchObject({ status: 422, code });
  });

  it('a name that does not resolve', async () => {
    await expect(http('https://nowhere.example.test/')).rejects.toMatchObject({
      code: 'host-unresolvable',
    });
  });
});

describe('DNS rebinding', () => {
  it('connects to the address it checked, when the name answers with a private one the next time', async () => {
    dns[HOST] = [[PUBLIC], [PRIVATE]];
    const res = await http(url('/feed'));
    expect(await res.text()).toBe('hello');
    expect(asked).toEqual([HOST]); // asked once: the connection does not ask again
    // The site still sees its own name, in the TLS greeting and in the Host header.
    expect(site.serverNames).toEqual([HOST]);
    expect(site.requests[0]!.headers.host).toBe(`${HOST}:${site.port}`);
  });

  it('refuses the name altogether when any of its addresses is private, in either order', async () => {
    for (const both of [
      [PUBLIC, PRIVATE],
      [PRIVATE, PUBLIC],
    ]) {
      dns[HOST] = [both];
      await expect(http(url())).rejects.toMatchObject({ code: 'host-not-public' });
    }
    expect(site.requests).toEqual([]);
  });

  it('tries the next checked address when the first one does not answer', async () => {
    const door = createOutboundFetch({
      resolve: async () => ['127.0.0.3', PUBLIC],
      isPublic: (a) => a !== PRIVATE,
      ca: tls.cert,
    });
    expect(await (await door(url())).text()).toBe('hello');
  });

  it('asks and checks again for every redirect, and connects to what it checked then', async () => {
    dns[OTHER] = [[PUBLIC], [PRIVATE]];
    answer = (req, res) =>
      req.url === '/start'
        ? res.writeHead(302, { location: url('/end', OTHER) }).end()
        : res.end('arrived');
    expect(await (await http(url('/start'))).text()).toBe('arrived');
    expect(asked).toEqual([HOST, OTHER]);
    expect(site.serverNames).toEqual([HOST, OTHER]);
  });

  it('refuses a redirect back to the same name once that name turned private', async () => {
    dns[HOST] = [[PUBLIC], [PRIVATE]];
    answer = (_req, res) => res.writeHead(302, { location: '/again' }).end();
    await expect(http(url())).rejects.toMatchObject({ code: 'host-not-public' });
  });

  it('never reuses a connection, so a second request cannot ride on the first check', async () => {
    dns[HOST] = [[PUBLIC], [PUBLIC], [PRIVATE]];
    const before = site.connections();
    await (await http(url())).text();
    await (await http(url())).text();
    expect(site.connections() - before).toBe(2);
    await expect(http(url())).rejects.toMatchObject({ code: 'host-not-public' });
  });

  it('is not led through a proxy by the process settings', async () => {
    let throughProxy = 0;
    const proxy = createTcpServer((s) => {
      throughProxy += 1;
      s.destroy();
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    const address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const agent = https.globalAgent;
    // What NODE_USE_ENV_PROXY=1 does at start-up.
    https.globalAgent = new https.Agent({ proxyEnv: { HTTPS_PROXY: address } });
    process.env['HTTPS_PROXY'] = address;
    process.env['NODE_USE_ENV_PROXY'] = '1';
    try {
      expect(await (await http(url())).text()).toBe('hello');
    } finally {
      https.globalAgent = agent;
      delete process.env['HTTPS_PROXY'];
      delete process.env['NODE_USE_ENV_PROXY'];
      proxy.close();
    }
    expect(throughProxy).toBe(0);
  });
});

describe('redirects', () => {
  it.each([
    ['a private address', 'https://127.0.0.1/', 'host-not-public'],
    ['plain http', 'http://feed.example.test/', 'url-not-https'],
    ['a name that does not resolve', 'https://gone.example.test/', 'host-unresolvable'],
  ])('refuses one to %s', async (_label, location, code) => {
    answer = (_req, res) => res.writeHead(301, { location }).end();
    await expect(http(url())).rejects.toMatchObject({ code });
  });

  it('stops after three', async () => {
    answer = (_req, res) => res.writeHead(302, { location: '/next' }).end();
    await expect(http(url())).rejects.toThrow('Too many redirects');
    expect(site.requests).toHaveLength(4);
  });

  it('repeats a POST on the same site with its key, and leaves the key behind on another one', async () => {
    answer = (req, res) =>
      req.url === '/a'
        ? res.writeHead(307, { location: '/b' }).end()
        : req.url === '/b'
          ? res.writeHead(307, { location: url('/c', OTHER) }).end()
          : res.end('done');
    await http(url('/a'), {
      method: 'POST',
      body: '{"q":1}',
      headers: { authorization: 'Bearer k', 'x-api-key': 'k', cookie: 'c=1', accept: 'text/plain' },
    });
    expect(site.requests.map((r) => [r.method, r.url, r.body])).toEqual([
      ['POST', '/a', '{"q":1}'],
      ['POST', '/b', '{"q":1}'],
      ['POST', '/c', '{"q":1}'],
    ]);
    expect(site.requests[1]!.headers).toMatchObject({
      authorization: 'Bearer k',
      'x-api-key': 'k',
    });
    const last = site.requests[2]!.headers;
    expect(last.accept).toBe('text/plain');
    expect([last.authorization, last['x-api-key'], last.cookie]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('reads the page a 303 points at instead of posting to it', async () => {
    answer = (req, res) =>
      req.method === 'POST' ? res.writeHead(303, { location: '/done' }).end() : res.end('read');
    const res = await http(url(), { method: 'POST', body: new URLSearchParams({ a: 'b c' }) });
    expect(await res.text()).toBe('read');
    expect(site.requests[0]).toMatchObject({
      body: 'a=b+c',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    });
    expect(site.requests[1]).toMatchObject({ method: 'GET', body: '' });
  });
});

describe('limits', () => {
  const read = async (init = {}) => (await http(url(), init)).text();

  it('refuses an answer that says it is too large, and one that does not say', async () => {
    answer = (_req, res) => res.writeHead(200, { 'content-length': '5000' }).end('x'.repeat(5000));
    await expect(read({ maxBytes: 4999 })).rejects.toThrow('The response is too large');
    expect(await read({ maxBytes: 5000 })).toHaveLength(5000);
    answer = (_req, res) => {
      res.write('x'.repeat(3000));
      res.end('x'.repeat(3000));
    };
    await expect(read({ maxBytes: 5000 })).rejects.toThrow('The response is too large');
  });

  it('counts what a compressed answer unpacks to', async () => {
    const packed = gzipSync(Buffer.alloc(3_000_000, 'a'));
    expect(packed.length).toBeLessThan(10_000);
    answer = (_req, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(packed);
    await expect(read({ maxBytes: 100_000 })).rejects.toThrow('The response is too large');
    expect(await read()).toHaveLength(3_000_000);
  });

  it('gives up on a site that never answers, and on one that stops half way', async () => {
    answer = () => undefined;
    await expect(read({ timeoutMs: 150 })).rejects.toMatchObject({ name: 'TimeoutError' });
    answer = (_req, res) => void res.write('half');
    await expect(read({ timeoutMs: 150 })).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('gives up on a name server that never answers', async () => {
    const stuck = createOutboundFetch({ resolve: () => new Promise(() => undefined) });
    await expect(stuck(url(), { timeoutMs: 100 })).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('reports a connection that drops half way instead of returning half an answer', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('half', () => res.destroy());
    };
    await expect(read()).rejects.toMatchObject({ code: 'ECONNRESET' });
  });
});

describe('the certificate still has to be for the name in the URL', () => {
  it('refuses a site that answers with somebody else’s', async () => {
    dns['third.example.test'] = [[PUBLIC]];
    await expect(http(url('/', 'third.example.test'))).rejects.toMatchObject({
      code: 'ERR_TLS_CERT_ALTNAME_INVALID',
    });
    expect(site.requests).toEqual([]);
  });
});

describe('the job feed fetcher', () => {
  const fetcher = new HttpJobFeedFetcher(http);

  it('reads a normal public feed, compressed or not', async () => {
    answer = (_req, res) => res.end(FEED);
    const plain = await fetcher.fetchText(url('/rss'));
    expect(parseFeed(plain, 'x')[0]).toMatchObject({ title: 'Engineer', company: 'Contoso' });
    answer = (_req, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(FEED));
    expect(await fetcher.fetchText(url('/rss'))).toBe(plain);
    expect(site.requests[0]!.headers['user-agent']).toMatch(/^JobPilot\//);
  });

  it('does not reach a private address through a name that changes its answer between the check and the connection', async () => {
    dns[HOST] = [[PUBLIC], [PRIVATE]];
    answer = (_req, res) => res.end(FEED);
    expect(await fetcher.fetchText(url('/rss'))).toBe(FEED);
    // Nor through the retry: a dropped connection is tried again, with a new check.
    dns[HOST] = [[PUBLIC], [PRIVATE]];
    answer = (req) => void req.socket.destroy();
    await expect(fetcher.fetchText(url('/rss'))).rejects.toMatchObject({ code: 'host-not-public' });
  });

  it('says in plain words what went wrong', async () => {
    answer = (_req, res) => res.writeHead(404).end('gone');
    await expect(fetcher.fetchText(url('/rss'))).rejects.toThrow(`${HOST} answered 404`);
    answer = (_req, res) => res.end('x'.repeat(2000));
    await expect(fetcher.fetchText(url('/rss'), { maxBytes: 1000 })).rejects.toThrow(
      'The response is too large',
    );
  });
});

describe('an address the operator configured', () => {
  it('may be private and plain http, and only when the caller says so', async () => {
    const server = createHttpServer((_req, res) => res.end('identity provider'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      expect(await (await outboundFetch(address, { reach: 'configured' })).text()).toBe(
        'identity provider',
      );
      await expect(outboundFetch(address)).rejects.toMatchObject({ code: 'url-not-https' });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe('the test set-up itself', () => {
  it('has an inside server that answers, so a silent miss cannot pass for safety', async () => {
    const careless = createOutboundFetch({
      resolve: async () => [PRIVATE],
      isPublic: () => true,
      ca: tls.cert,
    });
    expect(await (await careless(url())).text()).toBe('internal secret');
    expect(inside.connections()).toBe(1);
    insideExpected = 1;
  });
});
