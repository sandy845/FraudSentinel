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

    // Fetch active rule-based detection rules
    const { data: rules } = await adminClient.from('risk_rules').select('*').eq('enabled', true);

    let riskScore = 10;
    const indicators: string[] = [];

    for (const rule of rules || []) {
      if (rule.id === 'RULE-01' && rule.threshold_amount && amount > Number(rule.threshold_amount)) {
        riskScore += 55;
        indicators.push(`High amount exceeded (${rule.threshold_label})`);
      }
      if (rule.id === 'RULE-03' && deviceIndicator.toLowerCase().includes('unrecognized')) {
        riskScore += 30;
        indicators.push('Unrecognized device fingerprint');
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

    const txnId = `TXN-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowTime = new Date().toISOString();

    const { data: txn, error: txnError } = await adminClient
      .from('transactions')
      .insert({
        id: txnId,
        customer_id: userData.user.id,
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
      const alertId = `ALT-${Math.floor(100 + Math.random() * 900)}`;
      await adminClient.from('fraud_alerts').insert({
        id: alertId,
        transaction_id: txnId,
        customer_id: userData.user.id,
        alert_type: status === 'Flagged' ? 'High-Risk Rule Trigger' : 'Verification Hold',
        severity: riskLevel,
        risk_score: riskScore,
        reason: indicators.join('; '),
        description: `Transaction ${txnId} (${merchant}, $${amount.toFixed(2)}) evaluated as ${status}.`,
        investigation_status: status === 'Flagged' ? 'Open' : 'Pending Verification',
      });
    }

    await adminClient.from('audit_logs').insert({
      user_id: userData.user.id,
      user_ref: userData.user.email ?? userData.user.id,
      action: `Evaluated transaction ${txnId} (${status})`,
      event_type: 'Transaction Evaluation',
      result: status,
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
