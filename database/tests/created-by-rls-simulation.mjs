// LOCAL SIMULATION (PGlite = real Postgres engine, mocked Supabase auth schema/roles).
// This is NOT a live Supabase test -- does not connect to Supabase, applies nothing there.
// Run from the REPO ROOT: node database/tests/created-by-rls-simulation.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const repo = process.cwd();
const newSetup = readFileSync(`${repo}/database/supabase_setup.sql`, 'utf8');
const twoRoleMigration = readFileSync(`${repo}/database/migrations/2026-11-23-two-role-user-management.sql`, 'utf8');
const editMigration = readFileSync(`${repo}/database/migrations/2026-11-24-user-edit-own-snack-record.sql`, 'utf8');
const lubMigration = readFileSync(`${repo}/database/migrations/2026-12-21-snack-records-last-updated-by.sql`, 'utf8');
const lubRollback = readFileSync(`${repo}/database/migrations/2026-12-21-snack-records-last-updated-by.rollback.sql`, 'utf8');
const cbMigration = readFileSync(`${repo}/database/migrations/2026-12-22-snack-records-created-by.sql`, 'utf8');
const cbRollback = readFileSync(`${repo}/database/migrations/2026-12-22-snack-records-created-by.rollback.sql`, 'utf8');

const ADMIN = '00000000-0000-0000-0000-0000000000aa';
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const ADMIN_EMAIL = 'amohan@opalminds.test';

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
  await db.exec(cbMigration);
  await db.exec(`INSERT INTO auth.users (id,email,encrypted_password) VALUES
    ('${ADMIN}','${ADMIN_EMAIL}','h1'),('${A}','a@x.test','h2'),('${B}','b@x.test','h3');`);
  const empA = (await db.query(`SELECT id FROM public.employees WHERE name='Supabase Test Employee'`)).rows[0].id;
  const empB = (await db.query(`SELECT id FROM public.employees WHERE name='Supabase Sample Employee 02'`)).rows[0].id;
  const tea = (await db.query(`SELECT id FROM public.snacks WHERE name='Supabase Test Tea'`)).rows[0].id;
  await db.exec(`UPDATE public.snacks SET unit_price = 10 WHERE id=${tea};
    INSERT INTO public.user_profiles (user_id, role, employee_id) VALUES
      ('${ADMIN}','admin',NULL), ('${A}','user',${empA}), ('${B}','user',${empB});`);
  return { db, empA, empB, tea };
}

// ===== Migration applies cleanly on top of 11-23/11-24/12-21, and is idempotent =====
{
  const { db } = await freshDb();
  ok('Migration applies on top of 11-23/11-24/12-21 migrations', true);
  await db.exec(cbMigration);
  ok('Migration is idempotent (second run succeeds)', true);
  const cols = (await db.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='snack_records' AND column_name IN ('created_by_user_id','created_at')
    ORDER BY column_name`)).rows.map(r => r.column_name);
  ok('Both new columns exist', JSON.stringify(cols) === JSON.stringify(['created_at', 'created_by_user_id']), JSON.stringify(cols));
}

// ===== Scenario 1: Admin creates a record -> "Admin" + admin email, never edited =====
{
  const { db, empA, tea } = await freshDb();
  const ins = await as(db, ADMIN, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id, created_by_user_id, created_at`);
  ok('Scenario 1: ADMIN insert stamps created_by_user_id = admin auth.uid() and a created_at', !ins.error && ins.rows[0].created_by_user_id === ADMIN && ins.rows[0].created_at !== null, ins.error || JSON.stringify(ins.rows));
  const recId = ins.rows[0].id;
  const label = await as(db, ADMIN, `SELECT updated_by_label, updated_by_detail FROM public.snack_records_updater_labels() WHERE id=${recId}`);
  ok('Scenario 1: label falls back to creator -> "Admin" + admin email, before any update', !label.error && label.rows[0].updated_by_label === 'Admin' && label.rows[0].updated_by_detail === ADMIN_EMAIL, label.error || JSON.stringify(label.rows));
  const asEmployee = await as(db, A, `SELECT updated_by_label, updated_by_detail FROM public.snack_records_updater_labels() WHERE id=${recId}`);
  ok('Scenario 1b: the employee that record belongs to also sees "Admin" + email (not an employee name)', !asEmployee.error && asEmployee.rows[0].updated_by_label === 'Admin' && asEmployee.rows[0].updated_by_detail === ADMIN_EMAIL, asEmployee.error || JSON.stringify(asEmployee.rows));
}

