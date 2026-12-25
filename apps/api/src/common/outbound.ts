import { lookup } from 'node:dns/promises';
import { Agent, request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline, Readable, Transform, type TransformCallback } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { ProblemException } from '@jobpilot/kit';

/**
 * The one door through which this API calls other servers over HTTP. ESLint refuses `fetch`, `node:http(s)` and the other ways
 * out everywhere else in `apps/api/src` (see eslint.config.mjs), so a new outside call cannot forget the guards below.
 */

/**
 * Who chose the address.
 * - `public` (the default): anybody, a user or a page we read. Public https only, and the address that was checked is the address
 *   that is connected to.
 * - `configured`: the operator of this server, in its environment (the identity provider, a local model server). It may be private
 *   and plain http, because the operator is the person the guard protects.
 */
export type Reach = 'public' | 'configured';

export interface OutboundInit {
  method?: string;
  headers?: RequestInit['headers'];
  body?: string | URLSearchParams;
  /** `follow` (the default) checks and pins every hop again; `manual` returns the redirect itself. */
  redirect?: 'follow' | 'manual';
  signal?: AbortSignal | null;
  /** For each request (every redirect starts again), from resolving the name to the last byte. */
  timeoutMs?: number;
  /** Counted after decompression, so a small answer cannot unpack into a huge one. Not applied to `configured` addresses. */
  maxBytes?: number;
  reach?: Reach;
}

export type OutboundFetch = (url: string | URL, init?: OutboundInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
/** The first request and three redirects. */
const MAX_REQUESTS = 4;

export class ResponseTooLargeError extends Error {
  constructor() {
    super('The response is too large');
  }
}

export class TooManyRedirectsError extends Error {
  constructor() {
    super('Too many redirects');
  }
}

// ---------------------------------------------------------------- which addresses are public

/** Everything the IANA special-purpose registries keep off the public internet, and one cloud address that is not in them. */
const refused4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT (and Alibaba Cloud's metadata)
  ['127.0.0.0', 8], // loopback
  ['168.63.129.16', 32], // Azure's platform service: a public-looking address answered inside the virtual network
  ['169.254.0.0', 16], // link-local, including the cloud metadata services
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments (and Oracle Cloud's metadata)
  ['192.0.2.0', 24], // documentation
  ['192.31.196.0', 24], // AS112
  ['192.52.193.0', 24], // AMT
  ['192.88.99.0', 24], // 6to4 relays
  ['192.168.0.0', 16], // private
  ['192.175.48.0', 24], // AS112
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and broadcast
] as const) {
  refused4.addSubnet(net, prefix, 'ipv4');
}

/** The only IPv6 space handed out for the public internet: loopback, fc00::/7, fe80::/10, ff00::/8, ::ffff:0:0/96 and 64:ff9b::/96 lie outside it. */
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const refused6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23], // protocol assignments, including Teredo (an IPv4 address inside an IPv6 one)
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 (an IPv4 address inside an IPv6 one)
  ['2620:4f:8000::', 48], // AS112
  ['3fff::', 20], // documentation
] as const) {
  refused6.addSubnet(net, prefix, 'ipv6');
}

/** True only for an address on the public internet. Anything that is not a plain IP address is not public. */
export function isPublicAddress(address: string): boolean {
  if (address.includes('%')) return false; // a zone id only exists on link-local addresses
  switch (isIP(address)) {
    case 4:
      return !refused4.check(address, 'ipv4');
    case 6:
      return global6.check(address, 'ipv6') && !refused6.check(address, 'ipv6');
    default:
      return false;
  }
}

// ---------------------------------------------------------------- checking a URL

type Resolve = (host: string) => Promise<string[]>;

const systemResolve: Resolve = async (host) =>
  (await lookup(host, { all: true })).map((r) => r.address);

interface Checked {
  url: URL;
  /** Every address the name has, all of them public. The connection may use these and nothing else. */
  addresses: string[];
}

