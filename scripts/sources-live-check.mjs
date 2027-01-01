/**
 * Reads every kind of job source in the catalog from the REAL internet, once, politely, and says what came back.
 * This is how the catalog's "tested" dates are earned. Build the API first (pnpm --filter @jobpilot/api build).
 *
 *   node scripts/sources-live-check.mjs            all entries
 *   node scripts/sources-live-check.mjs lever rss  only these
 *   ... --out result.json                          also writes what was found, with the time
 *   node scripts/sources-live-check.mjs --inspect https://site/page   what job data a page offers, when one fails
 *
 * Each entry has a few real accounts to try; the first that returns jobs is the proof. Then three of its job links are
 * opened, where the site's robots.txt allows it. Nothing is stored. Exit code 1 when a source or a link failed.
 */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const dist = (p) => import(pathToFileURL(resolve('apps/api/dist', p)).href);
const { CATALOG, buildConfig } = await dist('jobs/catalog.js');
const { CONNECTORS } = await dist('jobs/connectors/index.js');
const { Robots, extractJobPostings } = await dist('jobs/connectors/generic.js');
const { HttpJobFeedFetcher } = await dist('jobs/feeds.js');

/** Real examples per catalog entry. Several accounts are listed because companies move between platforms. */
const TRY = {
  remotive: [{ category: 'software-dev' }],
  remoteok: [{}],
  himalayas: [{}],
  wwr: [{ category: 'categories/remote-programming-jobs.rss' }],
  arbeitnow: [{}],
  jobicy: [{ industry: 'engineering' }, {}],
  hackernews: [{}],
  ethiojobs: [{ maxPages: '10' }],
  'myjobmag-ng': [{}],
  'myjobmag-ke': [{}],
  reliefweb: [{}],
  google: [{ category: 'SOFTWARE_ENGINEERING' }],
  nvidia: [{ keywords: 'engineer' }],
  greenhouse: [{ boardToken: 'airbnb' }, { boardToken: 'stripe' }, { boardToken: 'cloudflare' }],
  lever: [{ site: 'palantir' }, { site: 'spotify' }],
  ashby: [{ board: 'ashby' }, { board: 'notion' }, { board: 'ramp' }],
  workable: [{ account: 'huggingface' }, { account: 'frontify' }],
  smartrecruiters: [{ company: 'smartrecruiters' }, { company: 'Visa' }],
  recruitee: [{ company: 'recruitee' }, { company: 'bunq' }, { company: 'mollie' }],
  breezy: [{ company: 'breezy' }, { company: 'hotjar' }],
  personio: [{ company: 'personio' }, { company: 'tado' }],
  bamboohr: [{ company: 'zapier' }],
  workday: [
    {
      host: 'nvidia.wd5.myworkdayjobs.com',
      tenant: 'nvidia',
      site: 'NVIDIAExternalCareerSite',
      keywords: 'engineer',
    },
  ],
  teamtailor: [{ slug: 'career' }, { slug: 'karriere' }],
  pinpoint: [{ slug: 'cazoo' }, { slug: 'thoughtmachine' }, { slug: 'lendable' }],
  rss: [
    {
      feedUrl: 'https://weworkremotely.com/categories/remote-design-jobs.rss',
      companyName: 'We Work Remotely',
    },
  ],
  structured: [
    {
      url: 'https://ethiojobs.net/sitemap-jobs.xml',
      pathContains: '/job/',
      maxPages: '3',
      companyName: 'EthioJobs',
    },
  ],
  'africa-board': [
    {
      url: 'https://ethiojobs.net/sitemap-jobs.xml',
      pathContains: '/job/',
      maxPages: '3',
      companyName: 'EthioJobs',
    },
  ],
  json: [
    {
      url: 'https://remotive.com/api/remote-jobs?limit=5',
      itemsPath: 'jobs',
      idPath: 'id',
      titlePath: 'title',
      companyPath: 'company_name',
      locationPath: 'candidate_required_location',
      descriptionPath: 'description',
      urlPath: 'url',
      datePath: 'publication_date',
    },
  ],
  html: [
    {
      url: 'https://news.ycombinator.com/jobs',
      itemSelector: '.athing',
      titleSelector: '.titleline a',
      companyName: 'Hacker News',
    },
  ],
};

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const out = option('--out');
const inspect = option('--inspect');
const only = args;
const fetcher = new HttpJobFeedFetcher();
const robots = new Robots(fetcher);

