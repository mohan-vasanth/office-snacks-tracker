-- Undo for 2026-12-08-snack-limits.sql. WARNING: this deletes the snack_limits table, i.e. the whole limit
-- history. employees, snacks and snack_records are NOT touched.
BEGIN;
DROP FUNCTION IF EXISTS public.get_current_snack_limit();
DROP TRIGGER IF EXISTS trg_snack_limit_insert_guard ON public.snack_limits;
DROP FUNCTION IF EXISTS public.snack_limit_insert_guard();
DROP TABLE IF EXISTS public.snack_limits;
NOTIFY pgrst, 'reload schema';
COMMIT;
