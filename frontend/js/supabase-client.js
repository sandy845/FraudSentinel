/**
 * FraudSentinel - Shared Supabase Client
 * Replace SUPABASE_URL and SUPABASE_ANON_KEY with your project's public credentials.
 * NEVER place the service_role key in client-side code.
 */

const SUPABASE_URL = 'https://fbpayyrwadjueimuddva.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_U9svUdqc8lqewwhny5xK9g_pra3cAVp';

window.FraudSentinelSupabase = (function () {
  'use strict';

  let client = null;

  function resolveConfig() {
    const cfg = window.FRAUDSENTINEL_SUPABASE_CONFIG || {};
    const url =
      SUPABASE_URL && SUPABASE_URL !== 'YOUR_SUPABASE_URL' ? SUPABASE_URL : cfg.url || '';
    const anonKey =
      SUPABASE_ANON_KEY && SUPABASE_ANON_KEY !== 'YOUR_SUPABASE_ANON_KEY'
        ? SUPABASE_ANON_KEY
        : cfg.anonKey || '';
    return { url, anonKey };
  }

  function isConfigured() {
    const { url, anonKey } = resolveConfig();
    return Boolean(
      url &&
        anonKey &&
        url.startsWith('https://') &&
        typeof window.supabase !== 'undefined' &&
        typeof window.supabase.createClient === 'function'
    );
  }

  function getClient() {
    if (!isConfigured()) return null;
    if (!client) {
      const { url, anonKey } = resolveConfig();
      client = window.supabase.createClient(url, anonKey);
    }
    return client;
  }

  return {
    isConfigured,
    getClient,
  };
})();
