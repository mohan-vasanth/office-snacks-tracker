-- Undo for 2026-12-18-push-notifications.sql. WARNING: this deletes all stored push subscriptions
-- and every reminder/delivery log row. No other table (employees, snacks, snack_records, holidays,
-- etc.) is touched. The Vault secret 'cron_secret' (if you created one) is NOT removed by this
-- script -- remove it yourself in the SQL Editor if you no longer need it:
--   select vault.delete_secret(id) from vault.secrets where name = 'cron_secret';
BEGIN;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'send-snack-reminders';

DROP TABLE IF EXISTS public.push_delivery_attempts;
DROP TABLE IF EXISTS public.reminder_log;
DROP TABLE IF EXISTS public.push_subscriptions;

NOTIFY pgrst, 'reload schema';
COMMIT;
