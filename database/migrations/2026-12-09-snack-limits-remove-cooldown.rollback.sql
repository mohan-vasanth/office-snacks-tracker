-- Undo for 2026-12-09-snack-limits-remove-cooldown.sql. Restores the cooldown-enforcing trigger and the
-- NOT NULL constraint on cooldown_days. WARNING: the ALTER COLUMN SET NOT NULL fails if any row saved while
-- this migration was live has a null cooldown_days -- backfill those rows with a value first if so.
BEGIN;

ALTER TABLE public.snack_limits ALTER COLUMN cooldown_days SET NOT NULL;

CREATE OR REPLACE FUNCTION public.snack_limit_insert_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  previous RECORD;
  next_eligible DATE;
BEGIN
  NEW.created_at := now();
  NEW.created_by := auth.uid();
  IF NEW.effective_from IS NULL THEN
    NEW.effective_from := today;
  END IF;
  SELECT * INTO previous FROM public.snack_limits ORDER BY effective_from DESC, id DESC LIMIT 1;
  IF FOUND THEN
    next_eligible := previous.effective_from + previous.cooldown_days;
    IF today < next_eligible THEN
      RAISE EXCEPTION 'The snack limit was changed too recently. The next change is allowed on %.', next_eligible
        USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snack_limit_insert_guard() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
