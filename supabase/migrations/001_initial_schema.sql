-- ============================================================================
-- FraudSentinel - Initial PostgreSQL Schema for Supabase
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. User Profiles (linked to Supabase Auth)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'business', 'admin')),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  mobile TEXT,
  two_factor_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  alert_email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  alert_sms_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Businesses
CREATE TABLE IF NOT EXISTS public.businesses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  business_email TEXT NOT NULL,
  contact_person TEXT NOT NULL,
  mobile TEXT,
  category TEXT NOT NULL,
  address TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'Pending' CHECK (verification_status IN ('Pending', 'Approved', 'Rejected')),
  auto_hold_high_risk BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Rule-Based Risk Rules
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

-- 4. Transactions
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

-- 5. Fraud Alerts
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

-- 6. Investigations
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

-- 7. Customer Complaints / Suspicious Activity Reports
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

-- 8. Security Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  user_ref TEXT NOT NULL,
  action TEXT NOT NULL,
  event_type TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- Auth Trigger: Automatically provision profile & pending business on signup
-- Note: Admin role can never be self-assigned from client metadata.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requested_type TEXT;
  assigned_role TEXT;
BEGIN
  requested_type := COALESCE(NEW.raw_user_meta_data->>'account_type', 'customer');
  assigned_role := CASE WHEN requested_type = 'business' THEN 'business' ELSE 'customer' END;

  INSERT INTO public.profiles (id, role, full_name, email, mobile)
  VALUES (
    NEW.id,
    assigned_role,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.email,
    NEW.raw_user_meta_data->>'mobile'
  );

  IF assigned_role = 'business' THEN
    INSERT INTO public.businesses (
      owner_id, business_name, business_email, contact_person, mobile, category, address
    )
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'business_name', 'Pending Business'),
      NEW.email,
      COALESCE(NEW.raw_user_meta_data->>'contact_person', NEW.email),
      NEW.raw_user_meta_data->>'mobile',
      COALESCE(NEW.raw_user_meta_data->>'business_category', 'other'),
      COALESCE(NEW.raw_user_meta_data->>'business_address', '')
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Seed initial default risk rules
INSERT INTO public.risk_rules (id, name, description, severity, threshold_label, threshold_amount, enabled)
VALUES
  ('RULE-01', 'Unusually High Transaction Amount', 'Flags transactions exceeding $2,000.00 in a single transfer.', 'High', '$2,000.00', 2000.00, TRUE),
  ('RULE-02', 'Rapid Transaction Frequency', 'Flags more than 4 payment attempts within a 10-minute window.', 'High', '4 txns / 10 min', NULL, TRUE),
  ('RULE-03', 'Unusual Device Activity', 'Triggers review when a payment originates from an unrecognized device fingerprint.', 'Medium', 'New Device = Review', NULL, TRUE),
  ('RULE-04', 'Repeated Failed Payment Attempts', 'Flags accounts with 3 or more consecutive failed payment attempts.', 'Medium', '3 failures', NULL, TRUE),
  ('RULE-05', 'Unusual Transaction Location', 'Flags payments initiated from a mismatched geographic region.', 'High', 'Geo-mismatch', NULL, FALSE)
ON CONFLICT (id) DO NOTHING;
