-- ============================================================================
-- FraudSentinel - Level 1: Historical Intelligence, Rules 01-10,
-- Investigation Decisions, Admin Governance & RLS Hardening
-- Migration: 20261221000000_fraudsentinel_level1_intelligence.sql
-- Safe & idempotent on top of 20261218000000 + 20261219000000
-- ============================================================================

-- ============================================================================
-- 1. Schema Extensions & Supporting Tables
-- ============================================================================

-- Extend risk_rules with configurable weight and JSON config
ALTER TABLE public.risk_rules
  ADD COLUMN IF NOT EXISTS weight INT NOT NULL DEFAULT 25 CHECK (weight BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS config JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Extend transactions with explainability and historical context
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS triggered_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS risk_explanation TEXT NOT NULL DEFAULT 'Evaluated by rule engine.',
  ADD COLUMN IF NOT EXISTS historical_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Extend fraud_alerts with triggered_rules & risk_category, prevent duplicate alerts per transaction
ALTER TABLE public.fraud_alerts
  ADD COLUMN IF NOT EXISTS triggered_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS risk_category TEXT NOT NULL DEFAULT 'Medium';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fraud_alerts_transaction_id
  ON public.fraud_alerts(transaction_id);

-- Extend investigations with customer_id, risk_score, triggered_rules, and decision_log
ALTER TABLE public.investigations
  ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS risk_score INT NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS triggered_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS decision_log JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS uq_investigations_transaction_id
  ON public.investigations(transaction_id)
  WHERE transaction_id IS NOT NULL;

-- Track recognized devices per customer (for RULE-03 and RULE-06)
CREATE TABLE IF NOT EXISTS public.customer_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  is_trusted BOOLEAN NOT NULL DEFAULT FALSE,
  seen_count INT NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (customer_id, device_fingerprint)
);

-- Performance indexes for historical queries and scoped portal views
CREATE INDEX IF NOT EXISTS idx_transactions_customer_created
  ON public.transactions(customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_business_created
  ON public.transactions(business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fraud_alerts_customer_created
  ON public.fraud_alerts(customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_investigations_business_created
  ON public.investigations(business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_complaints_customer_created
  ON public.complaints(customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_devices_fingerprint
  ON public.customer_devices(device_fingerprint);

-- ============================================================================
-- 2. Seed & Configure RULE-01 through RULE-10
-- ============================================================================

UPDATE public.risk_rules SET weight = 45 WHERE id = 'RULE-01' AND weight = 25;
UPDATE public.risk_rules SET weight = 30 WHERE id = 'RULE-02' AND weight = 25;
UPDATE public.risk_rules SET weight = 25 WHERE id = 'RULE-03' AND weight = 25;
UPDATE public.risk_rules SET weight = 25 WHERE id = 'RULE-04' AND weight = 25;
UPDATE public.risk_rules SET weight = 25 WHERE id = 'RULE-05' AND weight = 25;

INSERT INTO public.risk_rules (id, name, description, severity, threshold_label, threshold_amount, weight, enabled)
VALUES
  ('RULE-06', 'Shared Device Across Accounts', 'Flags when the same device identifier is used by multiple distinct customer accounts.', 'High', '2+ accounts / device', 2, 35, TRUE),
  ('RULE-07', 'Unusual Merchant Pattern', 'Flags high-value transactions at a merchant the customer has never transacted with before.', 'Medium', 'New merchant > $500', 500.00, 20, TRUE),
  ('RULE-08', 'Failure-Then-Retry Pattern', 'Flags a new payment attempt immediately following a flagged or rejected transaction.', 'Medium', 'Prior flagged/failed txn', NULL, 25, TRUE),
  ('RULE-09', 'Unusual Transaction Timing', 'Flags transactions occurring outside the customer''s historical active hours.', 'Low', 'Off-hours anomaly', NULL, 15, TRUE),
  ('RULE-10', 'Abnormal Spending Behaviour', 'Flags when transaction amount significantly exceeds the customer''s historical average spend.', 'High', '>= 3x historical avg', 3.00, 35, TRUE)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 3. RLS Policies for customer_devices & Approved-Business Enforcement
-- ============================================================================

ALTER TABLE public.customer_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers and admins view recognized devices" ON public.customer_devices;
CREATE POLICY "Customers and admins view recognized devices"
  ON public.customer_devices
  FOR SELECT
  TO authenticated
  USING (customer_id = auth.uid() OR public.is_admin());

-- Enforce approved-business gate on team management & investigation updates
DROP POLICY IF EXISTS "Business owners and admins manage team members" ON public.business_team_members;
CREATE POLICY "Business owners and admins manage team members"
  ON public.business_team_members
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id = business_team_members.business_id
        AND b.owner_id = auth.uid()
        AND b.verification_status = 'Approved'
    )
    OR public.is_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id = business_team_members.business_id
        AND b.owner_id = auth.uid()
        AND b.verification_status = 'Approved'
    )
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Business owners and admins update investigations" ON public.investigations;
CREATE POLICY "Business owners and admins update investigations"
  ON public.investigations
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id = investigations.business_id
        AND b.owner_id = auth.uid()
        AND b.verification_status = 'Approved'
    )
    OR public.is_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id = investigations.business_id
        AND b.owner_id = auth.uid()
        AND b.verification_status = 'Approved'
    )
    OR public.is_admin()
  );

