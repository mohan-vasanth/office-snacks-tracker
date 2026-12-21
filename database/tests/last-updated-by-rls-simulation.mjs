// LOCAL SIMULATION (PGlite = real Postgres engine, mocked Supabase auth schema/roles).
// This is NOT a live Supabase test -- does not connect to Supabase, applies nothing there.
// Run from the REPO ROOT: node database/tests/last-updated-by-rls-simulation.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const repo = process.cwd();
const newSetup = readFileSync(`${repo}/database/supabase_setup.sql`, 'utf8');
const twoRoleMigration = readFileSync(`${repo}/database/migrations/2026-11-23-two-role-user-management.sql`, 'utf8');
const editMigration = readFileSync(`${repo}/database/migrations/2026-11-24-user-edit-own-snack-record.sql`, 'utf8');
const lubMigration = readFileSync(`${repo}/database/migrations/2026-12-21-snack-records-last-updated-by.sql`, 'utf8');
const lubRollback = readFileSync(`${repo}/database/migrations/2026-12-21-snack-records-last-updated-by.rollback.sql`, 'utf8');

const ADMIN = '00000000-0000-0000-0000-0000000000aa';
const ADMIN2 = '00000000-0000-0000-0000-0000000000ab';
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';

const bootstrap = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, encrypted_password text, created_at timestamptz DEFAULT now(), last_sign_in_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
`;

let pass = 0, fail = 0;
const results = [];
const ok = (name, cond, detail = '') => { (cond ? pass++ : fail++); results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`); };

