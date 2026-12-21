-- Undo for 2026-12-22-snack-records-created-by.sql. WARNING: this permanently discards any
-- recorded created_by_user_id / created_at values. No rows are deleted. Restores the INSERT guard
-- trigger function and snack_records_updater_labels() to their prior (2026-12-21-snack-records-
-- last-updated-by.sql) definitions.
BEGIN;

CREATE OR REPLACE FUNCTION public.snack_record_user_guard()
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
  SELECT snack.active, snack.unit_price INTO snack_active, snack_price
  FROM public.snacks AS snack WHERE snack.id = NEW.snack_id;
  IF snack_active IS NOT TRUE THEN
    RAISE EXCEPTION 'This snack is not available.' USING ERRCODE = '42501';
  END IF;
  NEW.unit_price := snack_price;
  NEW.taken_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snack_record_user_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_snack_record_user_guard ON public.snack_records;
CREATE TRIGGER trg_snack_record_user_guard BEFORE INSERT ON public.snack_records
  FOR EACH ROW EXECUTE FUNCTION public.snack_record_user_guard();

DROP FUNCTION IF EXISTS public.snack_records_updater_labels();
CREATE FUNCTION public.snack_records_updater_labels()
RETURNS TABLE(id BIGINT, updated_by_label TEXT, updated_at TIMESTAMPTZ)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = ''
AS $$
  SELECT sr.id,
    CASE WHEN up.role = 'admin' THEN au.email ELSE e.name END AS updated_by_label,
    sr.updated_at
  FROM public.snack_records AS sr
  LEFT JOIN public.user_profiles AS up ON up.user_id = sr.updated_by_user_id
  LEFT JOIN public.employees AS e ON e.id = up.employee_id
  LEFT JOIN auth.users AS au ON au.id = up.user_id
  WHERE sr.updated_by_user_id IS NOT NULL
    AND (public.current_office_role() = 'admin' OR sr.employee_id = public.current_office_employee_id());
$$;
REVOKE ALL ON FUNCTION public.snack_records_updater_labels() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.snack_records_updater_labels() TO authenticated;

ALTER TABLE public.snack_records
  DROP COLUMN IF EXISTS created_by_user_id,
  DROP COLUMN IF EXISTS created_at;

NOTIFY pgrst, 'reload schema';

COMMIT;