-- ============================================================================
-- 4. Server-Side Historical Intelligence & Fraud Evaluation RPC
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

  -- Historical stats
  v_total_txns INT := 0;
  v_recent_10m INT := 0;
  v_flagged_24h INT := 0;
  v_avg_amount NUMERIC := 0;
  v_last_status TEXT := NULL;
  v_seen_device_count INT := 0;
  v_shared_device_accounts INT := 0;
  v_seen_merchant_count INT := 0;
  v_current_hour INT := EXTRACT(HOUR FROM NOW() AT TIME ZONE 'UTC');
  v_hour_matches INT := 0;

  -- Scoring state
  v_risk_score INT := 5;
  v_triggered_count INT := 0;
  v_triggered_rules JSONB := '[]'::jsonb;
  v_indicators JSONB := '[]'::jsonb;
  v_historical_ctx JSONB;
  v_risk_explanation TEXT;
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

  IF v_merchant = '' OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000000 THEN
    RAISE EXCEPTION 'Invalid merchant or transaction amount';
  END IF;

  SELECT email INTO v_user_email FROM public.profiles WHERE id = v_user_id;

  -- Link transaction to approved/registered merchant business if name matches
  SELECT id INTO v_business_id
  FROM public.businesses
  WHERE LOWER(business_name) = LOWER(v_merchant)
  ORDER BY created_at DESC
  LIMIT 1;

  -- Retrieve customer historical statistics from PostgreSQL
  SELECT
    COUNT(*),
    COALESCE(AVG(amount), 0),
    COUNT(*) FILTER (WHERE created_at >= v_now - INTERVAL '10 minutes'),
    COUNT(*) FILTER (WHERE status IN ('Flagged', 'Rejected') AND created_at >= v_now - INTERVAL '24 hours'),
    COUNT(*) FILTER (WHERE LOWER(merchant) = LOWER(v_merchant)),
    COUNT(*) FILTER (WHERE ABS(EXTRACT(HOUR FROM created_at AT TIME ZONE 'UTC') - v_current_hour) <= 3)
  INTO
    v_total_txns,
    v_avg_amount,
    v_recent_10m,
    v_flagged_24h,
    v_seen_merchant_count,
    v_hour_matches
  FROM public.transactions
  WHERE customer_id = v_user_id;

  SELECT status INTO v_last_status
  FROM public.transactions
  WHERE customer_id = v_user_id
  ORDER BY created_at DESC
  LIMIT 1;

  SELECT COUNT(*) INTO v_seen_device_count
  FROM public.customer_devices
  WHERE customer_id = v_user_id
    AND LOWER(device_fingerprint) = LOWER(v_device);

  SELECT COUNT(DISTINCT customer_id) INTO v_shared_device_accounts
  FROM public.customer_devices
  WHERE LOWER(device_fingerprint) = LOWER(v_device)
    AND customer_id <> v_user_id;

  -- Evaluate only enabled rules from risk_rules
  FOR v_rule IN
    SELECT * FROM public.risk_rules WHERE enabled = TRUE ORDER BY id
  LOOP
    IF v_rule.id = 'RULE-01' AND v_rule.threshold_amount IS NOT NULL AND p_amount > v_rule.threshold_amount THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 45);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('High amount exceeded (' || v_rule.threshold_label || ')');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 45),
        'reason', 'Amount $' || TO_CHAR(p_amount, 'FM999999990.00') || ' exceeds threshold ' || v_rule.threshold_label
      ));
    END IF;

    IF v_rule.id = 'RULE-02' AND v_recent_10m >= 4 THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 30);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Rapid transaction frequency (' || v_recent_10m || ' prior txns in 10m)');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 30),
        'reason', v_recent_10m || ' transactions recorded in the last 10 minutes'
      ));
    END IF;

    IF v_rule.id = 'RULE-03' AND (LOWER(v_device) LIKE '%unrecognized%' OR (v_total_txns >= 1 AND v_seen_device_count = 0)) THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 25);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Unrecognized or previously unseen device (' || v_device || ')');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 25),
        'reason', 'Device "' || v_device || '" has not been verified in prior history'
      ));
    END IF;

    IF v_rule.id = 'RULE-04' AND v_flagged_24h >= 3 THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 25);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Repeated flagged/rejected attempts (' || v_flagged_24h || ' in 24h)');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 25),
        'reason', v_flagged_24h || ' flagged or rejected attempts in the past 24 hours'
      ));
    END IF;

    IF v_rule.id = 'RULE-05' AND COALESCE(p_geo_mismatch, FALSE) THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 25);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Geographic location mismatch');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 25),
        'reason', 'Payment initiated from a mismatched geographic region'
      ));
    END IF;

    IF v_rule.id = 'RULE-06' AND v_shared_device_accounts >= COALESCE(v_rule.threshold_amount::INT - 1, 1) AND LOWER(v_device) NOT IN ('trusted desktop', 'mobile browser', 'web session') THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 35);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Device shared across ' || (v_shared_device_accounts + 1) || ' customer accounts');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 35),
        'reason', 'Device identifier "' || v_device || '" is associated with ' || (v_shared_device_accounts + 1) || ' accounts'
      ));
    END IF;

    IF v_rule.id = 'RULE-07' AND v_total_txns >= 2 AND v_seen_merchant_count = 0 AND p_amount > COALESCE(v_rule.threshold_amount, 500) THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 20);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('First-time high-value payment to merchant "' || v_merchant || '"');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 20),
        'reason', 'No prior transactions with "' || v_merchant || '" and amount exceeds $' || COALESCE(v_rule.threshold_amount, 500)
      ));
    END IF;

    IF v_rule.id = 'RULE-08' AND v_last_status IN ('Flagged', 'Rejected') THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 25);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Immediate retry following a ' || v_last_status || ' transaction');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 25),
        'reason', 'Most recent prior transaction ended in status ' || v_last_status
      ));
    END IF;

    IF v_rule.id = 'RULE-09' AND v_total_txns >= 5 AND v_hour_matches = 0 THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 15);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Unusual transaction hour compared to historical activity');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 15),
        'reason', 'Transaction hour (' || v_current_hour || ':00 UTC) differs from historical pattern'
      ));
    END IF;

    IF v_rule.id = 'RULE-10' AND v_total_txns >= 3 AND v_avg_amount > 0 AND p_amount >= (v_avg_amount * COALESCE(v_rule.threshold_amount, 3.0)) THEN
      v_risk_score := v_risk_score + COALESCE(v_rule.weight, 35);
      v_triggered_count := v_triggered_count + 1;
      v_indicators := v_indicators || to_jsonb('Abnormal spend vs historical average ($' || TO_CHAR(v_avg_amount, 'FM999999990.00') || ')');
      v_triggered_rules := v_triggered_rules || jsonb_build_array(jsonb_build_object(
        'id', v_rule.id, 'name', v_rule.name, 'points', COALESCE(v_rule.weight, 35),
        'reason', 'Amount is ' || ROUND((p_amount / v_avg_amount)::NUMERIC, 1) || 'x higher than historical average $' || TO_CHAR(v_avg_amount, 'FM999999990.00')
      ));
    END IF;
  END LOOP;

  -- Prevent a single mild rule from blindly flagging without corroborating risk
  IF v_triggered_count = 1 AND v_risk_score >= 70 THEN
    v_risk_score := 65;
  END IF;

  v_risk_score := LEAST(100, GREATEST(0, v_risk_score));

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
    v_indicators := to_jsonb(ARRAY['Passed all active historical and rule checks']);
    v_risk_explanation := 'Low-risk transaction consistent with historical customer behaviour.';
  ELSE
    v_risk_explanation := (SELECT STRING_AGG(val, '; ') FROM jsonb_array_elements_text(v_indicators) AS val);
  END IF;

  v_historical_ctx := jsonb_build_object(
    'total_previous_txns', v_total_txns,
    'historical_avg_amount', ROUND(v_avg_amount, 2),
    'recent_10m_txns', v_recent_10m,
    'flagged_24h_txns', v_flagged_24h,
    'recognized_device', (v_seen_device_count > 0),
    'prior_merchant_txns', v_seen_merchant_count
  );

  -- Record device usage for future historical checks
  INSERT INTO public.customer_devices (customer_id, device_fingerprint, is_trusted, seen_count, first_seen_at, last_seen_at)
  VALUES (
    v_user_id,
    v_device,
    (v_status = 'Approved' AND LOWER(v_device) NOT LIKE '%unrecognized%'),
    1,
    v_now,
    v_now
  )
  ON CONFLICT (customer_id, device_fingerprint) DO UPDATE
  SET
    seen_count = public.customer_devices.seen_count + 1,
    last_seen_at = v_now,
    is_trusted = public.customer_devices.is_trusted OR (v_status = 'Approved' AND LOWER(v_device) NOT LIKE '%unrecognized%');

  v_txn_id := 'TXN-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));

  INSERT INTO public.transactions (
    id, customer_id, business_id, merchant, amount, payment_method, device_indicator,
    status, risk_score, risk_level, indicators, triggered_rules, risk_explanation,
    historical_context, timeline, evaluated_at, created_at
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
    v_triggered_rules,
    v_risk_explanation,
    v_historical_ctx,
    jsonb_build_array(
      jsonb_build_object('time', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'event', 'Simulated payment submitted'),
      jsonb_build_object('time', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'event', 'Historical context loaded (' || v_total_txns || ' prior txns)'),
      jsonb_build_object('time', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'event', 'Evaluated as ' || v_status || ' (Score: ' || v_risk_score || '/100)')
    ),
    v_now,
    v_now
  )
  RETURNING * INTO v_txn;

  IF v_status IN ('Flagged', 'Pending') THEN
    v_alert_id := 'ALT-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
    INSERT INTO public.fraud_alerts (
      id, transaction_id, customer_id, business_id, alert_type, severity, risk_category,
      risk_score, reason, description, triggered_rules, investigation_status, created_at
    )
    VALUES (
      v_alert_id,
      v_txn_id,
      v_user_id,
      v_business_id,
      CASE WHEN v_status = 'Flagged' THEN 'High-Risk Rule Trigger' ELSE 'Verification Hold' END,
      v_risk_level,
      v_risk_level,
      v_risk_score,
      v_risk_explanation,
      'Simulated transaction ' || v_txn_id || ' (' || v_merchant || ', $' || TO_CHAR(p_amount, 'FM999999990.00') || ') evaluated as ' || v_status || '.',
      v_triggered_rules,
      CASE WHEN v_status = 'Flagged' THEN 'Open' ELSE 'Pending Verification' END,
      v_now
    )
    ON CONFLICT (transaction_id) DO NOTHING;

    IF v_status = 'Flagged' THEN
      v_inv_id := 'INV-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
      INSERT INTO public.investigations (
        id, alert_id, transaction_id, customer_id, business_id, assigned_investigator,
        severity, risk_score, triggered_rules, status, notes, decision_history, decision_log, created_at, updated_at
      )
      VALUES (
        v_inv_id,
        v_alert_id,
        v_txn_id,
        v_user_id,
        v_business_id,
        'Auto-Assigned Analyst Queue',
        v_risk_level,
        v_risk_score,
        v_triggered_rules,
        'Open',
        jsonb_build_array(TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD') || ' — Opened automatically by rule engine (Score ' || v_risk_score || '/100)'),
        'Pending Analyst Decision',
        jsonb_build_array(jsonb_build_object(
          'at', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'action', 'Case Opened',
          'actor', 'System Rule Engine'
        )),
        v_now,
        v_now
      )
      ON CONFLICT (transaction_id) WHERE transaction_id IS NOT NULL DO NOTHING;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_table, target_id, details, created_at)
  VALUES (
    v_user_id,
    'Evaluated simulated transaction ' || v_txn_id || ' (' || v_status || ')',
    'transactions',
    v_txn_id,
    jsonb_build_object(
      'user_ref', COALESCE(v_user_email, v_user_id::TEXT),
      'event_type', 'Transaction Evaluation',
      'result', v_status,
      'risk_score', v_risk_score,
      'merchant', v_merchant,
      'amount', p_amount,
      'rules_triggered', v_triggered_count
    ),
    v_now
  );

  RETURN jsonb_build_object('transaction', to_jsonb(v_txn));