// ===== Scenario 2: Employee creates a record -> employee's own name, no email detail, never edited =====
{
  const { db, empA, tea } = await freshDb();
  const ins = await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id, created_by_user_id, created_at`);
  ok('Scenario 2: USER insert stamps created_by_user_id = their own auth.uid() and a created_at', !ins.error && ins.rows[0].created_by_user_id === A && ins.rows[0].created_at !== null, ins.error || JSON.stringify(ins.rows));
  const recId = ins.rows[0].id;
  const label = await as(db, A, `SELECT updated_by_label, updated_by_detail FROM public.snack_records_updater_labels() WHERE id=${recId}`);
  ok('Scenario 2: label falls back to creator -> employee\'s own name, no email detail', !label.error && label.rows[0].updated_by_label === 'Supabase Test Employee' && label.rows[0].updated_by_detail === null, label.error || JSON.stringify(label.rows));
}

// ===== Scenario 3: Admin edits an employee-created record -> latest updater shows "Admin" + email =====
{
  const { db, empA, tea } = await freshDb();
  const recId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  await as(db, ADMIN, `UPDATE public.snack_records SET quantity=5 WHERE id=${recId}`);
  const label = await as(db, A, `SELECT updated_by_label, updated_by_detail FROM public.snack_records_updater_labels() WHERE id=${recId}`);
  ok('Scenario 3: after ADMIN edits an employee-created record, label shows "Admin" + admin email (not the original creator)', !label.error && label.rows[0].updated_by_label === 'Admin' && label.rows[0].updated_by_detail === ADMIN_EMAIL, label.error || JSON.stringify(label.rows));
  const row = (await db.query(`SELECT created_by_user_id FROM public.snack_records WHERE id=${recId}`)).rows[0];
  ok('Scenario 3b: original creator (created_by_user_id) is preserved, not overwritten by the admin edit', row.created_by_user_id === A, JSON.stringify(row));
}

// ===== Scenario 4: Employee edits their own admin-created record -> latest updater shows employee name =====
{
  const { db, empA, tea } = await freshDb();
  const recId = (await as(db, ADMIN, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  await as(db, A, `UPDATE public.snack_records SET quantity=2 WHERE id=${recId}`);
  const label = await as(db, A, `SELECT updated_by_label, updated_by_detail FROM public.snack_records_updater_labels() WHERE id=${recId}`);
  ok('Scenario 4: after the employee edits an admin-created record, label shows the employee\'s name (not Admin)', !label.error && label.rows[0].updated_by_label === 'Supabase Test Employee' && label.rows[0].updated_by_detail === null, label.error || JSON.stringify(label.rows));
  const row = (await db.query(`SELECT created_by_user_id FROM public.snack_records WHERE id=${recId}`)).rows[0];
  ok('Scenario 4b: original creator (ADMIN) is preserved, not overwritten by the employee edit', row.created_by_user_id === ADMIN, JSON.stringify(row));
}

// ===== Scenario 5: existing (legacy, pre-migration) records remain readable and editable =====
{
  const { db, empA, tea } = await freshDb();
  // Simulate a legacy row: inserted with no session at all, so created_by_user_id/created_at stay NULL.
  await db.exec(`INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type,unit_price,taken_at) VALUES (${empA},${tea},1,'MORNING',10,now())`);
  const legacyId = (await db.query(`SELECT id FROM public.snack_records WHERE employee_id=${empA} ORDER BY id DESC LIMIT 1`)).rows[0].id;
  const legacyRow = (await db.query(`SELECT created_by_user_id, created_at FROM public.snack_records WHERE id=${legacyId}`)).rows[0];
  ok('Scenario 5: a legacy/session-less row has NULL created_by_user_id/created_at', legacyRow.created_by_user_id === null && legacyRow.created_at === null, JSON.stringify(legacyRow));
  const legacyLabel = await as(db, A, `SELECT * FROM public.snack_records_updater_labels() WHERE id=${legacyId}`);
  ok('Scenario 5b: legacy row with no determinable creator/updater returns 0 label rows (UI shows "Not updated yet")', !legacyLabel.error && legacyLabel.rows.length === 0, legacyLabel.error || `${legacyLabel.rows.length} rows`);
  const legacyRead = await as(db, A, `SELECT quantity FROM public.snack_records WHERE id=${legacyId}`);
  ok('Scenario 5c: legacy row is still readable by its owning employee', !legacyRead.error && legacyRead.rows.length === 1, legacyRead.error || '');
  const legacyEdit = await as(db, A, `UPDATE public.snack_records SET quantity=9 WHERE id=${legacyId} RETURNING quantity, updated_by_user_id`);
  ok('Scenario 5d: legacy row is still editable, and the edit now stamps updated_by_user_id', !legacyEdit.error && legacyEdit.rows[0].quantity === 9 && legacyEdit.rows[0].updated_by_user_id === A, legacyEdit.error || JSON.stringify(legacyEdit.rows));
  const legacyLabelAfter = await as(db, A, `SELECT updated_by_label FROM public.snack_records_updater_labels() WHERE id=${legacyId}`);
  ok('Scenario 5e: after that edit, the legacy row now shows the editor\'s name (no longer "Not updated yet")', !legacyLabelAfter.error && legacyLabelAfter.rows[0].updated_by_label === 'Supabase Test Employee', legacyLabelAfter.error || JSON.stringify(legacyLabelAfter.rows));
}

// ===== Scenario 6: Employee cannot access another employee's audit identity (creator OR updater) =====
{
  const { db, empA, empB, tea } = await freshDb();
  const recIdB = (await as(db, B, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empB},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  const aSeesB = await as(db, A, `SELECT * FROM public.snack_records_updater_labels() WHERE id=${recIdB}`);
  ok('Scenario 6: Employee A gets zero label rows for Employee B\'s (admin-free, creator-only) record', !aSeesB.error && aSeesB.rows.length === 0, aSeesB.error || `${aSeesB.rows.length} rows`);
  const aDirectRead = await as(db, A, `SELECT * FROM public.snack_records WHERE id=${recIdB}`);
  ok('Scenario 6b: base RLS still blocks A from reading B\'s record directly (not just the label)', aDirectRead.rows.length === 0, `${aDirectRead.rows.length} rows`);
  const recIdAdminForB = (await as(db, ADMIN, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empB},${tea},1,'MORNING') RETURNING id`)).rows[0].id;
  const aSeesAdminForB = await as(db, A, `SELECT * FROM public.snack_records_updater_labels() WHERE id=${recIdAdminForB}`);
  ok('Scenario 6c: Employee A also cannot see the label for an admin-created record belonging to Employee B', !aSeesAdminForB.error && aSeesAdminForB.rows.length === 0, aSeesAdminForB.error || `${aSeesAdminForB.rows.length} rows`);
  const bSeesOwn = await as(db, B, `SELECT updated_by_label FROM public.snack_records_updater_labels() WHERE id=${recIdB}`);
  ok('Scenario 6d: Employee B can see their own creator label (sanity check the row exists)', !bSeesOwn.error && bSeesOwn.rows[0].updated_by_label === 'Supabase Sample Employee 02', bSeesOwn.error || JSON.stringify(bSeesOwn.rows));
}

