-- Removes the cooldown lock added in 2026-12-08-snack-limits.sql: an admin may now change the daily snack
-- limit at any time. Safe to re-run. Run AFTER 2026-12-08-snack-limits.sql.
--   * snack_limit_insert_guard() still stamps created_at/created_by and defaults effective_from, but no longer
--     looks at the previous row or raises an exception -- INSERT stays admin-only via RLS, just unlocked in time.
--   * cooldown_days becomes optional (nullable): old rows keep their historical value for reference; new rows
--     from the frontend no longer send one.
BEGIN;

CREATE OR REPLACE FUNCTION public.snack_limit_insert_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.created_at := now();
  NEW.created_by := auth.uid();
  IF NEW.effective_from IS NULL THEN
    NEW.effective_from := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snack_limit_insert_guard() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.snack_limits ALTER COLUMN cooldown_days DROP NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