async function as(db, who, sql, params = []) {
  await db.exec('RESET ROLE');
  if (who === 'anon') await db.exec('SET ROLE anon');
  else if (who === 'service') await db.exec('SET ROLE service_role');
  else if (who) { await db.exec(`SELECT set_config('request.jwt.claim.sub','${who}',false)`); await db.exec('SET ROLE authenticated'); }
  try { const r = await db.query(sql, params); return { rows: r.rows, affected: r.affectedRows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec('RESET ROLE'); await db.exec(`SELECT set_config('request.jwt.claim.sub','',false)`); }
}

async function counts(db) {
  const q = async t => Number((await db.query(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0].n);
  return { employees: await q('employees'), snacks: await q('snacks'), records: await q('snack_records') };
}

async function freshDb() {
  const db = new PGlite();
  await db.exec(bootstrap);
  await db.exec(newSetup);
  await db.exec(twoRoleMigration);
  await db.exec(editMigration);
  await db.exec(lubMigration);
  await db.exec(`INSERT INTO auth.users (id,email,encrypted_password) VALUES
    ('${ADMIN}','admin@x.test','h1'),('${ADMIN2}','admin2@x.test','h1b'),('${A}','a@x.test','h2'),('${B}','b@x.test','h3');`);
  const empA = (await db.query(`SELECT id FROM public.employees WHERE name='Supabase Test Employee'`)).rows[0].id;
  const empB = (await db.query(`SELECT id FROM public.employees WHERE name='Supabase Sample Employee 02'`)).rows[0].id;
  const tea = (await db.query(`SELECT id FROM public.snacks WHERE name='Supabase Test Tea'`)).rows[0].id;
  await db.exec(`UPDATE public.snacks SET unit_price = 10 WHERE id=${tea};
    INSERT INTO public.user_profiles (user_id, role, employee_id) VALUES
      ('${ADMIN}','admin',NULL), ('${ADMIN2}','admin',NULL), ('${A}','user',${empA}), ('${B}','user',${empB});`);
  return { db, empA, empB, tea };
}

// ===== Migration applies cleanly and is idempotent =====
{
  const { db } = await freshDb();
  ok('Migration applies on top of 11-23/11-24 migrations', true);
  await db.exec(lubMigration);
  ok('Migration is idempotent (second run succeeds)', true);
  const cols = (await db.query(`SELECT column_name, is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name='snack_records' AND column_name IN ('updated_by_user_id','updated_at')
    ORDER BY column_name`)).rows;
  ok('Both new columns exist and are nullable', JSON.stringify(cols) === JSON.stringify([
    { column_name: 'updated_at', is_nullable: 'YES' },
    { column_name: 'updated_by_user_id', is_nullable: 'YES' },
  ]), JSON.stringify(cols));
}

// ===== Scenario 3: new record -> both fields NULL =====
{
  const { db, empA, tea } = await freshDb();
  const ins = await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id, updated_by_user_id, updated_at`);
  ok('Scenario 3: USER insert leaves updated_by_user_id and updated_at NULL', !ins.error && ins.rows[0].updated_by_user_id === null && ins.rows[0].updated_at === null, ins.error || JSON.stringify(ins.rows));
  const adminIns = await as(db, ADMIN, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING updated_by_user_id, updated_at`);
  ok('Scenario 3b: ADMIN insert also leaves both fields NULL', !adminIns.error && adminIns.rows[0].updated_by_user_id === null && adminIns.rows[0].updated_at === null, adminIns.error || JSON.stringify(adminIns.rows));
}

// ===== Scenario 2: employee updates own record -> employee name + timestamp captured =====
{
  const { db, empA, tea } = await freshDb();
  const insId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  const before = Date.now();
  const upd = await as(db, A, `UPDATE public.snack_records SET quantity=2 WHERE id=${insId} RETURNING updated_by_user_id, updated_at`);
  ok('Scenario 2: USER self-update stamps updated_by_user_id = their own auth.uid()', !upd.error && upd.rows[0].updated_by_user_id === A, upd.error || JSON.stringify(upd.rows));
  const ts = new Date(upd.rows[0].updated_at).getTime();
  ok('Scenario 2: updated_at is a fresh server timestamp (not client-controlled, close to now)', Math.abs(ts - before) < 10000, upd.rows[0].updated_at);
  const label = await as(db, A, `SELECT updated_by_label, updated_at FROM public.snack_records_updater_labels() WHERE id=${insId}`);
  ok('Scenario 2: snack_records_updater_labels() resolves the employee\'s own name', !label.error && label.rows[0].updated_by_label === 'Supabase Test Employee', label.error || JSON.stringify(label.rows));
}

// ===== Scenario 1 + 5: admin updates an employee's record -> admin email + timestamp captured, visible to that employee =====
{
  const { db, empA, tea } = await freshDb();
  const insId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  const upd = await as(db, ADMIN, `UPDATE public.snack_records SET quantity=5 WHERE id=${insId} RETURNING updated_by_user_id, updated_at`);
  ok('Scenario 1: ADMIN update stamps updated_by_user_id = admin\'s auth.uid()', !upd.error && upd.rows[0].updated_by_user_id === ADMIN, upd.error || JSON.stringify(upd.rows));
  ok('Scenario 1: updated_at is captured on admin edit (was NULL before)', upd.rows[0].updated_at !== null);
  const asEmployee = await as(db, A, `SELECT updated_by_label FROM public.snack_records_updater_labels() WHERE id=${insId}`);
  ok('Scenario 5: the employee whose record was edited by admin sees the admin\'s email as the label', !asEmployee.error && asEmployee.rows[0].updated_by_label === 'admin@x.test', asEmployee.error || JSON.stringify(asEmployee.rows));
  const asAdmin = await as(db, ADMIN, `SELECT updated_by_label FROM public.snack_records_updater_labels() WHERE id=${insId}`);
  ok('Admin viewing the same row also sees the admin email label (consistent)', !asAdmin.error && asAdmin.rows[0].updated_by_label === 'admin@x.test', asAdmin.error || JSON.stringify(asAdmin.rows));
}

// ===== Scenario 4: Employee A cannot access Employee B's updater label =====
{
  const { db, empA, empB, tea } = await freshDb();
  const insIdB = (await as(db, B, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empB},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  await as(db, B, `UPDATE public.snack_records SET quantity=3 WHERE id=${insIdB}`); // B updates own record -> label should exist for B
  const aSeesB = await as(db, A, `SELECT * FROM public.snack_records_updater_labels() WHERE id=${insIdB}`);
  ok('Scenario 4: Employee A gets zero rows for Employee B\'s record (not an error, just filtered out)', !aSeesB.error && aSeesB.rows.length === 0, aSeesB.error || `${aSeesB.rows.length} rows`);
  const aDirectSelect = await as(db, A, `SELECT quantity FROM public.snack_records WHERE id=${insIdB}`);
  ok('Scenario 4b: base RLS also still blocks A from reading B\'s record directly', aDirectSelect.rows.length === 0, `${aDirectSelect.rows.length} rows`);
  const bSeesOwn = await as(db, B, `SELECT updated_by_label FROM public.snack_records_updater_labels() WHERE id=${insIdB}`);
  ok('Scenario 4c: Employee B can see their own label (sanity check the row exists)', !bSeesOwn.error && bSeesOwn.rows[0].updated_by_label === 'Supabase Sample Employee 02', bSeesOwn.error || JSON.stringify(bSeesOwn.rows));
}

// ===== Scenario 6: session-less update (auth.uid() IS NULL) leaves audit fields unchanged =====
{
  const { db, empA, tea } = await freshDb();
  const insId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  // first, a real authenticated update so the row HAS a prior stamp
  await as(db, ADMIN, `UPDATE public.snack_records SET quantity=2 WHERE id=${insId}`);
  const stamped = (await db.query(`SELECT updated_by_user_id, updated_at FROM public.snack_records WHERE id=${insId}`)).rows[0];
  // now a raw, session-less update (as postgres superuser, no SET ROLE / no jwt claim -> auth.uid() IS NULL)
  await db.exec(`UPDATE public.snack_records SET quantity=9 WHERE id=${insId}`);
  const after = (await db.query(`SELECT quantity, updated_by_user_id, updated_at FROM public.snack_records WHERE id=${insId}`)).rows[0];
  ok('Scenario 6: session-less update changes the data but leaves updated_by_user_id/updated_at exactly as they were',
    after.quantity === 9 && after.updated_by_user_id === stamped.updated_by_user_id && String(after.updated_at) === String(stamped.updated_at),
    JSON.stringify({ stamped, after }));
  // fresh record, never updated, edited once with no session at all -> must stay NULL (not falsely "stamped" with a timestamp and no name)
  const insId2 = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  await db.exec(`UPDATE public.snack_records SET quantity=2 WHERE id=${insId2}`);
  const never = (await db.query(`SELECT updated_by_user_id, updated_at FROM public.snack_records WHERE id=${insId2}`)).rows[0];
  ok('Scenario 6b: session-less update on a never-updated row still reports "not updated" (both NULL)', never.updated_by_user_id === null && never.updated_at === null, JSON.stringify(never));
}

// ===== Scenario 7: existing UPDATE guard restrictions still work exactly as before =====
{
  const { db, empA, empB, tea } = await freshDb();
  const bisId = (await db.query(`SELECT id FROM public.snacks WHERE name='Supabase Test Biscuit'`)).rows[0].id;
  await db.exec(`UPDATE public.snacks SET unit_price = 25 WHERE id = ${bisId}`);
  const chipsId = (await db.query(`SELECT id FROM public.snacks WHERE name='Supabase Sample Chips'`)).rows[0].id;
  await db.exec(`UPDATE public.snacks SET active = FALSE WHERE id = ${chipsId}`);
  const insId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},2,'MORNING') RETURNING id, taken_at`)).rows[0].id;
  const originalTakenAt = new Date((await db.query(`SELECT taken_at FROM public.snack_records WHERE id=${insId}`)).rows[0].taken_at).getTime();
  const spoof = await as(db, A, `UPDATE public.snack_records SET quantity=4, employee_id=${empB}, break_type='EVENING', taken_at='2020-01-01T00:00:00Z' WHERE id=${insId} RETURNING employee_id, break_type, taken_at`);
  ok('Guard: USER cannot reassign employee_id/break_type/taken_at via update (locked to OLD values)', !spoof.error && String(spoof.rows[0].employee_id) === String(empA) && spoof.rows[0].break_type === 'MORNING' && new Date(spoof.rows[0].taken_at).getTime() === originalTakenAt, spoof.error || JSON.stringify({ spoof: spoof.rows, originalTakenAt }));
  const reprice = await as(db, A, `UPDATE public.snack_records SET snack_id=${bisId} WHERE id=${insId} RETURNING unit_price`);
  ok('Guard: snack change re-snapshots price server-side (10 -> 25), unchanged behavior', !reprice.error && Number(reprice.rows[0].unit_price) === 25, reprice.error || JSON.stringify(reprice.rows));
  const inactive = await as(db, A, `UPDATE public.snack_records SET snack_id=${chipsId} WHERE id=${insId}`);
  ok('Guard: USER still cannot switch to an inactive snack', !!inactive.error, inactive.error);
  const zero = await as(db, A, `UPDATE public.snack_records SET quantity=0 WHERE id=${insId}`);
  ok('Guard: USER still cannot set quantity below 1', !!zero.error, zero.error);
  const otherB = await as(db, A, `UPDATE public.snack_records SET quantity=1 WHERE employee_id=${empB}`);
  ok('Guard: RLS still blocks USER from touching another employee\'s row (0 rows affected)', !otherB.error && otherB.affected === 0, otherB.error || `${otherB.affected} rows`);
  const adminFree = await as(db, ADMIN, `UPDATE public.snack_records SET employee_id=${empB}, break_type='EVENING' WHERE id=${insId} RETURNING employee_id, break_type`);
  ok('Guard: ADMIN is still completely unrestricted by the guard body (can reassign employee_id/break_type)', !adminFree.error && String(adminFree.rows[0].employee_id) === String(empB) && adminFree.rows[0].break_type === 'EVENING', adminFree.error || JSON.stringify(adminFree.rows));
}

// ===== Scenario 8: rollback restores the original trigger and removes only the new objects =====
{
  const { db, empA, tea } = await freshDb();
  const before = await counts(db);
  await db.exec(lubRollback);
  const after = await counts(db);
  ok('Rollback: no employee/snack/record rows lost or added', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
  const cols = (await db.query(`SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='public' AND table_name='snack_records' AND column_name IN ('updated_by_user_id','updated_at')`)).rows[0].n;
  ok('Rollback: both new columns are gone', cols === 0, String(cols));
  const fnGone = (await db.query(`SELECT to_regprocedure('public.snack_records_updater_labels()') f`)).rows[0].f === null;
  ok('Rollback: snack_records_updater_labels() function is removed', fnGone);
  // Original guard logic (pre-this-migration) must still work after rollback
  const insId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},2,'MORNING') RETURNING id`)).rows[0].id;
  const originalTakenAt2 = new Date((await db.query(`SELECT taken_at FROM public.snack_records WHERE id=${insId}`)).rows[0].taken_at).getTime();
  const upd = await as(db, A, `UPDATE public.snack_records SET quantity=3, employee_id=999, taken_at='2020-01-01T00:00:00Z' WHERE id=${insId} RETURNING quantity, employee_id, taken_at`);
  ok('Rollback: original UPDATE guard (locks employee_id/taken_at for USER) still works exactly as before this feature', !upd.error && upd.rows[0].quantity === 3 && String(upd.rows[0].employee_id) === String(empA) && new Date(upd.rows[0].taken_at).getTime() === originalTakenAt2, upd.error || JSON.stringify({ upd: upd.rows, originalTakenAt2 }));
  // re-apply to confirm the migration is still re-runnable after a rollback
  await db.exec(lubMigration);
  const reInsId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  const reUpd = await as(db, A, `UPDATE public.snack_records SET quantity=2 WHERE id=${reInsId} RETURNING updated_by_user_id`);
  ok('Migration re-applies cleanly after its own rollback', !reUpd.error && reUpd.rows[0].updated_by_user_id === A, reUpd.error || JSON.stringify(reUpd.rows));
}

console.log(results.join('\n'));
console.log(`\n${pass} passed, ${fail} failed (LOCAL PGlite simulation, not live Supabase)`);
process.exit(fail ? 1 : 0);
