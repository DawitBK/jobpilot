/**
 * The API's published contract (docs/openapi.json) and the check that a change does not break the people who use it.
 *
 *   node scripts/api-contract.mjs write                 writes docs/openapi.json from the built API (pnpm build first)
 *   node scripts/api-contract.mjs check                 fails when docs/openapi.json is not what the code says
 *   node scripts/api-contract.mjs check --base <file>   ...and when it breaks a client of the contract in <file>
 *
 * A break can be deliberate. Then its line, exactly as printed here, goes into docs/api-breaking-changes.md with the reason and
 * what clients should do, in the same pull request; the check reads that file and lets those lines pass.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url);
const CONTRACT = fileURLToPath(new URL('docs/openapi.json', root));
const ACCEPTED = fileURLToPath(new URL('docs/api-breaking-changes.md', root));
const built = (file) => {
  const path = fileURLToPath(new URL(file, root));
  if (!existsSync(path)) throw new Error(`${file} is missing: run pnpm build first`);
  return import(pathToFileURL(path).href);
};

const [command, flag, baseFile] = process.argv.slice(2);
if (!['write', 'check'].includes(command) || (flag && (flag !== '--base' || !baseFile))) {
  console.error('usage: node scripts/api-contract.mjs write | check [--base <openapi.json>]');
  process.exit(2);
}

const { openApiDocument } = await built('apps/api/dist/openapi.js');
const { compareOpenApi } = await built('packages/kit/dist/index.js');
const current = `${JSON.stringify(openApiDocument(), null, 1)}\n`;

if (command === 'write') {
  writeFileSync(CONTRACT, current);
  console.log('docs/openapi.json written');
  process.exit(0);
}

let failed = false;
const committed = existsSync(CONTRACT)
  ? readFileSync(CONTRACT, 'utf8').replaceAll('\r\n', '\n')
  : '';
if (committed === current) console.log('docs/openapi.json is up to date');
else {
  failed = true;
  console.error('docs/openapi.json is not what the code says: run pnpm api:contract and commit it');
}

if (baseFile) {
  if (!existsSync(baseFile)) {
    console.log(`No earlier contract at ${baseFile}: nothing to compare with`);
  } else {
    const accepted = readFileSync(ACCEPTED, 'utf8');
    const lines = new Set(
      accepted.split(/\r?\n/).map((l) =>
        l
          .replace(/^[-*]\s+/, '')
          .replaceAll('`', '')
          .trim(),
      ),
    );
    const changes = compareOpenApi(JSON.parse(readFileSync(baseFile, 'utf8')), JSON.parse(current));
    const breaks = changes.filter((c) => c.level === 'breaking');
    const open = breaks.filter((c) => !lines.has(c.text));
    for (const c of changes) {
      const label = c.level === 'notice' ? 'notice  ' : lines.has(c.text) ? 'accepted' : 'BREAKING';
      console.log(`${label} ${c.text}`);
    }
    if (open.length > 0) {
      failed = true;
      console.error(
        `${open.length} breaking change(s). Undo them, or write each line into docs/api-breaking-changes.md with the reason.`,
      );
    } else console.log(`No unexpected breaking change (${breaks.length} accepted)`);
  }
}
process.exit(failed ? 1 : 0);
