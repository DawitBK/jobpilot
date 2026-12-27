import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeContext,
  enrolMfa,
  makeJob,
  myProfile,
  signIn,
  signUp,
  startContext,
  type Session,
  type TestContext,
} from './helpers.js';

/**
 * The restore drill: back the database up with the commands the runbook gives, restore it into an empty one, start the API on the
 * copy, and prove that everything came back and that one organization still cannot see another's data. Isolation lives in the
 * database (ADR-0001), so a restore that lost a policy or a grant would look fine and leak.
 */
const OWNER_URL = process.env['MIGRATION_DATABASE_URL'] ?? '';
const RUNTIME_URL = process.env['DATABASE_URL'] ?? '';
const RESTORED = 'jobpilot_restored_test';
/** Two throwaway roles with what the runbook asks for and nothing more; neither is a superuser. */
const BACKUP = { name: 'jobpilot_backup_drill', password: 'drill-only' };
const NEW_OWNER = { name: 'jobpilot_owner_drill', password: 'drill-only' };

const tool = (name: string) => path.join(process.env['PG_BIN'] ?? '', name);
/** pg_dump must be at least as new as the server. Where it is not, a developer's machine skips the drill; CI never does. */
async function toolProblem(): Promise<string | null> {
  const found = spawnSync(tool('pg_dump'), ['--version'], { encoding: 'utf8' });
  const version = Number(/(\d+)/.exec(found.stdout ?? '')?.[1] ?? 0);
  if (!version) return 'pg_dump was not found (set PG_BIN to the folder that has it)';
  const client = new pg.Client({ connectionString: OWNER_URL });
  await client.connect();
  const { rows } = await client.query<{ v: number }>(
    `select current_setting('server_version_num')::int / 10000 as v`,
  );
  await client.end();
  const server = rows[0]!.v;
  return version < server ? `pg_dump ${version} cannot read a PostgreSQL ${server} server` : null;
}
const problem = await toolProblem();
if (problem && process.env['CI']) throw new Error(`The restore drill cannot run: ${problem}`);
if (problem) process.stderr.write(`Skipping the restore drill: ${problem}\n`);

const as = (role: { name: string; password: string }, url: string, database?: string) => {
  const u = new URL(url);
  u.username = role.name;
  u.password = role.password;
  if (database) u.pathname = `/${database}`;
  return u.toString();
};
const at = (url: string, database: string) => {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
};
async function admin(...statements: string[]) {
  const client = new pg.Client({ connectionString: at(OWNER_URL, 'postgres') });
  await client.connect();
  try {
    for (const s of statements) await client.query(s);
  } finally {
    await client.end();
  }
}
const dropAll = () =>
  admin(
    `drop database if exists ${RESTORED} with (force)`,
    `drop role if exists ${NEW_OWNER.name}`,
    `drop role if exists ${BACKUP.name}`,
  );

/** Every table with its number of rows and a fingerprint of their contents. */
async function contents(pool: pg.Pool) {
  const { rows } = await pool.query<{ t: string }>(
    `select format('%I.%I', schemaname, tablename) as t from pg_tables
     where schemaname in ('public', 'drizzle') order by 1`,
  );
  const out: Record<string, { rows: number; digest: string | null }> = {};
  for (const { t } of rows) {
    const r = await pool.query(
      `select count(*)::int as rows, md5(string_agg(x::text, E'\\n' order by x::text)) as digest from ${t} x`,
    );
    out[t] = r.rows[0];
  }
  return out;
}

