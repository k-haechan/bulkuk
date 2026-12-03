-- ============================================================================
-- Bulkuk (벌컥) M1 Core Database Schema
-- Source of Truth: docs/milestones/m1/trd.md & docs/adr/0010-m1-영업일-급여-쓰기-권한.md
-- ============================================================================

-- 1. Common Enum Types (11)
CREATE TYPE public.user_role AS ENUM ('OWNER', 'MANAGER', 'CREW');
CREATE TYPE public.pay_type AS ENUM ('HOURLY', 'MONTHLY');
CREATE TYPE public.shift_request_status AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE public.operation_status AS ENUM ('OPENED', 'CLOSED');
CREATE TYPE public.attendance_status AS ENUM ('NORMAL', 'ADJUSTED');
CREATE TYPE public.inquiry_category AS ENUM ('BUG', 'FEATURE', 'HOWTO', 'URGENT');
CREATE TYPE public.inquiry_status AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED');
CREATE TYPE public.recipe_category AS ENUM ('DRINK', 'FOOD');
CREATE TYPE public.manual_phase AS ENUM ('OPEN', 'CLOSE');
CREATE TYPE public.supply_urgency AS ENUM ('NORMAL', 'URGENT');
CREATE TYPE public.supply_request_status AS ENUM ('NEEDED', 'PURCHASED');

-- 2. Common Utility Functions
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.kst_business_date(p_ts timestamptz)
RETURNS date
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT ((p_ts AT TIME ZONE 'Asia/Seoul') - interval '6 hours')::date;
$$;

-- 3. Core Tables (14)

-- 3.1 stores
CREATE TABLE public.stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  allowed_radius_m integer NOT NULL DEFAULT 40
    CHECK (allowed_radius_m BETWEEN 30 AND 50),
  timezone text NOT NULL DEFAULT 'Asia/Seoul',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3.2 profiles (Public store member identity, 0% PII)
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  auth_user_id uuid NULL UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 20),
  role public.user_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_profiles_id_store UNIQUE (id, store_id)
);

CREATE INDEX idx_profiles_store_active ON public.profiles (store_id, is_active, role);

-- 3.3 employee_pay_profiles (1:1 employment period & PII, isolated from profiles)
CREATE TABLE public.employee_pay_profiles (
  profile_id uuid PRIMARY KEY,
  store_id uuid NOT NULL,
  employment_started_on date NOT NULL,
  employment_ended_on date NULL,
  phone text NULL,
  bank_account text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_employee_pay_profiles_profile
    FOREIGN KEY (profile_id, store_id)
    REFERENCES public.profiles(id, store_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_employee_pay_profiles_id_store UNIQUE (profile_id, store_id),
  CONSTRAINT chk_employment_period
    CHECK (employment_ended_on IS NULL OR employment_ended_on >= employment_started_on)
);

CREATE INDEX idx_employee_pay_profiles_store ON public.employee_pay_profiles (store_id);

-- 3.4 employee_pay_terms (Effective-dated pay terms; MANAGER/CREW only, OWNER excluded)
CREATE TABLE public.employee_pay_terms (
  profile_id uuid NOT NULL,
  store_id uuid NOT NULL,
  effective_from date NOT NULL,
  pay_type public.pay_type NOT NULL,
  hourly_wage integer NULL,
  monthly_salary integer NULL,
  rounding_unit integer NOT NULL DEFAULT 10 CHECK (rounding_unit IN (1, 10)),
  default_break_minutes integer NOT NULL DEFAULT 0 CHECK (default_break_minutes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, effective_from),
  CONSTRAINT fk_employee_pay_terms_pay_profile
    FOREIGN KEY (profile_id, store_id)
    REFERENCES public.employee_pay_profiles(profile_id, store_id)
    ON DELETE CASCADE,
  CONSTRAINT chk_employee_pay_terms_values CHECK (
    (
      pay_type = 'HOURLY'
      AND hourly_wage IS NOT NULL
      AND hourly_wage > 0
      AND monthly_salary IS NULL
    )
    OR (
      pay_type = 'MONTHLY'
      AND monthly_salary IS NOT NULL
      AND monthly_salary > 0
      AND hourly_wage IS NULL
      AND default_break_minutes = 0
    )
  )
);

CREATE INDEX idx_employee_pay_terms_store_profile
  ON public.employee_pay_terms (store_id, profile_id, effective_from DESC);

-- 3.5 invite_codes (6-char single-use onboarding codes, supports Day-0 OWNER bootstrap)
CREATE TABLE public.invite_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  code char(6) NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz NULL,
  created_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_invite_codes_profile_store
    FOREIGN KEY (profile_id, store_id)
    REFERENCES public.profiles(id, store_id)
    ON DELETE RESTRICT
);

