-- Undo for 2026-12-21-snack-records-last-updated-by.sql. WARNING: this permanently discards any
-- recorded updated_by_user_id / updated_at values. No rows are deleted. Restores the UPDATE guard
-- trigger function and trigger to their prior (2026-11-24-user-edit-own-snack-record.sql) definition.
BEGIN;

DROP FUNCTION IF EXISTS public.snack_records_updater_labels();

CREATE OR REPLACE FUNCTION public.snack_record_user_update_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  snack_active BOOLEAN;
  snack_price NUMERIC(10,2);
BEGIN
  IF auth.uid() IS NULL OR public.current_office_role() = 'admin' THEN
    RETURN NEW;
  END IF;
  IF NEW.quantity IS NULL OR NEW.quantity < 1 THEN
    RAISE EXCEPTION 'Quantity must be at least 1.' USING ERRCODE = '23514';
  END IF;
  NEW.employee_id := OLD.employee_id;
  NEW.taken_at := OLD.taken_at;
  NEW.break_type := OLD.break_type;
  IF NEW.snack_id IS DISTINCT FROM OLD.snack_id THEN
    SELECT snack.active, snack.unit_price INTO snack_active, snack_price
    FROM public.snacks AS snack WHERE snack.id = NEW.snack_id;
    IF snack_active IS NOT TRUE THEN
      RAISE EXCEPTION 'This snack is not available.' USING ERRCODE = '42501';
    END IF;
    NEW.unit_price := snack_price;
  ELSE
    NEW.unit_price := OLD.unit_price;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snack_record_user_update_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_snack_record_user_update_guard ON public.snack_records;
CREATE TRIGGER trg_snack_record_user_update_guard BEFORE UPDATE ON public.snack_records
  FOR EACH ROW EXECUTE FUNCTION public.snack_record_user_update_guard();

ALTER TABLE public.snack_records
  DROP COLUMN IF EXISTS updated_by_user_id,
  DROP COLUMN IF EXISTS updated_at;

NOTIFY pgrst, 'reload schema';

COMMIT;
