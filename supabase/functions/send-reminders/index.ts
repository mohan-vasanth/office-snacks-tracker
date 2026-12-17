// Phase 2 snack-entry reminders: the server-side clock. Invoked once a minute by the pg_cron job
// added in database/migrations/2026-12-18-push-notifications.sql (never by a user session), it
// decides who is due a reminder right now and sends real Web Push notifications so they arrive even
// with the employee's tab/browser closed. Runs with the service-role key (never exposed to the
// frontend) but only has the narrow column GRANTs that same migration adds -- see its header.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';
import { BREAK_SCHEDULE, stepDueNow, minutesSinceMidnight, kolkataDay } from './schedule.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, x-cron-secret' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

type BreakType = 'MORNING' | 'EVENING';
// deno-lint-ignore no-explicit-any -- supabase-js's generic client types a column-select as `never`
// without generated Database types; this project has none (see admin-users/index.ts, same pattern).
type Admin = any;

async function sendToEmployee(
  admin: Admin,
  opts: { reminderLogId: number; employeeId: number; day: string; breakType: BreakType; kind: string; message: string },
) {
  const { data: subs, error } = await admin
    .from('push_subscriptions')
    .select('id,endpoint,p256dh,auth')
    .eq('employee_id', opts.employeeId);
  const tag = `snackReminder:${opts.employeeId}:${opts.day}:${opts.breakType}:${opts.kind}`;
  let anySent = false;
  if (!error && subs?.length) {
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ title: 'Office Snacks Tracker', body: opts.message, tag }),
        );
        anySent = true;
        await admin.from('push_delivery_attempts').insert({ reminder_log_id: opts.reminderLogId, subscription_id: sub.id, status: 'sent' });
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        const message = err instanceof Error ? err.message : String(err);
        if (statusCode === 404 || statusCode === 410) {
          // Expired/invalid subscription (browser unsubscribed, device reset, etc.) -- clean it up so
          // future ticks stop trying it; the employee's other devices (if any) are unaffected.
          await admin.from('push_subscriptions').delete().eq('id', sub.id);
          await admin.from('push_delivery_attempts').insert({ reminder_log_id: opts.reminderLogId, subscription_id: null, status: 'invalid_subscription', error: message });
        } else {
          await admin.from('push_delivery_attempts').insert({ reminder_log_id: opts.reminderLogId, subscription_id: sub.id, status: 'failed', error: message });
        }
      }
    }
  }
  const { data: current } = await admin.from('reminder_log').select('attempts').eq('id', opts.reminderLogId).single();
  await admin
    .from('reminder_log')
    .update({ status: anySent ? 'sent' : 'failed', attempts: (current?.attempts ?? 0) + 1, updated_at: new Date().toISOString() })
    .eq('id', opts.reminderLogId);
}

async function processDueStep(admin: Admin, breakType: BreakType, day: string, eligibleEmployeeIds: number[], submitted: Set<string>, isHoliday: boolean, nowMinutes: number) {
  const step = stepDueNow(breakType, nowMinutes);
  if (!step || isHoliday) return;
  for (const employeeId of eligibleEmployeeIds) {
    if (submitted.has(`${employeeId}:${breakType}`)) continue; // already submitted -- cancel remaining reminders for this break
    const { data: inserted, error } = await admin
      .from('reminder_log')
      .insert({ employee_id: employeeId, day, break_type: breakType, kind: step.kind })
      .select('id')
      .single();
    if (error) {
      if (error.code !== '23505') console.error('reminder_log insert failed', error.message); // 23505 = another tick already claimed this exact reminder (idempotency)
      continue;
    }
    await sendToEmployee(admin, { reminderLogId: inserted.id, employeeId, day, breakType, kind: step.kind, message: step.message });
  }
}

async function retryFailed(admin: Admin, day: string) {
  const { data: failedRows } = await admin
    .from('reminder_log')
    .select('id, employee_id, break_type, kind')
    .eq('day', day)
    .eq('status', 'failed')
    .lt('attempts', 3);
  for (const row of failedRows ?? []) {
    const breakType = row.break_type as BreakType;
    const message = BREAK_SCHEDULE[breakType].steps.find((s) => s.kind === row.kind)?.message ?? 'Snack entry reminder.';
    await sendToEmployee(admin, { reminderLogId: row.id, employeeId: row.employee_id, day, breakType, kind: row.kind, message });
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) return json({ error: 'Unauthorized.' }, 401);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY');
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@example.com';
  if (!url || !serviceKey || !vapidPublic || !vapidPrivate) return json({ error: 'Function is not configured.' }, 500);
  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const now = new Date();
  const day = kolkataDay(now);
  const nowMinutes = minutesSinceMidnight(now);

  try {
    const { data: holidayRows } = await admin.from('holidays').select('day').eq('day', day);
    const isHoliday = (holidayRows?.length ?? 0) > 0;

    const { data: profiles } = await admin
      .from('user_profiles')
      .select('employee_id')
      .eq('role', 'user')
      .eq('active', true)
      .eq('must_change_password', false);
    const employeeIds = (profiles ?? []).map((p) => p.employee_id).filter((id): id is number => id != null);
    if (!employeeIds.length) return json({ ok: true, day, nowMinutes, employees: 0 });

    const { data: activeEmployees } = await admin.from('employees').select('id, active').in('id', employeeIds);
    const activeIds = new Set((activeEmployees ?? []).filter((e) => e.active).map((e) => e.id));

    const { data: subRows } = await admin.from('push_subscriptions').select('employee_id').in('employee_id', [...activeIds]);
    const eligibleEmployeeIds = [...new Set((subRows ?? []).map((s) => s.employee_id))];
    if (!eligibleEmployeeIds.length) return json({ ok: true, day, nowMinutes, employees: 0 });

    const dayStart = `${day}T00:00:00+05:30`, dayEnd = `${addDays(day, 1)}T00:00:00+05:30`;
    const { data: records } = await admin
      .from('snack_records')
      .select('employee_id, taken_at, break_type')
      .in('employee_id', eligibleEmployeeIds)
      .gte('taken_at', dayStart)
      .lt('taken_at', dayEnd);
    const { data: noSnacks } = await admin
      .from('no_snack_days')
      .select('employee_id, break_type')
      .in('employee_id', eligibleEmployeeIds)
      .eq('day', day);

    const submitted = new Set<string>();
    for (const r of records ?? []) if (r.break_type) submitted.add(`${r.employee_id}:${r.break_type}`);
    for (const n of noSnacks ?? []) submitted.add(`${n.employee_id}:${n.break_type}`);

    for (const breakType of ['MORNING', 'EVENING'] as BreakType[]) {
      await processDueStep(admin, breakType, day, eligibleEmployeeIds, submitted, isHoliday, nowMinutes);
    }
    await retryFailed(admin, day);

    return json({ ok: true, day, nowMinutes, employees: eligibleEmployeeIds.length, isHoliday });
  } catch (err) {
    console.error('send-reminders failed', err);
    return json({ error: 'Internal error.' }, 500);
  }
});