/** What a page holds that a source could read, to choose new settings when a site has changed. */
if (inspect) {
  console.log(`robots.txt allows it: ${await robots.allowed(inspect)}`);
  if (!(await robots.allowed(inspect))) process.exit(1);
  const body = await fetcher.fetchText(inspect, { maxBytes: 20 * 1024 * 1024 });
  const count = (re) => (body.match(re) ?? []).length;
  const host = new URL(inspect).hostname;
  console.log(`size: ${body.length}`);
  console.log(`JobPosting data: ${extractJobPostings(body, inspect, host).length} jobs`);
  console.log(
    `__NEXT_DATA__: ${count(/id="__NEXT_DATA__"/g)}, streamed Next.js data: ${count(/__next_f\.push/g)}`,
  );
  console.log(`sitemap entries: ${count(/<loc>/g)}`);
  const links = [...body.matchAll(/(?:href="|<loc>)([^"<]*job[^"<]*)/gi)].map((m) => m[1]);
  console.log(`job-like links: ${links.length}`);
  for (const l of [...new Set(links)].slice(0, 15)) console.log(`  ${l}`);
  process.exit(0);
}

/** Opens up to three of a source's job links. Some sites close job pages to robots: that is said, not got round. */
async function checkLinks(postings) {
  const step = Math.max(1, Math.floor(postings.length / 3));
  const sample = [0, step, 2 * step]
    .map((i) => postings[i])
    .filter((p, i, a) => p && a.indexOf(p) === i);
  const found = {
    opened: 0,
    closedToRobots: 0,
    noLink: postings.filter((p) => !p.url).length,
    broken: [],
  };
  for (const { url } of sample) {
    if (!url) continue;
    try {
      if (!(await robots.allowed(url))) found.closedToRobots += 1;
      else {
        await fetcher.fetchText(url, { headers: { accept: 'text/html' } });
        found.opened += 1;
      }
    } catch (error) {
      found.broken.push(`${url}: ${String(error.message).slice(0, 120)}`);
    }
  }
  return found;
}
const rows = [];
for (const entry of CATALOG) {
  if (only.length && !only.includes(entry.id)) continue;
  if (!entry.type) {
    rows.push({ id: entry.id, result: 'link only (by design)', ms: 0 });
    continue;
  }
  const attempts = TRY[entry.id];
  if (!attempts) {
    rows.push({ id: entry.id, result: 'NO EXAMPLE', ms: 0 });
    continue;
  }
  let last = '';
  let done = false;
  for (const values of attempts) {
    const started = Date.now();
    try {
      const built = buildConfig(entry, values);
      if ('problem' in built) throw new Error(`settings: ${built.problem}`);
      const postings = await CONNECTORS[entry.type].fetch(built.config, fetcher);
      const first = postings[0];
      const links = await checkLinks(postings);
      rows.push({
        id: entry.id,
        result: postings.length > 0 ? `OK ${postings.length} jobs` : 'EMPTY',
        sample: first
          ? `${first.title} | ${first.company} | ${first.location ?? '-'} | ${first.url ?? '-'}`
          : '',
        used: JSON.stringify(values),
        jobs: postings.length,
        newest:
          postings
            .map((p) => p.postedAt?.toISOString())
            .filter(Boolean)
            .sort()
            .at(-1) ?? null,
        links,
        ms: Date.now() - started,
      });
      done = postings.length > 0;
      if (done) break;
      rows.pop();
      last = 'EMPTY';
    } catch (error) {
      last = String(error.message).slice(0, 160);
    }
  }
  if (!done && !rows.some((r) => r.id === entry.id && r.result.startsWith('OK'))) {
    const hit = rows.find((r) => r.id === entry.id);
    if (!hit) rows.push({ id: entry.id, result: `FAILED: ${last}`, ms: 0 });
  }
}
for (const r of rows) {
  console.log(
    `${r.result.startsWith('OK') ? 'PASS' : r.result.startsWith('link') ? 'LINK' : 'FAIL'}  ${r.id.padEnd(16)} ${r.result}${r.ms ? ` (${r.ms} ms)` : ''}`,
  );
  if (r.sample) console.log(`      ${r.sample.slice(0, 200)}`);
  if (r.links) {
    const { opened, closedToRobots, noLink, broken } = r.links;
    console.log(
      `      newest ${r.newest ?? 'undated'}; links: ${opened} opened, ${closedToRobots} closed to robots, ${broken.length} broken; ${noLink} jobs without a link`,
    );
    for (const b of broken) console.log(`      BROKEN ${b}`);
  }
}
const failed = rows.filter((r) => !r.result.startsWith('OK') && !r.result.startsWith('link'));
console.log(
  `\n${rows.filter((r) => r.result.startsWith('OK')).length} read, ${failed.length} did not.`,
);
const broken = rows.filter((r) => r.links?.broken.length);
if (out)
  writeFileSync(out, `${JSON.stringify({ checkedAt: new Date().toISOString(), rows }, null, 2)}\n`);
process.exitCode = failed.length || broken.length ? 1 : 0;
