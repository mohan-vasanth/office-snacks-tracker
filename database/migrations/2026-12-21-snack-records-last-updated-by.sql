-- Adds "Last Updated By" / "Last Updated At" tracking to public.snack_records. Safe to re-run.
--   * New columns: updated_by_user_id (UUID, FK -> auth.users, NULL until the row is ever updated)
--     and updated_at (TIMESTAMPTZ, NULL until the row is ever updated). Both stay NULL on INSERT --
--     only an UPDATE stamps them. taken_at keeps its existing meaning ("when the snack was taken")
--     and is untouched by this migration.
--   * Trigger: trg_snack_record_user_update_guard (BEFORE UPDATE) is extended to stamp
--     NEW.updated_by_user_id := auth.uid() and NEW.updated_at := now() for every UPDATE made under
--     an authenticated session (admin or user), in addition to its existing guard logic (which is
--     otherwise byte-for-byte unchanged -- same branch condition, same body). The identity is read
--     from the authenticated session server-side -- it is never taken from client input, so it
--     cannot be spoofed even though snack_records has a table-wide UPDATE grant to authenticated.
--     An UPDATE with no session at all (auth.uid() IS NULL, e.g. a raw service-role/SQL-console
--     edit) leaves both columns untouched, so it is never misreported as "updated by" someone.
--   * A new SECURITY DEFINER function, snack_records_updater_labels(), resolves updated_by_user_id
--     to a display label (the employee's name for a USER, the email for an ADMIN) for exactly the
--     rows the caller is already allowed to see under the existing SELECT RLS guard
--     (office_records_select_guard) -- no new data is exposed beyond what that policy already allows.
--   * No RLS policy changes. No change to INSERT behavior, Date & Time semantics, filters, search,
--     pagination, or the edit request/response shape.

BEGIN;

ALTER TABLE public.snack_records
  ADD COLUMN IF NOT EXISTS updated_by_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NULL;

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
    -- Admin edits and direct DB connections: original guard logic is fully skipped here,
    -- exactly as before this migration. Nothing in this branch changed.
    NULL;
  ELSE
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
  END IF;

  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by_user_id := auth.uid();
    NEW.updated_at := now();
  ELSE
    -- No authenticated session (e.g. a raw service-role/SQL-console update): leave the audit
    -- columns untouched rather than stamping a timestamp with no identifiable updater.
    NEW.updated_by_user_id := OLD.updated_by_user_id;
    NEW.updated_at := OLD.updated_at;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snack_record_user_update_guard() FROM PUBLIC, anon, authenticated;

-- Trigger object itself is unchanged (still BEFORE UPDATE, still fires the same function);
-- re-declared here only so this migration is self-contained and re-runnable on its own.
DROP TRIGGER IF EXISTS trg_snack_record_user_update_guard ON public.snack_records;
CREATE TRIGGER trg_snack_record_user_update_guard BEFORE UPDATE ON public.snack_records
  FOR EACH ROW EXECUTE FUNCTION public.snack_record_user_update_guard();

CREATE OR REPLACE FUNCTION public.snack_records_updater_labels()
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

NOTIFY pgrst, 'reload schema';

-- Verification: this must return exactly two rows (updated_by_user_id, updated_at).
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'snack_records'
  AND column_name IN ('updated_by_user_id', 'updated_at');

COMMIT;
