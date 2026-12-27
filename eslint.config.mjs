import jobpilot from './packages/config/eslint.mjs';

/** The API calls other servers through one guarded door; everything else that could open a connection is refused here. */
const useOutbound =
  'Call other servers through outboundFetch (apps/api/src/common/outbound.ts): it carries the SSRF guards.';
const NETWORK_MODULES = ['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'dns/promises'];
const HTTP_CLIENTS = ['undici', 'axios', 'got', 'ky', 'node-fetch', 'superagent', 'cross-fetch'];

const oneDoorOut = {
  files: ['apps/api/src/**/*.ts'],
  ignores: ['apps/api/src/common/outbound.ts', 'apps/api/src/**/*.test.ts'],
  rules: {
    'no-restricted-globals': [
      'error',
      ...['fetch', 'WebSocket', 'EventSource'].map((name) => ({ name, message: useOutbound })),
    ],
    'no-restricted-properties': [
      'error',
      ...['globalThis', 'global'].map((object) => ({
        object,
        property: 'fetch',
        message: useOutbound,
      })),
      ...['getBuiltinModule', 'binding'].map((property) => ({
        object: 'process',
        property,
        message: useOutbound,
      })),
    ],
    'no-restricted-imports': [
      'error',
      {
        paths: [
          ...NETWORK_MODULES.flatMap((name) => [name, `node:${name}`]).map((name) => ({
            name,
            message: useOutbound,
          })),
          ...HTTP_CLIENTS.map((name) => ({ name, message: useOutbound })),
          { name: 'jose', importNames: ['createRemoteJWKSet'], message: useOutbound },
        ],
      },
    ],
    'no-restricted-syntax': [
      'error',
      {
        selector: `ImportExpression[source.value=/^(node:)?(${NETWORK_MODULES.map((m) => m.replace('/', '.')).join('|')})$|^(${HTTP_CLIENTS.join('|')})$/]`,
        message: useOutbound,
      },
    ],
  },
};

export default [
  {
    ignores: [
      'legacy/**',
      '**/dist/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/.next/**',
      '**/next-env.d.ts',
    ],
  },
  ...jobpilot,
  oneDoorOut,
];