CREATE INDEX idx_invite_codes_store_profile ON public.invite_codes (store_id, profile_id);

-- 3.6 shifts (Schedule, open-duty assignment, absence, substitute/time change workflow)
CREATE TABLE public.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  original_profile_id uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  business_date date NOT NULL,
  scheduled_start_at timestamptz NOT NULL,
  scheduled_end_at timestamptz NOT NULL,
  is_open_shift boolean NOT NULL DEFAULT false,
  is_absent boolean NOT NULL DEFAULT false,
  absent_note text NULL,
  request_status public.shift_request_status NOT NULL DEFAULT 'NONE',
  requested_substitute_id uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  requested_start_at timestamptz NULL,
  requested_end_at timestamptz NULL,
  request_note text NULL,
  reviewed_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reviewed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_shifts_profile_store
    FOREIGN KEY (profile_id, store_id)
    REFERENCES public.profiles(id, store_id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_shifts_schedule_order
    CHECK (scheduled_end_at > scheduled_start_at),
  CONSTRAINT chk_shifts_requested_order
    CHECK (
      requested_start_at IS NULL
      OR requested_end_at IS NULL
      OR requested_end_at > requested_start_at
    )
);

CREATE INDEX idx_shifts_store_date ON public.shifts (store_id, business_date, profile_id);
CREATE INDEX idx_shifts_store_request_status ON public.shifts (store_id, request_status, business_date);

-- 3.7 daily_operations (Single open/close master per business_date)
CREATE TABLE public.daily_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  business_date date NOT NULL,
  status public.operation_status NOT NULL DEFAULT 'OPENED',
  opened_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  opened_at timestamptz NOT NULL DEFAULT now(),
  prev_handover_confirmed_at timestamptz NOT NULL,
  open_checklist_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(open_checklist_snapshot) = 'array'),
  attendance_confirmed_at timestamptz NULL,
  close_checklist_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(close_checklist_snapshot) = 'array'),
  closing_handover_memo text NULL,
  no_handover_issue boolean NOT NULL DEFAULT false,
  closed_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  closed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_daily_operations_store_date UNIQUE (store_id, business_date)
);

CREATE UNIQUE INDEX uq_daily_operations_single_open
  ON public.daily_operations (store_id)
  WHERE status = 'OPENED';