/** What keeps tenants apart and the audit trail honest: policies, forced row security, grants, triggers and constraints. */
async function protection(pool: pg.Pool) {
  const ask = async (sql: string) => (await pool.query(sql)).rows;
  return {
    forced: await ask(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
       where relkind = 'r' and relnamespace = 'public'::regnamespace order by 1`,
    ),
    policies: await ask(
      `select tablename, policyname, permissive, roles::text, cmd, qual, with_check from pg_policies order by 1, 2`,
    ),
    grants: await ask(
      `select table_name, privilege_type from information_schema.role_table_grants
       where grantee = 'jobpilot_app' order by 1, 2`,
    ),
    triggers: await ask(
      `select tgrelid::regclass::text as t, tgname, tgenabled, pg_get_triggerdef(oid) as def
       from pg_trigger where not tgisinternal order by 1, 2`,
    ),
    constraints: await ask(
      `select conrelid::regclass::text as t, conname, convalidated, pg_get_constraintdef(oid) as def
       from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`,
    ),
  };
}

describe.skipIf(problem !== null)('the restore drill', () => {
  let live: TestContext;
  let copy: TestContext;
  let folder: string;
  let file: string;
  let alice: Session;
  let bob: Session;
  let aliceJob: string;
  let aliceProfile: string;
  let mfaEmail: string;
  let before: Awaited<ReturnType<typeof contents>>;

  beforeAll(async () => {
    live = await startContext();
    alice = await signUp(live, 'Alice Restored');
    bob = await signUp(live, 'Bob Restored');
    aliceJob = (await makeJob(live, alice, { title: 'Only For Alice' })).id;
    await makeJob(live, bob, { title: 'Only For Bob' });
    aliceProfile = (await myProfile(live, alice)).id;
    const saved = await live
      .http()
      .put('/api/v1/ai/connection')
      .set(alice.auth)
      .send({ vendor: 'groq', apiKey: 'test-key-in-the-backup-0001' });
    expect(saved.status).toBe(200);
    mfaEmail = (await enrolMfa(live, 'Two Step Restored')).s.email;

    await dropAll();
    await admin(
      `create role ${BACKUP.name} login bypassrls password '${BACKUP.password}'`,
      `grant pg_read_all_data to ${BACKUP.name}`,
      `create role ${NEW_OWNER.name} login createdb password '${NEW_OWNER.password}'`,
    );
    folder = mkdtempSync(path.join(tmpdir(), 'jobpilot-drill-'));
    file = path.join(folder, 'jobpilot.dump');
    before = await contents(live.owner);

    // The commands of docs/RUNBOOK.md, "Back up and restore".
    execFileSync(tool('pg_dump'), [
      '--format=custom',
      '--no-owner',
      `--file=${file}`,
      as(BACKUP, OWNER_URL),
    ]);
    execFileSync(tool('createdb'), [
      `--maintenance-db=${as(NEW_OWNER, OWNER_URL, 'postgres')}`,
      RESTORED,
    ]);
    execFileSync(tool('pg_restore'), [
      '--no-owner',
      '--exit-on-error',
      '--single-transaction',
      `--dbname=${as(NEW_OWNER, OWNER_URL, RESTORED)}`,
      file,
    ]);

    copy = await startContext({
      databases: { owner: at(OWNER_URL, RESTORED), runtime: at(RUNTIME_URL, RESTORED) },
    });
  }, 120_000);

  afterAll(async () => {
    if (copy) await closeContext(copy);
    if (live) await closeContext(live);
    if (folder) rmSync(folder, { recursive: true, force: true });
    await dropAll();
  });

  it('brings back every row of every table', async () => {
    expect(statSync(file).size).toBeGreaterThan(0);
    const after = await contents(copy.owner);
    // Nothing was written to the copy yet, and the original did not change while it was read.
    expect(after).toEqual(before);
    expect(Object.keys(after).length).toBeGreaterThanOrEqual(27);
    expect(after['public.jobs']!.rows).toBeGreaterThanOrEqual(2);
    expect(after['drizzle.__drizzle_migrations']!.rows).toBeGreaterThan(0);
  });

  it('brings back every policy, grant, trigger and constraint', async () => {
    const [was, is] = [await protection(live.owner), await protection(copy.owner)];
    expect(is).toEqual(was);
    expect(is.policies.length).toBeGreaterThan(20);
    expect(is.grants.length).toBeGreaterThan(50);
    expect(is.triggers.length).toBeGreaterThan(0);
  });

  it('lets people sign in to the copy and find their own data', async () => {
    const again = await signIn(copy, alice.email);
    expect(again.organizationId).toBe(alice.organizationId);
    const jobs = await copy.http().get('/api/v1/jobs').set(again.auth);
    expect(jobs.body.items.map((j: { title: string }) => j.title)).toEqual(['Only For Alice']);
    // Encrypted with SECRETS_KEY, which is not in the backup: readable because the copy was given the same key.
    const ai = await copy.http().get('/api/v1/ai/connection').set(again.auth);
    expect(ai.body).toMatchObject({ configured: true, vendor: 'groq', hint: '0001' });
    const step = await copy
      .http()
      .post('/api/v1/auth/login')
      .send({ email: mfaEmail, password: 'correct horse battery staple' });
    expect(step.body.accessToken).toBeUndefined(); // two-step sign-in is still on
  });

  it("still hides one organization's data from another, through the API", async () => {
    const b = await signIn(copy, bob.email);
    const jobs = await copy.http().get('/api/v1/jobs').set(b.auth);
    expect(jobs.body.items.map((j: { title: string }) => j.title)).toEqual(['Only For Bob']);
    expect((await copy.http().get(`/api/v1/jobs/${aliceJob}`).set(b.auth)).status).toBe(404);
    expect((await copy.http().get(`/api/v1/candidates/${aliceProfile}`).set(b.auth)).status).toBe(
      404,
    );
    expect((await copy.http().get('/api/v1/ai/connection').set(b.auth)).body.configured).toBe(
      false,
    );
  });

  it('still hides it in the database itself, from the role the API uses', async () => {
    const tables = (
      await copy.owner.query<{ t: string }>(
        `select c.relname as t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'organization_id'
         where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and c.relrowsecurity order by 1`,
      )
    ).rows.map((r) => r.t);
    expect(tables.length).toBeGreaterThan(15);
    const client = await copy.runtime.connect();
    try {
      const who = await client.query(
        'select rolsuper, rolbypassrls from pg_roles where rolname = current_user',
      );
      expect(who.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
      for (const t of tables) {
        // The platform's own role templates belong to nobody and are meant to be read by everybody.
        const foreign = t === 'roles' ? 'organization_id is not null and ' : '';
        await client.query('begin');
        await client.query(`select set_config('app.organization_id', $1, true)`, [
          bob.organizationId,
        ]);
        const seen = await client.query(
          `select count(*)::int as n from ${t} where ${foreign}organization_id is distinct from $1`,
          [bob.organizationId],
        );
        expect(seen.rows[0].n, t).toBe(0);
        await client.query('rollback');
      }
      await client.query('begin');
      await client.query(`select set_config('app.organization_id', $1, true)`, [
        bob.organizationId,
      ]);
      await expect(
        client.query(
          `insert into job_sources (organization_id, type, name, config) values ($1, 'RSS', 'planted', '{}')`,
          [alice.organizationId],
        ),
      ).rejects.toThrow(/row-level security/);
      await client.query('rollback');
    } finally {
      client.release();
    }
  });

  it('keeps the audit trail provable and append-only, and the copy goes on working', async () => {
    const a = await signIn(copy, alice.email);
    const verify = () => copy.http().get('/api/v1/audit/verify').set(a.auth);
    const first = (await verify()).body;
    expect(first).toMatchObject({ valid: true, brokenAt: null });
    await makeJob(copy, a, { title: 'Written After The Restore' });
    const second = (await verify()).body;
    expect(second.valid).toBe(true);
    expect(second.checked).toBeGreaterThan(first.checked);
    await expect(copy.owner.query('delete from audit_logs')).rejects.toThrow(/append-only/);
    // The original knows nothing about it.
    expect((await contents(live.owner))['public.jobs']).toEqual(before['public.jobs']);
  });

  it('fails loudly, instead of saving a part, when the backup is made by a role that row security applies to', () => {
    const half = path.join(folder, 'half.dump');
    const r = spawnSync(
      tool('pg_dump'),
      ['--format=custom', '--table=public.jobs', `--file=${half}`, RUNTIME_URL],
      { encoding: 'utf8' },
    );
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/row-level security/);
  });
});
