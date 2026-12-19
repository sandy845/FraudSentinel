/**
 * FraudSentinel - Supabase Client Initialization
 * Wraps @supabase/supabase-js v2 loaded via CDN.
 */

window.FraudSentinelSupabase = (function () {
  'use strict';

  const cfg = window.FRAUDSENTINEL_SUPABASE_CONFIG || {};
  let client = null;

  function isConfigured() {
    return Boolean(
      cfg.url &&
        cfg.anonKey &&
        cfg.url.startsWith('https://') &&
        typeof window.supabase !== 'undefined' &&
        typeof window.supabase.createClient === 'function'
    );
  }

  function getClient() {
    if (!isConfigured()) return null;
    if (!client) {
      client = window.supabase.createClient(cfg.url, cfg.anonKey);
    }
    return client;
  }

  return {
    isConfigured,
    getClient,
  };
})();
