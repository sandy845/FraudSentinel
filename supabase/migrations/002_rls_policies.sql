-- ============================================================================
-- FraudSentinel - Row Level Security (RLS) Policies
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fraud_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investigations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Helper function to check admin role from trusted profiles table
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

-- PROFILES
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT USING (auth.uid() = id OR public.is_admin());

CREATE POLICY "Users can update own profile" ON public.profiles
  FOR UPDATE USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- BUSINESSES
CREATE POLICY "Owners and admins can view businesses" ON public.businesses
  FOR SELECT USING (owner_id = auth.uid() OR public.is_admin());

CREATE POLICY "Admins can update business approvals" ON public.businesses
  FOR UPDATE USING (public.is_admin());

-- RISK RULES
CREATE POLICY "Authenticated users can read risk rules" ON public.risk_rules
  FOR SELECT TO authenticated USING (TRUE);

CREATE POLICY "Only admins can manage risk rules" ON public.risk_rules
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- TRANSACTIONS
CREATE POLICY "Customers and business owners see scoped transactions" ON public.transactions
  FOR SELECT USING (
    customer_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = transactions.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

-- FRAUD ALERTS
CREATE POLICY "Scoped fraud alert visibility" ON public.fraud_alerts
  FOR SELECT USING (
    customer_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = fraud_alerts.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Customers can mark own alerts read" ON public.fraud_alerts
  FOR UPDATE USING (customer_id = auth.uid() OR public.is_admin());

-- INVESTIGATIONS
CREATE POLICY "Business owners and admins see investigations" ON public.investigations
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = investigations.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Business owners and admins update investigations" ON public.investigations
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = investigations.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

-- COMPLAINTS
CREATE POLICY "Customers view and create own complaints" ON public.complaints
  FOR SELECT USING (customer_id = auth.uid() OR public.is_admin());

CREATE POLICY "Customers insert own complaints" ON public.complaints
  FOR INSERT WITH CHECK (customer_id = auth.uid());

-- AUDIT LOGS
CREATE POLICY "Only admins can read audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_admin());

CREATE POLICY "Authenticated users can append audit logs" ON public.audit_logs
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() OR public.is_admin());