-- 3.8 attendance_logs (GPS attendance & admin adjustment audit log)
CREATE TABLE public.attendance_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  business_date date NOT NULL,
  operation_id uuid NULL REFERENCES public.daily_operations(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  clock_in_at timestamptz NULL,
  clock_in_lat double precision NULL,
  clock_in_lng double precision NULL,
  clock_in_distance_m double precision NULL,
  clock_out_at timestamptz NULL,
  clock_out_lat double precision NULL,
  clock_out_lng double precision NULL,
  clock_out_distance_m double precision NULL,
  break_minutes integer NULL CHECK (break_minutes IS NULL OR break_minutes >= 0),
  no_open_resolution text NULL
    CHECK (no_open_resolution IS NULL OR no_open_resolution IN ('WORKED', 'VOID')),
  status public.attendance_status NOT NULL DEFAULT 'NORMAL',
  adjusted_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  adjusted_at timestamptz NULL,
  adjustment_reason text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_attendance_store_date_profile UNIQUE (store_id, business_date, profile_id),
  CONSTRAINT fk_attendance_profile_store
    FOREIGN KEY (profile_id, store_id)
    REFERENCES public.profiles(id, store_id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_attendance_clock_order
    CHECK (clock_out_at IS NULL OR (clock_in_at IS NOT NULL AND clock_out_at > clock_in_at)),
  CONSTRAINT chk_attendance_break_le_elapsed
    CHECK (
      break_minutes IS NULL
      OR clock_in_at IS NULL
      OR clock_out_at IS NULL
      OR (break_minutes * 60) <= EXTRACT(EPOCH FROM (clock_out_at - clock_in_at))
    ),
  CONSTRAINT chk_attendance_no_open_null_op
    CHECK (no_open_resolution IS NULL OR operation_id IS NULL)
);

CREATE UNIQUE INDEX uq_attendance_single_unclosed
  ON public.attendance_logs (store_id, profile_id)
  WHERE clock_in_at IS NOT NULL
    AND clock_out_at IS NULL
    AND COALESCE(no_open_resolution, '') <> 'VOID';

CREATE INDEX idx_attendance_store_operation ON public.attendance_logs (store_id, operation_id);
CREATE INDEX idx_attendance_store_date ON public.attendance_logs (store_id, business_date);

-- 3.9 payroll_runs (Monthly settlement lock per store)
CREATE TABLE public.payroll_runs (
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  year_month char(7) NOT NULL CHECK (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  confirmed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, year_month)
);

-- 3.10 payroll_snapshots (Immutable monthly payroll snapshots)
CREATE TABLE public.payroll_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  year_month char(7) NOT NULL CHECK (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  pay_type_snapshot public.pay_type NOT NULL,
  total_work_minutes integer NOT NULL CHECK (total_work_minutes >= 0),
  rounding_unit_snapshot integer NULL
    CHECK (rounding_unit_snapshot IS NULL OR rounding_unit_snapshot IN (1, 10)),
  monthly_salary_snapshot integer NOT NULL DEFAULT 0 CHECK (monthly_salary_snapshot >= 0),
  base_pay integer NOT NULL CHECK (base_pay >= 0),
  allowances_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  adjustment_amount integer NOT NULL DEFAULT 0,
  adjustment_note text NULL,
  total_pay integer NOT NULL CHECK (total_pay >= 0),
  adjusted_count integer NOT NULL DEFAULT 0 CHECK (adjusted_count >= 0),
  confirmed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_payroll_snapshots_store_profile_month
    UNIQUE (store_id, profile_id, year_month),
  CONSTRAINT fk_payroll_snapshots_run
    FOREIGN KEY (store_id, year_month)
    REFERENCES public.payroll_runs(store_id, year_month)
    ON DELETE RESTRICT
);

CREATE INDEX idx_payroll_snapshots_store_month
  ON public.payroll_snapshots (store_id, year_month);

-- 3.11 support_inquiries
CREATE TABLE public.support_inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  category public.inquiry_category NOT NULL,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  description text NOT NULL CHECK (char_length(trim(description)) > 0),
  screenshot_path text NULL,
  device_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  status public.inquiry_status NOT NULL DEFAULT 'OPEN',
  resolution_note text NULL,
  resolved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_support_inquiries_store_status
  ON public.support_inquiries (store_id, status, created_at DESC);

-- 3.12 recipes (Drink pouring & food recipe book)
CREATE TABLE public.recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  category public.recipe_category NOT NULL,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 60),
  image_path text NULL,
  ingredients jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(ingredients) = 'array'),
  description text NOT NULL CHECK (char_length(trim(description)) BETWEEN 1 AND 1500),
  display_order integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_recipes_store_category
  ON public.recipes (store_id, category, display_order, name);

-- 3.13 operation_manuals (Open/Close checklists & reference photos)
CREATE TABLE public.operation_manuals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  phase public.manual_phase NOT NULL,
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 80),
  description text NULL,
  image_path text NULL,
  is_required boolean NOT NULL DEFAULT false,
  display_order integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_operation_manuals_store_phase
  ON public.operation_manuals (store_id, phase, display_order);

-- 3.14 supply_requests (Store needed supplies board)
CREATE TABLE public.supply_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  item_name text NOT NULL CHECK (char_length(trim(item_name)) BETWEEN 1 AND 60),
  quantity_note text NULL CHECK (quantity_note IS NULL OR char_length(quantity_note) <= 80),
  urgency public.supply_urgency NOT NULL DEFAULT 'NORMAL',
  status public.supply_request_status NOT NULL DEFAULT 'NEEDED',
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  purchased_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  purchased_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_supply_requests_store_status
  ON public.supply_requests (store_id, status, urgency DESC, created_at DESC);

-- 4. updated_at Triggers on all tables with updated_at
CREATE TRIGGER trg_stores_updated_at
  BEFORE UPDATE ON public.stores FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_employee_pay_profiles_updated_at
  BEFORE UPDATE ON public.employee_pay_profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_employee_pay_terms_updated_at
  BEFORE UPDATE ON public.employee_pay_terms FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_shifts_updated_at
  BEFORE UPDATE ON public.shifts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_daily_operations_updated_at
  BEFORE UPDATE ON public.daily_operations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_attendance_logs_updated_at
  BEFORE UPDATE ON public.attendance_logs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_support_inquiries_updated_at
  BEFORE UPDATE ON public.support_inquiries FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_recipes_updated_at
  BEFORE UPDATE ON public.recipes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_operation_manuals_updated_at
  BEFORE UPDATE ON public.operation_manuals FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_supply_requests_updated_at
  BEFORE UPDATE ON public.supply_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
