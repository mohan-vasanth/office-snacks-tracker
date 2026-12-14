-- Let one snack record be marked as shared by several people, so its cost is split for daily-limit
-- and reporting purposes. Safe to re-run.
--   * New column public.snack_records.shared_count: how many people split this snack (default 1,
--     meaning "not shared"). unit_price keeps its existing meaning (a snapshot of the snack's
--     catalog price when taken) -- shared_count is a separate multiplier recorded alongside it.
--   * The application derives amount = unit_price * quantity / shared_count wherever it reads
--     records (frontend/src/supabaseData.js), so this migration needs no other schema changes.
BEGIN;

ALTER TABLE public.snack_records
  ADD COLUMN IF NOT EXISTS shared_count INT NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_records_shared_count' AND conrelid = 'public.snack_records'::regclass) THEN
    ALTER TABLE public.snack_records ADD CONSTRAINT chk_records_shared_count
      CHECK (shared_count > 0);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

-- Verification: this must return exactly one row.
SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'snack_records' AND column_name = 'shared_count';

COMMIT;
