-- Undo for 2026-12-14-snack-records-shared-count.sql. WARNING: this permanently discards any recorded
-- shared_count values (they revert to the implicit "not shared" behavior). No rows are deleted.
BEGIN;
ALTER TABLE public.snack_records DROP CONSTRAINT IF EXISTS chk_records_shared_count;
ALTER TABLE public.snack_records DROP COLUMN IF EXISTS shared_count;
NOTIFY pgrst, 'reload schema';
COMMIT;
