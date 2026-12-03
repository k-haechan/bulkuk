-- ============================================================================
-- Bulkuk (벌컥) M1 RLS Helpers, Table RLS Policies, DML Revocations & Storage RLS
-- Source of Truth: docs/milestones/m1/trd.md Section 1.3 & Section 2
-- ============================================================================

-- 1. SECURITY DEFINER RLS Helper Functions (Infinite recursion 42P17 guard + resigned block)
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT p.id
  FROM public.profiles AS p
  WHERE p.auth_user_id = auth.uid()
    AND p.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_store_id()
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT p.store_id
  FROM public.profiles AS p
  WHERE p.auth_user_id = auth.uid()
    AND p.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT p.role
  FROM public.profiles AS p
  WHERE p.auth_user_id = auth.uid()
    AND p.is_active = true
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_store_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_profile_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_store_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

-- 2. Enable RLS on all 14 M1 tables
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_pay_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_pay_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_manuals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supply_requests ENABLE ROW LEVEL SECURITY;

-- 3. Revoke direct session DML on server-only write tables (9 core tables)
--    All mutations on these tables must go through server-side (service_role) or scoped RPCs.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.profiles FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.employee_pay_profiles FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.employee_pay_terms FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.invite_codes FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.shifts FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.daily_operations FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.attendance_logs FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payroll_runs FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payroll_snapshots FROM anon, authenticated;

-- Also block anon from reading/writing any domain table
REVOKE ALL ON public.stores, public.profiles, public.employee_pay_profiles,
  public.employee_pay_terms, public.invite_codes, public.shifts,
  public.daily_operations, public.attendance_logs, public.payroll_runs,
  public.payroll_snapshots, public.support_inquiries, public.recipes,
  public.operation_manuals, public.supply_requests
FROM anon;

-- 4. Table RLS Policies (Section 2.2 Matrix)

-- 4.1 stores: All active members SELECT; OWNER UPDATE
CREATE POLICY stores_select_same_store
  ON public.stores FOR SELECT TO authenticated
  USING (id = public.current_store_id());

CREATE POLICY stores_update_owner
  ON public.stores FOR UPDATE TO authenticated
  USING (
    id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  )
  WITH CHECK (
    id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  );

-- 4.2 profiles: All active members SELECT same store (0% PII; writes via service_role RPC)
CREATE POLICY profiles_select_same_store
  ON public.profiles FOR SELECT TO authenticated
  USING (store_id = public.current_store_id());

-- 4.3 employee_pay_profiles: OWNER all same store, MANAGER/CREW self only (writes via service_role RPC)
CREATE POLICY employee_pay_profiles_select
  ON public.employee_pay_profiles FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      public.current_user_role() = 'OWNER'
      OR profile_id = public.current_profile_id()
    )
  );

-- 4.4 employee_pay_terms: OWNER all same store, MANAGER/CREW self only (writes via service_role RPC)
CREATE POLICY employee_pay_terms_select
  ON public.employee_pay_terms FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      public.current_user_role() = 'OWNER'
      OR profile_id = public.current_profile_id()
    )
  );

-- 4.5 invite_codes: OWNER SELECT same store (issuance/reissue/expiry via service_role RPC; redeem via redeem_invite_code)
CREATE POLICY invite_codes_select_owner
  ON public.invite_codes FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  );

-- 4.6 shifts: OWNER/MANAGER SELECT same store, CREW SELECT self only
CREATE POLICY shifts_select
  ON public.shifts FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      public.current_user_role() IN ('OWNER', 'MANAGER')
      OR profile_id = public.current_profile_id()
    )
  );

