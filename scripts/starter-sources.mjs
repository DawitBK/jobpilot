/**
 * Puts the recommended real job sources into a workspace that is already there, and takes out the two demo sources
 * that never worked (a company that does not exist and a .test address). Safe to run again.
 *
 *   API_URL=http://127.0.0.1:3000 JOBPILOT_EMAIL=... JOBPILOT_PASSWORD=... node scripts/starter-sources.mjs
 *   ... JOBPILOT_ORG='Workspace name'   when the person belongs to several
 *   ... RUN=1                           also reads each source now and says what came back
 *   JOBPILOT_TOKEN=...                  an access token, instead of the email and password
 */
const API = (process.env.API_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
let token = process.env.JOBPILOT_TOKEN ?? '';

async function call(method, path, body) {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}
const why = (r) => r.json?.detail ?? r.json?.title ?? `status ${r.status}`;
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${why(r)}`);
  return r.json;
};

if (!token) {
  const { JOBPILOT_EMAIL: email, JOBPILOT_PASSWORD: password, JOBPILOT_ORG: org } = process.env;
  if (!email || !password) throw new Error('Set JOBPILOT_EMAIL and JOBPILOT_PASSWORD');
  let login = must(await call('POST', '/auth/login', { email, password }), 'sign in');
  if (login.organizationSelectionRequired) {
    const chosen = login.organizations.find((o) => o.name === org);
    if (!chosen)
      throw new Error(
        `Set JOBPILOT_ORG to one of: ${login.organizations.map((o) => o.name).join(', ')}`,
      );
    login = must(
      await call('POST', '/auth/select-organization', {
        selectionToken: login.selectionToken,
        organizationId: chosen.id,
      }),
      'choose the workspace',
    );
  }
  if (!login.accessToken)
    throw new Error('This account needs a second step to sign in: use JOBPILOT_TOKEN');
  token = login.accessToken;
}

const DEAD = (s) =>
  s.config.boardToken === 'northwindcloud' ||
  /^https:\/\/[^/]*\.test\//.test(s.config.feedUrl ?? '');
for (const s of must(await call('GET', '/sources'), 'list sources').filter(DEAD)) {
  const gone = await call('DELETE', `/sources/${s.id}`);
  if (gone.status === 204 || gone.status === 200) console.log(`removed  ${s.name}`);
  else {
    // Jobs came from it, so its history stays; it is only switched off.
    must(await call('PATCH', `/sources/${s.id}`, { version: s.version, enabled: false }), s.name);
    console.log(`paused   ${s.name} (${why(gone)})`);
  }
}

const catalog = must(await call('GET', '/sources/catalog'), 'read the catalog');
const there = must(await call('GET', '/sources'), 'list sources');
const have = new Set(there.map((s) => s.presetId));
for (const s of there.filter((x) => !x.enabled))
  console.log(`left off ${s.name}: switch it on under Job sources if you want it read`);
for (const e of catalog.filter((x) => x.starter && !have.has(x.id))) {
  const made = await call('POST', '/sources/from-catalog', {
    presetId: e.id,
    values: e.starter,
    pollIntervalMinutes: Math.max(60, e.minPollMinutes),
  });
  console.log(made.status === 201 ? `added    ${e.name}` : `REFUSED  ${e.name}: ${why(made)}`);
}

if (process.env.RUN === '1') {
  const wanted = new Set(catalog.filter((x) => x.starter).map((x) => x.id));
  for (const s of must(await call('GET', '/sources'), 'list sources')) {
    if (!s.enabled || !wanted.has(s.presetId)) continue;
    const r = await call('POST', `/sources/${s.id}/run`);
    console.log(
      r.status < 300
        ? `read     ${s.name}: ${r.json.fetched} found, ${r.json.created} new, ${r.json.duplicates} known`
        : `FAILED   ${s.name}: ${why(r)}`,
    );
  }
}