async function check(raw: string, resolve: Resolve, isPublic: typeof isPublicAddress) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ProblemException(422, 'invalid-url', 'Not a valid URL', raw);
  }
  if (url.protocol !== 'https:') {
    throw new ProblemException(422, 'url-not-https', 'Only https feeds are allowed', url.protocol);
  }
  if (url.username || url.password) {
    throw new ProblemException(422, 'url-has-credentials', 'The URL must not carry credentials');
  }
  // The URL parser has already turned 2130706433, 0x7f.1 and 0177.0.0.1 into 127.0.0.1.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (addresses.length === 0) {
    throw new ProblemException(422, 'host-unresolvable', 'The host does not resolve', host);
  }
  // One private address among public ones is enough to refuse: which one a client picks is not ours to guess.
  if (!addresses.every(isPublic)) {
    throw new ProblemException(
      422,
      'host-not-public',
      'The host is not a public address',
      'Feeds on private networks cannot be read',
    );
  }
  return { url, addresses } satisfies Checked;
}

/**
 * Refuse anything but a public https URL: no credentials, no private addresses, no internal names. For checking an address before it
 * is saved; a request must go through `outboundFetch`, which checks again and connects to what it checked.
 */
export async function assertPublicHttpsUrl(raw: string): Promise<URL> {
  return (await check(raw, systemResolve, isPublicAddress)).url;
}

// ---------------------------------------------------------------- the pinned request

/** Rejects when the signal fires, for work that cannot be cancelled (a system name lookup). */
function orAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Answers the connection's own name lookup from the list that was checked, so nobody is asked a second time. */
const pinnedLookup = (addresses: string[]): LookupFunction => {
  const all = addresses.map((address) => ({ address, family: isIP(address) }));
  return (_host, options, callback) => {
    if (options.all) callback(null, all);
    else callback(null, all[0]!.address, all[0]!.family);
  };
};

/** Fails the stream once more than `limit` bytes went through. */
const capped = (limit: number) => {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done: TransformCallback) {
      seen += chunk.length;
      if (seen > limit) done(new ResponseTooLargeError());
      else done(null, chunk);
    },
  });
};