-- 4.7 daily_operations:
--     OWNER/MANAGER SELECT same store;
--     CREW SELECT only when assigned as today's open-duty shift (is_open_shift = true):
--       can read that business_date's OPENED row AND the immediately preceding CLOSED row's handover.
--     Uses a SECURITY DEFINER helper to avoid self-referencing RLS recursion (42P17).
CREATE OR REPLACE FUNCTION public.can_crew_read_operation(
  p_store_id uuid,
  p_business_date date,
  p_status public.operation_status
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.shifts AS s
    WHERE s.store_id = p_store_id
      AND s.profile_id = public.current_profile_id()
      AND s.is_open_shift = true
      AND s.is_absent = false
      AND (
        (p_business_date = s.business_date AND p_status = 'OPENED')
        OR (
          p_status = 'CLOSED'
          AND p_business_date = (
            SELECT MAX(prev_op.business_date)
            FROM public.daily_operations AS prev_op
            WHERE prev_op.store_id = s.store_id
              AND prev_op.status = 'CLOSED'
              AND prev_op.business_date < s.business_date
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_crew_read_operation(uuid, date, public.operation_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_crew_read_operation(uuid, date, public.operation_status) TO authenticated;

CREATE POLICY daily_operations_select
  ON public.daily_operations FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      public.current_user_role() IN ('OWNER', 'MANAGER')
      OR (
        public.current_user_role() = 'CREW'
        AND public.can_crew_read_operation(store_id, business_date, status)
      )
    )
  );

-- 4.8 attendance_logs: OWNER/MANAGER SELECT same store, CREW SELECT self only
CREATE POLICY attendance_logs_select
  ON public.attendance_logs FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      public.current_user_role() IN ('OWNER', 'MANAGER')
      OR profile_id = public.current_profile_id()
    )
  );

-- 4.9 payroll_runs: OWNER SELECT same store only
CREATE POLICY payroll_runs_select_owner
  ON public.payroll_runs FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  );

-- 4.10 payroll_snapshots: OWNER SELECT same store, MANAGER/CREW SELECT self only
CREATE POLICY payroll_snapshots_select
  ON public.payroll_snapshots FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      public.current_user_role() = 'OWNER'
      OR profile_id = public.current_profile_id()
    )
  );

-- 4.11 support_inquiries:
--      OWNER: SELECT / INSERT / UPDATE same store
--      MANAGER / CREW: SELECT self / INSERT self
CREATE POLICY support_inquiries_select
  ON public.support_inquiries FOR SELECT TO authenticated
  USING (
    store_id = public.current_store_id()
    AND (
      public.current_user_role() = 'OWNER'
      OR reporter_id = public.current_profile_id()
    )
  );

CREATE POLICY support_inquiries_insert
  ON public.support_inquiries FOR INSERT TO authenticated
  WITH CHECK (
    store_id = public.current_store_id()
    AND reporter_id = public.current_profile_id()
    AND status = 'OPEN'
    AND resolved_at IS NULL
    AND resolution_note IS NULL
  );

CREATE POLICY support_inquiries_update_owner
  ON public.support_inquiries FOR UPDATE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  )
  WITH CHECK (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  );

-- 4.12 recipes: All active members SELECT; OWNER full CRUD
CREATE POLICY recipes_select_same_store
  ON public.recipes FOR SELECT TO authenticated
  USING (store_id = public.current_store_id());

CREATE POLICY recipes_insert_owner
  ON public.recipes FOR INSERT TO authenticated
  WITH CHECK (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
    AND created_by = public.current_profile_id()
    AND updated_by = public.current_profile_id()
  );

CREATE POLICY recipes_update_owner
  ON public.recipes FOR UPDATE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  )
  WITH CHECK (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
    AND updated_by = public.current_profile_id()
  );

CREATE POLICY recipes_delete_owner
  ON public.recipes FOR DELETE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  );

-- 4.13 operation_manuals: All active members SELECT; OWNER full CRUD
CREATE POLICY operation_manuals_select_same_store
  ON public.operation_manuals FOR SELECT TO authenticated
  USING (store_id = public.current_store_id());

CREATE POLICY operation_manuals_insert_owner
  ON public.operation_manuals FOR INSERT TO authenticated
  WITH CHECK (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
    AND created_by = public.current_profile_id()
    AND updated_by = public.current_profile_id()
  );

