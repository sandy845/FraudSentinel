-- ============================================================================
-- FraudSentinel - Business Team Members & Login Activity Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.business_team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Business Owner', 'Fraud Analyst', 'Risk Reviewer', 'Compliance Viewer')),
  access_status TEXT NOT NULL DEFAULT 'Invited' CHECK (access_status IN ('Active', 'Invited', 'Revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.login_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'Unknown',
  status TEXT NOT NULL DEFAULT 'Verified',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.business_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_activity ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Business owners and admins manage team members" ON public.business_team_members
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = business_team_members.business_id AND b.owner_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Users view and record own login activity" ON public.login_activity
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY "Users insert own login activity" ON public.login_activity
  FOR INSERT WITH CHECK (user_id = auth.uid());