// ===== Existing UPDATE/INSERT guard logic (unchanged) still works =====
{
  const { db, empA, empB, tea } = await freshDb();
  const chipsId = (await db.query(`SELECT id FROM public.snacks WHERE name='Supabase Sample Chips'`)).rows[0].id;
  await db.exec(`UPDATE public.snacks SET active = FALSE WHERE id = ${chipsId}`);
  const inactiveIns = await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${chipsId},1,'MORNING')`);
  ok('Guard: USER still cannot insert an inactive snack', !!inactiveIns.error, inactiveIns.error);
  const otherEmpIns = await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empB},${tea},1,'MORNING')`);
  ok('Guard: USER still cannot insert a record for another employee', !!otherEmpIns.error, otherEmpIns.error);
  const adminIns = await as(db, ADMIN, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type,unit_price,taken_at) VALUES (${empB},${tea},1,'EVENING',7,'2025-01-01T00:00:00Z') RETURNING unit_price,taken_at`);
  ok('Guard: ADMIN insert still keeps its own price/timestamp (admin branch untouched)', !adminIns.error && Number(adminIns.rows[0].unit_price) === 7 && String(adminIns.rows[0].taken_at).includes('2025'), adminIns.error || JSON.stringify(adminIns.rows));
  const recId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},2,'MORNING') RETURNING id`)).rows[0].id;
  const spoof = await as(db, A, `UPDATE public.snack_records SET employee_id=${empB} WHERE id=${recId} RETURNING employee_id`);
  ok('Guard: USER still cannot reassign employee_id via update', !spoof.error && String(spoof.rows[0].employee_id) === String(empA), spoof.error || JSON.stringify(spoof.rows));
}

// ===== Rollback restores the original (12-21) behavior and removes only the new objects =====
{
  const { db, empA, tea } = await freshDb();
  const before = await counts(db);
  await db.exec(cbRollback);
  const after = await counts(db);
  ok('Rollback: no employee/snack/record rows lost or added', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
  const cols = (await db.query(`SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='public' AND table_name='snack_records' AND column_name IN ('created_by_user_id','created_at')`)).rows[0].n;
  ok('Rollback: both new columns are gone', cols === 0, String(cols));
  const insId = (await as(db, A, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING id, updated_by_user_id, updated_at`)).rows[0];
  ok('Rollback: INSERT no longer stamps created_by (column gone) and still leaves updated_by_user_id/updated_at NULL on insert', insId.updated_by_user_id === null && insId.updated_at === null);
  const label = await as(db, A, `SELECT updated_by_label FROM public.snack_records_updater_labels() WHERE id=${insId.id}`);
  ok('Rollback: snack_records_updater_labels() reverts to 3-column (12-21) behavior -- no label before any update', !label.error && label.rows.length === 0, label.error || `${label.rows.length} rows`);
  await db.exec(cbMigration);
  const reIns = await as(db, ADMIN, `INSERT INTO public.snack_records (employee_id,snack_id,quantity,break_type) VALUES (${empA},${tea},1,'MORNING') RETURNING created_by_user_id`);
  ok('Migration re-applies cleanly after its own rollback', !reIns.error && reIns.rows[0].created_by_user_id === ADMIN, reIns.error || JSON.stringify(reIns.rows));
}

console.log(results.join('\n'));
console.log(`\n${pass} passed, ${fail} failed (LOCAL PGlite simulation, not live Supabase)`);
process.exit(fail ? 1 : 0);