END;
$$;

-- ============================================================================
-- 5. Server-Side Investigation Decision RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.resolve_investigation(
  p_investigation_id TEXT,
  p_action TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_email TEXT;
  v_is_admin BOOLEAN := public.is_admin();
  v_inv public.investigations%ROWTYPE;
  v_new_inv_status TEXT;
  v_new_txn_status TEXT;
  v_new_alert_status TEXT;
  v_decision_label TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_notes JSONB;
  v_log JSONB;
  v_note_clean TEXT := NULLIF(TRIM(COALESCE(p_note, '')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required';
  END IF;

  SELECT * INTO v_inv FROM public.investigations WHERE id = p_investigation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Investigation not found';
  END IF;

  IF NOT v_is_admin THEN
    IF v_inv.business_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id = v_inv.business_id
        AND b.owner_id = v_user_id
        AND b.verification_status = 'Approved'
    ) THEN
      RAISE EXCEPTION 'Forbidden: only admins or approved business owners can update this investigation';
    END IF;
  END IF;

  SELECT email INTO v_user_email FROM public.profiles WHERE id = v_user_id;

  IF p_action = 'Under Investigation' THEN
    v_new_inv_status := 'In Review';
    v_new_alert_status := 'In Review';
    v_new_txn_status := NULL;
    v_decision_label := 'Marked Under Investigation';
  ELSIF p_action = 'Clear Transaction' THEN
    v_new_inv_status := 'Closed';
    v_new_alert_status := 'Cleared';
    v_new_txn_status := 'Approved';
    v_decision_label := 'Cleared as Legitimate';
  ELSIF p_action = 'Confirm Suspicious Activity' THEN
    v_new_inv_status := 'Closed';
    v_new_alert_status := 'Confirmed Fraud';
    v_new_txn_status := 'Rejected';
    v_decision_label := 'Confirmed Suspicious Activity';
  ELSIF p_action = 'Close Investigation' THEN
    v_new_inv_status := 'Closed';
    v_new_alert_status := 'Closed';
    v_new_txn_status := NULL;
    v_decision_label := 'Closed Investigation';
  ELSE
    RAISE EXCEPTION 'Invalid investigation action: %', p_action;
  END IF;

  v_notes := COALESCE(v_inv.notes, '[]'::jsonb);
  IF v_note_clean IS NOT NULL THEN
    v_notes := v_notes || jsonb_build_array(TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD') || ' — ' || v_note_clean);
  ELSE
    v_notes := v_notes || jsonb_build_array(TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD') || ' — ' || v_decision_label || ' by ' || COALESCE(v_user_email, 'Analyst'));
  END IF;

  v_log := COALESCE(v_inv.decision_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'at', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'action', v_decision_label,
    'actor', COALESCE(v_user_email, v_user_id::TEXT),
    'note', v_note_clean
  ));

  UPDATE public.investigations
  SET
    status = v_new_inv_status,
    decision_history = v_decision_label,
    notes = v_notes,
    decision_log = v_log,
    updated_at = v_now
  WHERE id = v_inv.id
  RETURNING * INTO v_inv;

  IF v_inv.alert_id IS NOT NULL THEN
    UPDATE public.fraud_alerts
    SET investigation_status = v_new_alert_status
    WHERE id = v_inv.alert_id;
  END IF;

  IF v_inv.transaction_id IS NOT NULL THEN
    UPDATE public.transactions
    SET
      status = COALESCE(v_new_txn_status, status),
      timeline = COALESCE(timeline, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'time', TO_CHAR(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'event', 'Investigation: ' || v_decision_label
      ))
    WHERE id = v_inv.transaction_id;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_table, target_id, details, created_at)
  VALUES (
    v_user_id,
    v_decision_label || ' (' || v_inv.id || ')',
    'investigations',
    v_inv.id,
    jsonb_build_object(
      'user_ref', COALESCE(v_user_email, v_user_id::TEXT),
      'event_type', 'Investigation Decision',
      'result', v_new_inv_status,
      'transaction_id', v_inv.transaction_id
    ),
    v_now
  );

  RETURN jsonb_build_object('investigation', to_jsonb(v_inv));
END;
$$;

-- ============================================================================
-- 6. Admin Complaint Resolution & Risk Rule Configuration RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_resolve_complaint(
  p_complaint_id TEXT,
  p_status TEXT,
  p_resolution_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_email TEXT;
  v_cmp public.complaints%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin access required';
  END IF;

  IF p_status NOT IN ('Under Review', 'Resolved', 'Dismissed') THEN
    RAISE EXCEPTION 'Invalid complaint status';
  END IF;

  SELECT email INTO v_user_email FROM public.profiles WHERE id = v_user_id;

  UPDATE public.complaints
  SET
    status = p_status,
    resolution_notes = COALESCE(NULLIF(TRIM(COALESCE(p_resolution_notes, '')), ''), resolution_notes)
  WHERE id = p_complaint_id
  RETURNING * INTO v_cmp;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_table, target_id, details, created_at)
  VALUES (
    v_user_id,
    'Marked complaint ' || v_cmp.id || ' as ' || p_status,
    'complaints',
    v_cmp.id,
    jsonb_build_object(
      'user_ref', COALESCE(v_user_email, v_user_id::TEXT),
      'event_type', 'Complaint Resolution',
      'result', p_status,
      'transaction_id', v_cmp.transaction_id
    ),
    v_now
  );

  RETURN jsonb_build_object('complaint', to_jsonb(v_cmp));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_risk_rule(
  p_rule_id TEXT,
  p_enabled BOOLEAN,
  p_threshold_amount NUMERIC DEFAULT NULL,
  p_threshold_label TEXT DEFAULT NULL,
  p_weight INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_email TEXT;
  v_rule public.risk_rules%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin access required';
  END IF;

  IF p_weight IS NOT NULL AND (p_weight < 0 OR p_weight > 100) THEN
    RAISE EXCEPTION 'Rule weight must be between 0 and 100';
  END IF;

  SELECT email INTO v_user_email FROM public.profiles WHERE id = v_user_id;

  UPDATE public.risk_rules
  SET
    enabled = COALESCE(p_enabled, enabled),
    threshold_amount = CASE WHEN p_threshold_amount IS NOT NULL THEN p_threshold_amount ELSE threshold_amount END,
    threshold_label = COALESCE(NULLIF(TRIM(COALESCE(p_threshold_label, '')), ''), threshold_label),
    weight = COALESCE(p_weight, weight),
    updated_at = v_now
  WHERE id = p_rule_id
  RETURNING * INTO v_rule;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Risk rule not found';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_table, target_id, details, created_at)
  VALUES (
    v_user_id,
    'Updated rule ' || v_rule.id || ' (enabled=' || v_rule.enabled || ', weight=' || v_rule.weight || ')',
    'risk_rules',
    v_rule.id,
    jsonb_build_object(
      'user_ref', COALESCE(v_user_email, v_user_id::TEXT),
      'event_type', 'Rule Configuration',
      'result', 'Success',
      'enabled', v_rule.enabled,
      'weight', v_rule.weight,
      'threshold_amount', v_rule.threshold_amount
    ),
    v_now
  );

  RETURN jsonb_build_object('rule', to_jsonb(v_rule));
END;
$$;

-- ============================================================================
-- 7. Grants
-- ============================================================================

GRANT SELECT ON TABLE public.customer_devices TO authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_transaction(TEXT, NUMERIC, TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_investigation(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resolve_complaint(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_risk_rule(TEXT, BOOLEAN, NUMERIC, TEXT, INT) TO authenticated;
