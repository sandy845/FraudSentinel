// FraudSentinel - Server-Side Rule-Based Transaction Evaluation Edge Function
// Deploy with: supabase functions deploy evaluate-transaction

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const merchant = String(body.merchant || '').trim();
    const amount = Number(body.amount);
    const paymentMethod = String(body.payment_method || 'Card').trim();
    const deviceIndicator = String(body.device_indicator || 'Web Session').trim();

    if (!merchant || !Number.isFinite(amount) || amount <= 0) {
      return new Response(JSON.stringify({ error: 'Invalid merchant or amount' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // Fetch active rule-based detection rules and recent customer context
    const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [{ data: rules }, { count: recentCount }, { count: recentFlagged }, { data: matchedBiz }] = await Promise.all([
      adminClient.from('risk_rules').select('*').eq('enabled', true),
      adminClient
        .from('transactions')
        .select('id', { count: 'exact', head: true })
        .eq('customer_id', userData.user.id)
        .gte('created_at', tenMinsAgo),
      adminClient
        .from('transactions')
        .select('id', { count: 'exact', head: true })
        .eq('customer_id', userData.user.id)
        .in('status', ['Flagged', 'Rejected'])
        .gte('created_at', oneDayAgo),
      adminClient
        .from('businesses')
        .select('id')
        .ilike('business_name', merchant)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    let riskScore = 10;
    const indicators: string[] = [];

    for (const rule of rules || []) {
      if (rule.id === 'RULE-01' && rule.threshold_amount && amount > Number(rule.threshold_amount)) {
        riskScore += 55;
        indicators.push(`High amount exceeded (${rule.threshold_label})`);
      }
      if (rule.id === 'RULE-02' && (recentCount || 0) >= 4) {
        riskScore += 35;
        indicators.push(`Rapid transaction frequency (${recentCount} recent txns in 10m)`);
      }
      if (rule.id === 'RULE-03' && deviceIndicator.toLowerCase().includes('unrecognized')) {
        riskScore += 30;
        indicators.push('Unrecognized device fingerprint');
      }
      if (rule.id === 'RULE-04' && (recentFlagged || 0) >= 3) {
        riskScore += 25;
        indicators.push('Repeated flagged/failed payment attempts');
      }
      if (rule.id === 'RULE-05' && body.geo_mismatch === true) {
        riskScore += 25;
        indicators.push('Geographic location mismatch');
      }
    }

    riskScore = Math.min(100, riskScore);
    const riskLevel = riskScore >= 70 ? 'High' : riskScore >= 40 ? 'Medium' : 'Low';
    const status = riskScore >= 70 ? 'Flagged' : riskScore >= 40 ? 'Pending' : 'Approved';
    if (!indicators.length) indicators.push('Passed standard rule checks');

    const txnId = `TXN-${crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
    const nowTime = new Date().toISOString();

    const { data: txn, error: txnError } = await adminClient
      .from('transactions')
      .insert({
        id: txnId,
        customer_id: userData.user.id,
        business_id: matchedBiz ? matchedBiz.id : null,
        merchant,
        amount,
        payment_method: paymentMethod,
        device_indicator: deviceIndicator,
        status,
        risk_score: riskScore,
        risk_level: riskLevel,
        indicators,
        timeline: [
          { time: nowTime, event: 'Payment submitted to rule engine' },
          { time: nowTime, event: `Evaluated as ${status} (Score: ${riskScore}/100)` },
        ],
      })
      .select()
      .single();

    if (txnError) throw txnError;

    if (status === 'Flagged' || status === 'Pending') {
      const alertId = `ALT-${crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
      await adminClient.from('fraud_alerts').insert({
        id: alertId,
        transaction_id: txnId,
        customer_id: userData.user.id,
        business_id: matchedBiz ? matchedBiz.id : null,
        alert_type: status === 'Flagged' ? 'High-Risk Rule Trigger' : 'Verification Hold',
        severity: riskLevel,
        risk_score: riskScore,
        reason: indicators.join('; '),
        description: `Transaction ${txnId} (${merchant}, $${amount.toFixed(2)}) evaluated as ${status}.`,
        investigation_status: status === 'Flagged' ? 'Open' : 'Pending Verification',
      });

      if (status === 'Flagged') {
        const invId = `INV-${crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
        await adminClient.from('investigations').insert({
          id: invId,
          alert_id: alertId,
          transaction_id: txnId,
          business_id: matchedBiz ? matchedBiz.id : null,
          assigned_investigator: 'Auto-Assigned Analyst Queue',
          severity: riskLevel,
          status: 'Open',
          notes: [`${nowTime.slice(0, 10)} — Opened automatically by rule engine (Score ${riskScore}/100)`],
          decision_history: 'Pending Analyst Decision',
        });
      }
    }

    await adminClient.from('audit_logs').insert({
      actor_id: userData.user.id,
      action: `Evaluated transaction ${txnId} (${status})`,
      target_table: 'transactions',
      target_id: txnId,
      details: {
        user_ref: userData.user.email ?? userData.user.id,
        event_type: 'Transaction Evaluation',
        result: status,
        risk_score: riskScore,
        merchant,
        amount,
      },
    });

    return new Response(JSON.stringify({ transaction: txn }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message || 'Internal error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
