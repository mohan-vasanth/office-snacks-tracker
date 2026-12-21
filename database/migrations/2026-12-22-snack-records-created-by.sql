-- Adds "created by" tracking to public.snack_records, so Snack History can show the ORIGINAL
-- creator when a record has never been edited, falling back from the "last updated by" tracking
-- added in 2026-12-21-snack-records-last-updated-by.sql. Safe to re-run.
--   * New columns: created_by_user_id (UUID, FK -> auth.users, NULL for rows created before this
--     migration -- genuinely unknown, so they correctly fall back to "Not updated yet") and
--     created_at (TIMESTAMPTZ, NULL likewise). Both are set exactly once, on INSERT, and are never
--     touched again by later UPDATEs -- the original creator is preserved for the life of the row.
--     taken_at keeps its existing meaning ("when the snack was taken") and is untouched here.
--   * Trigger: trg_snack_record_user_guard (BEFORE INSERT) is extended to stamp
--     NEW.created_by_user_id := auth.uid() and NEW.created_at := now() for every INSERT made under
--     an authenticated session (admin or user), in addition to its existing guard logic (which is
--     otherwise byte-for-byte unchanged -- same branch condition, same body, same admin/user
--     behavior). An INSERT with no session at all (auth.uid() IS NULL, e.g. a raw service-role/
--     SQL-console insert) leaves both columns NULL, for the same reason the UPDATE side does.
--   * snack_records_updater_labels() (SECURITY DEFINER) is replaced (DROP + CREATE, since its
--     result columns change -- CREATE OR REPLACE cannot do that) to resolve the LATEST known actor:
--     COALESCE(updated_by_user_id, created_by_user_id). It now also returns updated_by_detail,
--     populated only for an ADMIN actor (their email); updated_by_label is the literal word 'Admin'
--     for an admin actor, or the employee's name for a USER actor. Same RLS-mirroring predicate as
--     before -- no new data is exposed beyond what office_records_select_guard already allows.
--   * No RLS policy changes. No change to the UPDATE guard, taken_at semantics, filters, search,
--     pagination, or the edit request/response shape.

BEGIN;

ALTER TABLE public.snack_records
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NULL;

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
    -- Admin inserts and direct DB connections: original guard logic is fully skipped here,
    -- exactly as before this migration. Nothing in this branch changed.
    NULL;
  ELSE
    SELECT snack.active, snack.unit_price INTO snack_active, snack_price
    FROM public.snacks AS snack WHERE snack.id = NEW.snack_id;
    IF snack_active IS NOT TRUE THEN
      RAISE EXCEPTION 'This snack is not available.' USING ERRCODE = '42501';
    END IF;
    NEW.unit_price := snack_price;
    NEW.taken_at := now();
  END IF;

  IF auth.uid() IS NOT NULL THEN
    NEW.created_by_user_id := auth.uid();
    NEW.created_at := now();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snack_record_user_guard() FROM PUBLIC, anon, authenticated;

-- Trigger object itself is unchanged (still BEFORE INSERT, still fires the same function);
-- re-declared here only so this migration is self-contained and re-runnable on its own.
DROP TRIGGER IF EXISTS trg_snack_record_user_guard ON public.snack_records;
CREATE TRIGGER trg_snack_record_user_guard BEFORE INSERT ON public.snack_records
  FOR EACH ROW EXECUTE FUNCTION public.snack_record_user_guard();

-- The column set changes (adds updated_by_detail), so CREATE OR REPLACE cannot be used.
DROP FUNCTION IF EXISTS public.snack_records_updater_labels();
CREATE FUNCTION public.snack_records_updater_labels()
RETURNS TABLE(id BIGINT, updated_by_label TEXT, updated_by_detail TEXT, updated_at TIMESTAMPTZ)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = ''
AS $$
  SELECT sr.id,
    CASE WHEN actor.role = 'admin' THEN 'Admin' ELSE actor_emp.name END AS updated_by_label,
    CASE WHEN actor.role = 'admin' THEN actor_user.email ELSE NULL END AS updated_by_detail,
    COALESCE(sr.updated_at, sr.created_at) AS updated_at
  FROM public.snack_records AS sr
  LEFT JOIN public.user_profiles AS actor ON actor.user_id = COALESCE(sr.updated_by_user_id, sr.created_by_user_id)
  LEFT JOIN public.employees AS actor_emp ON actor_emp.id = actor.employee_id
  LEFT JOIN auth.users AS actor_user ON actor_user.id = actor.user_id
  WHERE COALESCE(sr.updated_by_user_id, sr.created_by_user_id) IS NOT NULL
    AND (public.current_office_role() = 'admin' OR sr.employee_id = public.current_office_employee_id());
$$;
REVOKE ALL ON FUNCTION public.snack_records_updater_labels() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.snack_records_updater_labels() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Verification: this must return exactly two rows (created_at, created_by_user_id).
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'snack_records'
  AND column_name IN ('created_by_user_id', 'created_at');

COMMIT;