const DECODERS: Record<string, () => Transform> = {
  gzip: createGunzip,
  'x-gzip': createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

/** Never sent on to another site when a redirect leaves the one they were meant for. */
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key'];

interface Hop {
  target: Checked;
  method: string;
  headers: Headers;
  body: string | undefined;
  signal: AbortSignal;
  maxBytes: number;
  isPublic: typeof isPublicAddress;
  ca: string | undefined;
}

/** Turns Node's answer into the web `Response` the callers work with: decompressed, and cut off at the size limit. */
function toResponse(
  res: IncomingMessage,
  hop: Hop,
  fail: (error: Error) => void,
): Response | undefined {
  const status = res.statusCode ?? 0;
  if (status < 200 || status > 599) {
    fail(new Error(`An answer with status ${status} cannot be read`));
    return undefined;
  }
  if (Number(res.headers['content-length'] ?? 0) > hop.maxBytes) {
    fail(new ResponseTooLargeError());
    return undefined;
  }
  const headers = new Headers();
  for (let i = 0; i < res.rawHeaders.length; i += 2) {
    headers.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
  }
  if (status === 204 || status === 205 || status === 304 || hop.method === 'HEAD') {
    res.resume();
    return new Response(null, { status, headers });
  }
  const decoder = DECODERS[(res.headers['content-encoding'] ?? '').trim().toLowerCase()];
  if (decoder) {
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  const body = capped(hop.maxBytes);
  // An error anywhere (a dropped connection, a bad archive, the size limit, the clock) ends every part and reaches the reader.
  const ended = (error: Error | null | undefined) => {
    if (error) fail(error);
  };
  if (decoder) pipeline(res, decoder(), body, ended);
  else pipeline(res, body, ended);
  return new Response(Readable.toWeb(body) as ReadableStream<Uint8Array>, { status, headers });
}

function send(hop: Hop): Promise<Response> {
  const { url, addresses } = hop.target;
  return new Promise<Response>((resolve, reject) => {
    // An agent of its own: no connection is ever reused, so none can predate the check, and no proxy setting applies to it.
    const agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
    const req = request(url, {
      agent,
      method: hop.method,
      headers: Object.fromEntries(hop.headers),
      lookup: pinnedLookup(addresses),
      ca: hop.ca,
    });
    let answer: IncomingMessage | undefined;
    const fail = (error: Error) => {
      const reason = hop.signal.aborted ? (hop.signal.reason as Error) : error;
      reject(reason);
      answer?.destroy(reason);
      req.destroy(reason);
    };
    const onAbort = () => fail(hop.signal.reason as Error);
    if (hop.signal.aborted) return onAbort();
    hop.signal.addEventListener('abort', onAbort, { once: true });
    req.on('close', () => hop.signal.removeEventListener('abort', onAbort));
    req.on('error', fail);
    req.on('socket', (socket) => {
      // The last word: whatever led here, no request is sent to a peer that is not public.
      (socket as TLSSocket).once('connect', () => {
        const peer = (socket as TLSSocket).remoteAddress ?? '';
        if (!hop.isPublic(peer)) fail(new Error('The connection reached a private address'));
      });
    });
    req.on('response', (res) => {
      answer = res;
      const response = toResponse(res, hop, fail);
      if (response) resolve(response);
    });
    req.end(hop.body);
  });
}

export interface OutboundOptions {
  /** Replace the name lookup, the address rule and the trusted certificates: only the tests do, to stand up servers of their own. */
  resolve?: Resolve;
  isPublic?: typeof isPublicAddress;
  ca?: string;
}

export function createOutboundFetch(options: OutboundOptions = {}): OutboundFetch {
  const resolve = options.resolve ?? systemResolve;
  const isPublic = options.isPublic ?? isPublicAddress;

  return async (raw, init = {}) => {
    const deadline = () => {
      const clock = AbortSignal.timeout(init.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      return init.signal ? AbortSignal.any([init.signal, clock]) : clock;
    };
    if (init.reach === 'configured') {
      return fetch(raw, {
        method: init.method,
        headers: init.headers,
        body: init.body,
        redirect: init.redirect,
        signal: deadline(),
      });
    }

    const headers = new Headers(init.headers);
    let method = (init.method ?? 'GET').toUpperCase();
    let body = init.body?.toString();
    if (init.body instanceof URLSearchParams && !headers.has('content-type')) {
      headers.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8');
    }
    if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'gzip, deflate, br');
    headers.delete('host');
    headers.delete('content-length');

    let next = raw.toString();
    for (let n = 0; n < MAX_REQUESTS; n += 1) {
      const signal = deadline();
      const target = await orAbort(check(next, resolve, isPublic), signal);
      if (body !== undefined) headers.set('content-length', String(Buffer.byteLength(body)));
      const res = await send({
        target,
        method,
        headers,
        body,
        signal,
        maxBytes: init.maxBytes ?? DEFAULT_MAX_BYTES,
        isPublic,
        ca: options.ca,
      });
      const location = res.headers.get('location');
      if (res.status < 300 || res.status > 399 || !location || init.redirect === 'manual') {
        return res;
      }
      await res.body?.cancel();
      const from = target.url;
      const to = URL.parse(location, from.href);
      if (!to) throw new ProblemException(422, 'invalid-url', 'Not a valid URL', location);
      if (to.origin !== from.origin) {
        for (const name of CREDENTIAL_HEADERS) headers.delete(name);
      }
      if (res.status === 303 && method !== 'HEAD') {
        method = 'GET';
        body = undefined;
        headers.delete('content-type');
        headers.delete('content-length');
      }
      next = to.toString();
    }
    throw new TooManyRedirectsError();
  };
}

export const outboundFetch: OutboundFetch = createOutboundFetch();
