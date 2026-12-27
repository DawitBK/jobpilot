import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createServer, type Server } from 'node:https';
import type { IncomingMessage, RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Real TLS servers on loopback addresses for the outbound tests, with a certificate made on the spot: no key is kept in the
 * repository, and nothing outside this machine is contacted.
 */

const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const value = Buffer.concat(parts);
  const n = value.length;
  const length = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), value]);
};
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
const hex = (s: string) => Buffer.from(s, 'hex');
const SHA256_RSA = seq(tlv(0x06, hex('2a864886f70d01010b')), tlv(0x05));
const utc = (d: Date) =>
  tlv(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
const extension = (oid: string, value: Buffer) => seq(tlv(0x06, hex(oid)), tlv(0x04, value));

/** A self-signed certificate for the given host names (X.509 v3, RFC 5280). */
export function selfSigned(hosts: string[]): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const name = seq(tlv(0x31, seq(tlv(0x06, hex('550403')), tlv(0x0c, Buffer.from(hosts[0]!)))));
  const day = 86_400_000;
  const body = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    SHA256_RSA,
    name,
    seq(utc(new Date(Date.now() - day)), utc(new Date(Date.now() + day))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(
      0xa3,
      seq(
        extension('551d11', seq(...hosts.map((h) => tlv(0x82, Buffer.from(h))))), // subjectAltName
        extension('551d13', seq(tlv(0x01, Buffer.from([255])))), // basicConstraints: its own authority
      ),
    ),
  );
  const der = seq(body, SHA256_RSA, tlv(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${der
      .toString('base64')
      .replace(/.{64}/g, '$&\n')
      .trimEnd()}\n-----END CERTIFICATE-----\n`,
  };
}

export interface LocalServer {
  port: number;
  /** What was asked, in order. */
  requests: { method: string; url: string; headers: IncomingMessage['headers']; body: string }[];
  /** The name each client asked for in its TLS greeting. */
  serverNames: (string | false | null)[];
  connections: () => number;
  close: () => Promise<void>;
}

export async function startTls(
  tls: { key: string; cert: string },
  address: string,
  port: number,
  handler: RequestListener,
): Promise<LocalServer> {
  const requests: LocalServer['requests'] = [];
  const serverNames: LocalServer['serverNames'] = [];
  let connections = 0;
  const server: Server = createServer(tls, (req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      requests.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      handler(req, res);
    });
  });
  server.on('connection', () => (connections += 1));
  server.on('secureConnection', (s) => serverNames.push(s.servername));
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, address, resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    serverNames,
    connections: () => connections,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
