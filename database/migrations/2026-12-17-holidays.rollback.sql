-- Undo for 2026-12-17-holidays.sql. WARNING: this deletes the whole holidays table and every row
-- in it (including the seeded 2027 list and anything an admin added). No other table is touched.
BEGIN;
DROP TRIGGER IF EXISTS trg_holiday_insert_guard ON public.holidays;
DROP FUNCTION IF EXISTS public.holiday_insert_guard();
DROP TABLE IF EXISTS public.holidays;
NOTIFY pgrst, 'reload schema';
COMMIT;
