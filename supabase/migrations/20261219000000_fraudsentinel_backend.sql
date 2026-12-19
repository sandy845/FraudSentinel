-- ============================================================================
-- FraudSentinel - Core Backend Schema, RLS Policies, Grants & Scoring Engine
-- Migration: 20261219000000_fraudsentinel_backend.sql
-- Safe to run on top of 20261218000000_fraudsentinel_auth.sql (fully idempotent)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. Extend Existing Auth Tables (profiles & businesses)
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS mobile TEXT,
  ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS alert_email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS alert_sms_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS business_email TEXT,
  ADD COLUMN IF NOT EXISTS contact_person TEXT,
  ADD COLUMN IF NOT EXISTS mobile TEXT,
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS auto_hold_high_risk BOOLEAN NOT NULL DEFAULT TRUE;

-- Update handle_new_user() to populate extended metadata columns safely
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requested_role TEXT;
  assigned_role TEXT;
  user_full_name TEXT;
BEGIN
  -- Read role from raw_user_meta_data; default to 'customer' and never allow 'admin'
  requested_role := LOWER(COALESCE(NEW.raw_user_meta_data->>'role', NEW.raw_user_meta_data->>'account_type', 'customer'));
  assigned_role := CASE
    WHEN requested_role = 'business' THEN 'business'
    ELSE 'customer'
  END;

  user_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), NEW.email);

  INSERT INTO public.profiles (id, email, full_name, role, mobile)
  VALUES (
    NEW.id,
    NEW.email,
    user_full_name,
    assigned_role,
    NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'mobile', '')), '')
  )
  ON CONFLICT (id) DO NOTHING;

  IF assigned_role = 'business' THEN
    INSERT INTO public.businesses (
      owner_id,
      business_name,
      business_email,
      contact_person,
      mobile,
      category,
      address,
      verification_status
    )
    VALUES (
      NEW.id,
      COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'business_name'), ''), 'Pending Business'),
      NEW.email,
      COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'contact_person'), ''), user_full_name),
      NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'mobile', '')), ''),
      COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'business_category'), ''), 'other'),
      COALESCE(TRIM(NEW.raw_user_meta_data->>'business_address'), ''),
      'Pending'
    );
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. Core Fraud-Monitoring Tables
-- ============================================================================

-- Rule-Based Risk Rules
CREATE TABLE IF NOT EXISTS public.risk_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('Low', 'Medium', 'High')),
  threshold_label TEXT NOT NULL,
  threshold_amount NUMERIC(12, 2),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Transactions
