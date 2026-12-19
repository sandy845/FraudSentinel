# FraudSentinel Supabase Backend Setup

## 1. Create a Supabase Project
1. Go to [supabase.com](https://supabase.com) and create a new project.
2. In **Project Settings → API**, copy:
   - **Project URL** (e.g. `https://xyzcompany.supabase.co`)
   - **anon / public key** (never use `service_role` in frontend code)

## 2. Run the Database Migrations
Open **SQL Editor** in your Supabase dashboard and run these three files in order:
1. `supabase/migrations/001_initial_schema.sql` — Creates `profiles`, `businesses`, `risk_rules`, `transactions`, `fraud_alerts`, `investigations`, `complaints`, `audit_logs`, the `handle_new_user()` auth trigger, and default risk rules.
2. `supabase/migrations/002_rls_policies.sql` — Enables Row Level Security (RLS) on all tables and enforces role-scoped access for customers, businesses, and admins.
3. `supabase/migrations/003_team_and_activity.sql` — Adds `business_team_members` and `login_activity` tables with RLS policies.

## 2b. Deploy the Transaction Evaluation Edge Function
```bash
supabase functions deploy evaluate-transaction
```

## 3. Configure the Frontend Client
Edit `frontend/js/common/supabase-config.js`:

```js
window.FRAUDSENTINEL_SUPABASE_CONFIG = {
  url: 'https://YOUR-PROJECT-REF.supabase.co',
  anonKey: 'YOUR-PUBLIC-ANON-KEY',
};
```

## 4. Promote an Admin User (Optional)
For security, client signups can never self-assign the `admin` role. To promote a user to admin, run in the Supabase SQL Editor:

```sql
UPDATE public.profiles
SET role = 'admin'
WHERE email = 'admin@yourdomain.com';
```