CREATE POLICY operation_manuals_update_owner
  ON public.operation_manuals FOR UPDATE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  )
  WITH CHECK (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
    AND updated_by = public.current_profile_id()
  );

CREATE POLICY operation_manuals_delete_owner
  ON public.operation_manuals FOR DELETE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  );

-- 4.14 supply_requests:
--      SELECT / INSERT: All active members same store
--      UPDATE: OWNER all; MANAGER all (purchase/reopen/edit);
--              CREW own NEEDED rows only WITH CHECK (status = 'NEEDED' AND purchased_by IS NULL AND purchased_at IS NULL)
--      DELETE: OWNER all; MANAGER/CREW own NEEDED rows only
CREATE POLICY supply_requests_select_same_store
  ON public.supply_requests FOR SELECT TO authenticated
  USING (store_id = public.current_store_id());

CREATE POLICY supply_requests_insert_same_store
  ON public.supply_requests FOR INSERT TO authenticated
  WITH CHECK (
    store_id = public.current_store_id()
    AND requested_by = public.current_profile_id()
    AND status = 'NEEDED'
    AND purchased_by IS NULL
    AND purchased_at IS NULL
  );

CREATE POLICY supply_requests_update_admin
  ON public.supply_requests FOR UPDATE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() IN ('OWNER', 'MANAGER')
  )
  WITH CHECK (
    store_id = public.current_store_id()
    AND public.current_user_role() IN ('OWNER', 'MANAGER')
  );

CREATE POLICY supply_requests_update_crew_own_needed
  ON public.supply_requests FOR UPDATE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'CREW'
    AND requested_by = public.current_profile_id()
    AND status = 'NEEDED'
  )
  WITH CHECK (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'CREW'
    AND requested_by = public.current_profile_id()
    AND status = 'NEEDED'
    AND purchased_by IS NULL
    AND purchased_at IS NULL
  );

CREATE POLICY supply_requests_delete_owner
  ON public.supply_requests FOR DELETE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() = 'OWNER'
  );

CREATE POLICY supply_requests_delete_staff_own_needed
  ON public.supply_requests FOR DELETE TO authenticated
  USING (
    store_id = public.current_store_id()
    AND public.current_user_role() IN ('MANAGER', 'CREW')
    AND requested_by = public.current_profile_id()
    AND status = 'NEEDED'
  );

-- 5. Supabase Storage Private Bucket RLS Policies (Section 1.3)
--    Buckets: inquiry-screenshots, recipe-images, manual-images

-- 5.1 inquiry-screenshots ({store_id}/{reporter_id}/{file_uuid}.{ext})
CREATE POLICY storage_inquiry_screenshots_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'inquiry-screenshots'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND (
      public.current_user_role() = 'OWNER'
      OR (storage.foldername(name))[2] = public.current_profile_id()::text
    )
  );

CREATE POLICY storage_inquiry_screenshots_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'inquiry-screenshots'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND (storage.foldername(name))[2] = public.current_profile_id()::text
  );

-- 5.2 recipe-images ({store_id}/{file_uuid}.{ext})
CREATE POLICY storage_recipe_images_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'recipe-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
  );

CREATE POLICY storage_recipe_images_insert_owner
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'recipe-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  );

CREATE POLICY storage_recipe_images_update_owner
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'recipe-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  )
  WITH CHECK (
    bucket_id = 'recipe-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  );

CREATE POLICY storage_recipe_images_delete_owner
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'recipe-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  );

-- 5.3 manual-images ({store_id}/{file_uuid}.{ext})
CREATE POLICY storage_manual_images_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'manual-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
  );

CREATE POLICY storage_manual_images_insert_owner
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'manual-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  );

CREATE POLICY storage_manual_images_update_owner
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'manual-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  )
  WITH CHECK (
    bucket_id = 'manual-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  );

CREATE POLICY storage_manual_images_delete_owner
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'manual-images'
    AND (storage.foldername(name))[1] = public.current_store_id()::text
    AND public.current_user_role() = 'OWNER'
  );