CREATE TABLE IF NOT EXISTS public.transactions (
  id TEXT PRIMARY KEY,
  customer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  business_id UUID REFERENCES public.businesses(id) ON DELETE SET NULL,
  merchant TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  payment_method TEXT NOT NULL,
  device_indicator TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Approved', 'Pending', 'Flagged', 'Rejected')),
  risk_score INT NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  risk_level TEXT NOT NULL DEFAULT 'Low' CHECK (risk_level IN ('Low', 'Medium', 'High')),
  indicators JSONB NOT NULL DEFAULT '[]'::jsonb,
  timeline JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Fraud Alerts
CREATE TABLE IF NOT EXISTS public.fraud_alerts (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  business_id UUID REFERENCES public.businesses(id) ON DELETE SET NULL,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('Low', 'Medium', 'High')),
  risk_score INT NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  reason TEXT NOT NULL,
  description TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  investigation_status TEXT NOT NULL DEFAULT 'Open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Investigations
CREATE TABLE IF NOT EXISTS public.investigations (
  id TEXT PRIMARY KEY,
  alert_id TEXT REFERENCES public.fraud_alerts(id) ON DELETE SET NULL,
  transaction_id TEXT REFERENCES public.transactions(id) ON DELETE SET NULL,
  business_id UUID REFERENCES public.businesses(id) ON DELETE SET NULL,
  assigned_investigator TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('Low', 'Medium', 'High')),
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Review', 'Closed')),
  notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  decision_history TEXT NOT NULL DEFAULT 'Pending Analyst Decision',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Customer Complaints / Suspicious Activity Reports
CREATE TABLE IF NOT EXISTS public.complaints (
  id TEXT PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Under Review' CHECK (status IN ('Under Review', 'Resolved', 'Dismissed')),
  resolution_notes TEXT DEFAULT 'Pending review by fraud operations.',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Business Team Members
CREATE TABLE IF NOT EXISTS public.business_team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Business Owner', 'Fraud Analyst', 'Risk Reviewer', 'Compliance Viewer')),
  access_status TEXT NOT NULL DEFAULT 'Invited' CHECK (access_status IN ('Active', 'Invited', 'Revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Login Activity
CREATE TABLE IF NOT EXISTS public.login_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'Unknown',
  status TEXT NOT NULL DEFAULT 'Verified',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed default risk rules
INSERT INTO public.risk_rules (id, name, description, severity, threshold_label, threshold_amount, enabled)
VALUES
  ('RULE-01', 'Unusually High Transaction Amount', 'Flags transactions exceeding $2,000.00 in a single transfer.', 'High', '$2,000.00', 2000.00, TRUE),
  ('RULE-02', 'Rapid Transaction Frequency', 'Flags more than 4 payment attempts within a 10-minute window.', 'High', '4 txns / 10 min', NULL, TRUE),
  ('RULE-03', 'Unusual Device Activity', 'Triggers review when a payment originates from an unrecognized device fingerprint.', 'Medium', 'New Device = Review', NULL, TRUE),
  ('RULE-04', 'Repeated Failed Payment Attempts', 'Flags accounts with 3 or more consecutive failed/flagged payment attempts.', 'Medium', '3 failures', NULL, TRUE),
  ('RULE-05', 'Unusual Transaction Location', 'Flags payments initiated from a mismatched geographic region.', 'High', 'Geo-mismatch', NULL, FALSE)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 3. Helper Functions & Row Level Security (RLS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.get_user_role(uid UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = uid;
$$;

CREATE OR REPLACE FUNCTION public.get_business_verification_status(biz_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT verification_status FROM public.businesses WHERE id = biz_id;
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fraud_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investigations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_activity ENABLE ROW LEVEL SECURITY;

-- PROFILES
DROP POLICY IF EXISTS "Users can select own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users and admins can select profiles" ON public.profiles;
CREATE POLICY "Users and admins can select profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id OR public.is_admin());

DROP POLICY IF EXISTS "Users can update own profile without changing role" ON public.profiles;
CREATE POLICY "Users can update own profile without changing role"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND role = public.get_user_role(auth.uid())
  );

-- BUSINESSES
DROP POLICY IF EXISTS "Business owners can select own business" ON public.businesses;
CREATE POLICY "Business owners can select own business"
  ON public.businesses
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Only admins can approve or reject businesses" ON public.businesses;
CREATE POLICY "Only admins can approve or reject businesses"
  ON public.businesses
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Business owners can update own business settings" ON public.businesses;
CREATE POLICY "Business owners can update own business settings"
  ON public.businesses
  FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (
    owner_id = auth.uid()
    AND verification_status = public.get_business_verification_status(id)
  );

-- AUDIT LOGS (append-only; admins read)
DROP POLICY IF EXISTS "Only admins can read audit logs" ON public.audit_logs;
CREATE POLICY "Only admins can read audit logs"
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Authenticated users can append audit logs" ON public.audit_logs;
CREATE POLICY "Authenticated users can append audit logs"
  ON public.audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (actor_id = auth.uid() OR public.is_admin());

-- RISK RULES
DROP POLICY IF EXISTS "Authenticated users can read risk rules" ON public.risk_rules;
CREATE POLICY "Authenticated users can read risk rules"
  ON public.risk_rules
  FOR SELECT
  TO authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Only admins can manage risk rules" ON public.risk_rules;
CREATE POLICY "Only admins can manage risk rules"
  ON public.risk_rules
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- TRANSACTIONS
DROP POLICY IF EXISTS "Customers and business owners see scoped transactions" ON public.transactions;
CREATE POLICY "Customers and business owners see scoped transactions"
  ON public.transactions
  FOR SELECT
  TO authenticated
  USING (
    customer_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = transactions.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Admins can update transactions" ON public.transactions;
CREATE POLICY "Admins can update transactions"
  ON public.transactions
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- FRAUD ALERTS
DROP POLICY IF EXISTS "Scoped fraud alert visibility" ON public.fraud_alerts;
CREATE POLICY "Scoped fraud alert visibility"
  ON public.fraud_alerts
  FOR SELECT
  TO authenticated
  USING (
    customer_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = fraud_alerts.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Customers, owners, and admins update alerts" ON public.fraud_alerts;
CREATE POLICY "Customers, owners, and admins update alerts"
  ON public.fraud_alerts
  FOR UPDATE
  TO authenticated
  USING (
    customer_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = fraud_alerts.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  )
  WITH CHECK (
    customer_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = fraud_alerts.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

-- INVESTIGATIONS
DROP POLICY IF EXISTS "Business owners and admins see investigations" ON public.investigations;
CREATE POLICY "Business owners and admins see investigations"
  ON public.investigations
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = investigations.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Business owners and admins update investigations" ON public.investigations;
CREATE POLICY "Business owners and admins update investigations"
  ON public.investigations
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = investigations.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = investigations.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

-- COMPLAINTS
DROP POLICY IF EXISTS "Customers view and create own complaints" ON public.complaints;
CREATE POLICY "Customers view and create own complaints"
  ON public.complaints
  FOR SELECT
  TO authenticated
  USING (customer_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Customers insert own complaints" ON public.complaints;
CREATE POLICY "Customers insert own complaints"
  ON public.complaints
  FOR INSERT
  TO authenticated
  WITH CHECK (customer_id = auth.uid());

DROP POLICY IF EXISTS "Admins update complaints" ON public.complaints;
CREATE POLICY "Admins update complaints"
  ON public.complaints
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- BUSINESS TEAM MEMBERS
DROP POLICY IF EXISTS "Business owners and admins manage team members" ON public.business_team_members;
CREATE POLICY "Business owners and admins manage team members"
  ON public.business_team_members
  FOR ALL
  TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = business_team_members.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = business_team_members.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

-- LOGIN ACTIVITY
DROP POLICY IF EXISTS "Users view and record own login activity" ON public.login_activity;
CREATE POLICY "Users view and record own login activity"
  ON public.login_activity
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Users insert own login activity" ON public.login_activity;
CREATE POLICY "Users insert own login activity"
  ON public.login_activity
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 4. Server-Side Transaction Fraud Evaluation RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.evaluate_transaction(
  p_merchant TEXT,
  p_amount NUMERIC,
  p_payment_method TEXT DEFAULT 'Card',
  p_device_indicator TEXT DEFAULT 'Web Session',
  p_geo_mismatch BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_email TEXT;
  v_merchant TEXT := TRIM(COALESCE(p_merchant, ''));
  v_method TEXT := COALESCE(NULLIF(TRIM(p_payment_method), ''), 'Card');
  v_device TEXT := COALESCE(NULLIF(TRIM(p_device_indicator), ''), 'Web Session');
  v_business_id UUID;
  v_rule RECORD;
  v_recent_count INT := 0;
  v_recent_flagged INT := 0;
  v_risk_score INT := 10;
  v_indicators JSONB := '[]'::jsonb;
  v_risk_level TEXT;
  v_status TEXT;
  v_txn_id TEXT;
  v_alert_id TEXT;
  v_inv_id TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_txn public.transactions%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required';
  END IF;

  IF v_merchant = '' OR p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Invalid merchant or amount';
  END IF;

  SELECT email INTO v_user_email FROM public.profiles WHERE id = v_user_id;

  SELECT id INTO v_business_id
  FROM public.businesses
  WHERE LOWER(business_name) = LOWER(v_merchant)
  ORDER BY created_at DESC
  LIMIT 1;

  SELECT COUNT(*) INTO v_recent_count
  FROM public.transactions
  WHERE customer_id = v_user_id
    AND created_at >= v_now - INTERVAL '10 minutes';

  SELECT COUNT(*) INTO v_recent_flagged
  FROM public.transactions
  WHERE customer_id = v_user_id
    AND status IN ('Flagged', 'Rejected')
    AND created_at >= v_now - INTERVAL '24 hours';

  FOR v_rule IN
    SELECT * FROM public.risk_rules WHERE enabled = TRUE
  LOOP
    IF v_rule.id = 'RULE-01' AND v_rule.threshold_amount IS NOT NULL AND p_amount > v_rule.threshold_amount THEN
      v_risk_score := v_risk_score + 55;
      v_indicators := v_indicators || to_jsonb('High amount exceeded (' || v_rule.threshold_label || ')');
    END IF;

    IF v_rule.id = 'RULE-02' AND v_recent_count >= 4 THEN
      v_risk_score := v_risk_score + 35;
      v_indicators := v_indicators || to_jsonb('Rapid transaction frequency (' || v_recent_count || ' recent txns in 10m)');
    END IF;

    IF v_rule.id = 'RULE-03' AND LOWER(v_device) LIKE '%unrecognized%' THEN
      v_risk_score := v_risk_score + 30;
      v_indicators := v_indicators || to_jsonb('Unrecognized device fingerprint');
    END IF;

    IF v_rule.id = 'RULE-04' AND v_recent_flagged >= 3 THEN
      v_risk_score := v_risk_score + 25;
      v_indicators := v_indicators || to_jsonb('Repeated flagged/failed payment attempts');
    END IF;

    IF v_rule.id = 'RULE-05' AND COALESCE(p_geo_mismatch, FALSE) THEN
      v_risk_score := v_risk_score + 25;
      v_indicators := v_indicators || to_jsonb('Geographic location mismatch');
    END IF;
  END LOOP;

  v_risk_score := LEAST(100, v_risk_score);
  v_risk_level := CASE
    WHEN v_risk_score >= 70 THEN 'High'
    WHEN v_risk_score >= 40 THEN 'Medium'
    ELSE 'Low'
  END;
  v_status := CASE
    WHEN v_risk_score >= 70 THEN 'Flagged'
    WHEN v_risk_score >= 40 THEN 'Pending'
    ELSE 'Approved'
  END;

  IF jsonb_array_length(v_indicators) = 0 THEN
    v_indicators := to_jsonb(ARRAY['Passed standard rule checks']);
  END IF;

  v_txn_id := 'TXN-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));

  INSERT INTO public.transactions (
    id, customer_id, business_id, merchant, amount, payment_method, device_indicator,
    status, risk_score, risk_level, indicators, timeline, created_at
  )
  VALUES (
    v_txn_id,
    v_user_id,
    v_business_id,
    v_merchant,
    p_amount,
    v_method,
    v_device,
    v_status,
    v_risk_score,
    v_risk_level,
    v_indicators,
    jsonb_build_array(
      jsonb_build_object('time', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'event', 'Payment submitted to rule engine'),
      jsonb_build_object('time', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'event', 'Evaluated as ' || v_status || ' (Score: ' || v_risk_score || '/100)')
    ),
    v_now
  )
  RETURNING * INTO v_txn;

  IF v_status IN ('Flagged', 'Pending') THEN
    v_alert_id := 'ALT-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
    INSERT INTO public.fraud_alerts (
      id, transaction_id, customer_id, business_id, alert_type, severity,
      risk_score, reason, description, investigation_status, created_at
    )
    VALUES (
      v_alert_id,
      v_txn_id,
      v_user_id,
      v_business_id,
      CASE WHEN v_status = 'Flagged' THEN 'High-Risk Rule Trigger' ELSE 'Verification Hold' END,
      v_risk_level,
      v_risk_score,
      (SELECT STRING_AGG(val, '; ') FROM jsonb_array_elements_text(v_indicators) AS val),
      'Transaction ' || v_txn_id || ' (' || v_merchant || ', $' || TO_CHAR(p_amount, 'FM999999990.00') || ') evaluated as ' || v_status || '.',
      CASE WHEN v_status = 'Flagged' THEN 'Open' ELSE 'Pending Verification' END,
      v_now
    );

    IF v_status = 'Flagged' THEN
      v_inv_id := 'INV-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
      INSERT INTO public.investigations (
        id, alert_id, transaction_id, business_id, assigned_investigator,
        severity, status, notes, decision_history, created_at, updated_at
      )
      VALUES (
        v_inv_id,
        v_alert_id,
        v_txn_id,
        v_business_id,
        'Auto-Assigned Analyst Queue',
        v_risk_level,
        'Open',
        jsonb_build_array(TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD') || ' — Opened automatically by rule engine (Score ' || v_risk_score || '/100)'),
        'Pending Analyst Decision',
        v_now,
        v_now
      );
    END IF;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_table, target_id, details, created_at)
  VALUES (
    v_user_id,
    'Evaluated transaction ' || v_txn_id || ' (' || v_status || ')',
    'transactions',
    v_txn_id,
    jsonb_build_object(
      'user_ref', COALESCE(v_user_email, v_user_id::TEXT),
      'event_type', 'Transaction Evaluation',
      'result', v_status,
      'risk_score', v_risk_score,
      'merchant', v_merchant,
      'amount', p_amount
    ),
    v_now
  );

  RETURN jsonb_build_object('transaction', to_jsonb(v_txn));
END;
$$;

-- ============================================================================
-- 5. PostgreSQL Table & Function Grants (Prevent "permission denied" errors)
-- ============================================================================

GRANT USAGE ON SCHEMA public TO authenticated;

GRANT SELECT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.businesses TO authenticated;
GRANT SELECT, INSERT ON TABLE public.audit_logs TO authenticated;
REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.risk_rules TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.transactions TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.fraud_alerts TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.investigations TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.complaints TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.business_team_members TO authenticated;
GRANT SELECT, INSERT ON TABLE public.login_activity TO authenticated;

GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_role(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_business_verification_status(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_transaction(TEXT, NUMERIC, TEXT, TEXT, BOOLEAN) TO authenticated;

-- ============================================================================
-- 6. Enable Realtime on Alerts & Transactions (Idempotent)
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.fraud_alerts;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.transactions;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;
