/**
 * FraudSentinel - Administrator & Investigation Portal Controller
 * Connects to Supabase Auth, PostgreSQL, and RLS-protected admin operations.
 */

(function () {
  'use strict';

  const Data = window.FraudSentinelMockData;
  const UI = window.FraudSentinelPortal;
  if (!Data || !UI) return;

  const state = {
    mode: 'mock',
    client: null,
    user: null,
    customers: [],
    businesses: [],
    transactions: [],
    alerts: [],
    investigations: [],
    complaints: [],
    rules: [],
    auditLogs: [],
    txnSearch: '',
    txnStatus: '',
  };

  async function loadAdminData() {
    if (state.mode !== 'supabase') {
      state.customers = Data.customers.map((c) => ({ ...c }));
      state.businesses = Data.businesses.map((b) => ({ ...b }));
      state.transactions = Data.transactions.map((t) => ({ ...t }));
      state.alerts = Data.alerts.map((a) => ({ ...a }));
      state.investigations = Data.investigations.map((i) => ({ ...i }));
      state.rules = Data.riskRules.map((r) => ({ ...r }));
      state.auditLogs = Data.auditLogs.map((a) => ({ ...a }));
      return;
    }

    const [profRes, bizRes, txnRes, alertRes, invRes, cmpRes, ruleRes, auditRes] = await Promise.all([
      state.client.from('profiles').select('*').eq('role', 'customer').order('created_at', { ascending: false }),
      state.client.from('businesses').select('*').order('created_at', { ascending: false }),
      state.client.from('transactions').select('*').order('created_at', { ascending: false }),
      state.client.from('fraud_alerts').select('*').order('created_at', { ascending: false }),
      state.client.from('investigations').select('*').order('created_at', { ascending: false }),
      state.client.from('complaints').select('*').order('created_at', { ascending: false }),
      state.client.from('risk_rules').select('*').order('id'),
      state.client.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(50),
    ]);

    state.customers = (profRes.data || []).map((p) => ({
      id: p.id.slice(0, 8).toUpperCase(),
      name: p.full_name,
      email: p.email,
      registered: (p.created_at || '').slice(0, 10),
      status: 'Active',
    }));

    state.businesses = (bizRes.data || []).map((b) => ({
      id: b.id,
      name: b.business_name,
      category: b.category,
      registered: (b.created_at || '').slice(0, 10),
      status: b.verification_status,
    }));

    state.transactions = (txnRes.data || []).map((t) => ({
      id: t.id,
      customerRef: t.customer_id ? t.customer_id.slice(0, 8) : 'N/A',
      merchant: t.merchant,
      amount: Number(t.amount),
      status: t.status,
      riskScore: t.risk_score,
      riskLevel: t.risk_level,
      createdAt: (t.created_at || '').slice(0, 16).replace('T', ' '),
    }));

    state.alerts = (alertRes.data || []).map((a) => ({
      id: a.id,
      txnRef: a.transaction_id,
      type: a.alert_type,
      severity: a.severity,
      riskScore: a.risk_score,
      investigationStatus: a.investigation_status,
    }));

    state.investigations = (invRes.data || []).map((i) => ({
      id: i.id,
      alertRef: i.alert_id || 'N/A',
      txnRef: i.transaction_id || 'N/A',
      investigator: i.assigned_investigator,
      severity: i.severity,
      riskScore: i.risk_score || 0,
      triggeredRules: Array.isArray(i.triggered_rules) ? i.triggered_rules : [],
      notes: Array.isArray(i.notes) ? i.notes : [],
      status: i.status,
      decisionHistory: i.decision_history,
    }));

    state.complaints = (cmpRes.data || []).map((c) => ({
      id: c.id,
      txnRef: c.transaction_id,
      category: c.category,
      description: c.description,
      status: c.status,
      resolutionNotes: c.resolution_notes || 'Pending review by fraud operations.',
      createdAt: (c.created_at || '').slice(0, 10),
    }));

    state.rules = (ruleRes.data || []).map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      threshold: r.threshold_label,
      thresholdAmount: r.threshold_amount,
      weight: r.weight ?? 25,
      severity: r.severity,
      enabled: Boolean(r.enabled),
    }));

    state.auditLogs = (auditRes.data || []).map((l) => {
      const d = l.details && typeof l.details === 'object' ? l.details : {};
      return {
        id: String(l.id).slice(0, 8).toUpperCase(),
        userRef: d.user_ref || (l.actor_id ? String(l.actor_id).slice(0, 8) : 'System'),
        action: l.action,
        type: d.event_type || l.target_table || 'System Event',
        timestamp: (l.created_at || '').slice(0, 16).replace('T', ' '),
        result: d.result || 'Logged',
      };
    });
  }

  function renderOverview() {
    document.getElementById('admStatCustomers').textContent = state.customers.length;
    document.getElementById('admStatBusinesses').textContent = state.businesses.length;
    document.getElementById('admStatTxns').textContent = state.transactions.length;
    document.getElementById('admStatFlagged').textContent = state.transactions.filter((t) => t.status === 'Flagged').length;
    document.getElementById('admStatOpenInv').textContent = state.investigations.filter((i) => i.status !== 'Closed').length;
    document.getElementById('admStatApprovals').textContent = state.businesses.filter((b) => b.status === 'Pending').length;
    const cmpStatEl = document.getElementById('admStatComplaints');
    if (cmpStatEl) {
      cmpStatEl.textContent = state.complaints.filter((c) => c.status === 'Under Review').length;
    }

    const admChartItems =
      state.mode === 'supabase'
        ? UI.buildLast7DaysSeries(
            [...state.transactions.map((t) => ({ date: t.createdAt || '', status: t.status })), ...state.auditLogs.map((l) => ({ date: l.timestamp, status: l.result }))],
            { mode: 'count', dateKey: 'date' }
          )
        : [
            { label: 'Mon', value: 42 },
            { label: 'Tue', value: 58 },
            { label: 'Wed', value: 39 },
            { label: 'Thu', value: 74, variant: 'is-warning' },
            { label: 'Fri', value: 65 },
            { label: 'Sat', value: 48, variant: 'is-teal' },
            { label: 'Sun', value: 53, variant: 'is-teal' },
          ];

    UI.renderBarChart('admActivityChart', admChartItems, { valueSuffix: ' events' });

    document.getElementById('admRecentEventsTbody').innerHTML = state.auditLogs
      .slice(0, 4)
      .map(
        (log) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(log.id)}</td>
          <td>${UI.escapeHtml(log.userRef)}</td>
          <td class="small">${UI.escapeHtml(log.action)}</td>
          <td>${UI.badgeHtml(log.result)}</td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="4" class="text-center text-secondary py-3">No recent events.</td></tr>';
  }

  function renderCustomers() {
    document.getElementById('admCustomersTbody').innerHTML = state.customers
      .map(
        (c) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(c.id)}</td>
          <td>${UI.escapeHtml(c.name)}</td>
          <td>${UI.escapeHtml(c.email)}</td>
          <td>${UI.escapeHtml(c.registered)}</td>
          <td>${UI.badgeHtml(c.status)}</td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="5" class="text-center text-secondary py-3">No registered customers.</td></tr>';
  }

  function renderBusinessesAndApprovals() {
    document.getElementById('admBusinessesTbody').innerHTML = state.businesses
      .map(
        (b) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(String(b.id).slice(0, 8))}</td>
          <td>${UI.escapeHtml(b.name)}</td>
          <td>${UI.escapeHtml(b.category)}</td>
          <td>${UI.escapeHtml(b.registered)}</td>
          <td>${UI.badgeHtml(b.status)}</td>
        </tr>
      `
      )
      .join('');

    document.getElementById('admApprovalsTbody').innerHTML = state.businesses
      .map(
        (b) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(String(b.id).slice(0, 8))}</td>
          <td>${UI.escapeHtml(b.name)}</td>
          <td>${UI.escapeHtml(b.registered)}</td>
          <td>${UI.badgeHtml(b.status)}</td>
          <td>
            ${
              b.status === 'Pending'
                ? `<div class="d-flex gap-2">
                     <button type="button" class="btn btn-sm btn-success" data-biz-action="Approved" data-biz-id="${UI.escapeHtml(b.id)}">Approve</button>
                     <button type="button" class="btn btn-sm btn-outline-danger" data-biz-action="Rejected" data-biz-id="${UI.escapeHtml(b.id)}">Reject</button>
                   </div>`
                : '<span class="small text-secondary">Reviewed</span>'
            }
          </td>
        </tr>
      `
      )
      .join('');
  }

  function renderTransactions() {
    const filtered = state.transactions.filter((t) => {
      const q = state.txnSearch.toLowerCase();
      const matchQ =
        !q ||
        t.id.toLowerCase().includes(q) ||
        String(t.customerRef).toLowerCase().includes(q) ||
        t.merchant.toLowerCase().includes(q);
      const matchStatus = !state.txnStatus || t.status === state.txnStatus;
      return matchQ && matchStatus;
    });

    document.getElementById('admTxnTbody').innerHTML = filtered
      .map(
        (t) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(t.id)}</td>
          <td>${UI.escapeHtml(t.customerRef)}</td>
          <td>${UI.escapeHtml(t.merchant)}</td>
          <td class="fw-semibold">${UI.formatCurrency(t.amount)}</td>
          <td>${UI.badgeHtml(t.status)}</td>
          <td>${t.riskScore}/100 (${UI.escapeHtml(t.riskLevel)})</td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="6" class="text-center text-secondary py-3">No matching transactions.</td></tr>';
  }

  function renderAlertsAndInvestigations() {
    document.getElementById('admAlertsTbody').innerHTML = state.alerts
      .map(
        (a) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(a.id)}</td>
          <td>${UI.escapeHtml(a.txnRef)}</td>
          <td>${UI.escapeHtml(a.type)}</td>
          <td>${UI.badgeHtml(a.severity)}</td>
          <td>${a.riskScore}/100</td>
          <td>${UI.badgeHtml(a.investigationStatus)}</td>
        </tr>
      `
      )
      .join('');

    document.getElementById('admInvTbody').innerHTML = state.investigations
      .map(
        (inv) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(inv.id)}</td>
          <td>${UI.escapeHtml(inv.alertRef)}</td>
          <td>${UI.escapeHtml(inv.txnRef)}</td>
          <td>${UI.escapeHtml(inv.investigator)}</td>
          <td>${UI.badgeHtml(inv.severity)}</td>
          <td>${UI.badgeHtml(inv.status)}</td>
          <td class="small text-secondary">${UI.escapeHtml(inv.decisionHistory)}</td>
          <td><button type="button" class="btn btn-sm fs-btn-outline" data-adm-inv="${UI.escapeHtml(inv.id)}">Manage</button></td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="8" class="text-center text-secondary py-3">No investigations found.</td></tr>';
  }

  function renderComplaints() {
    const tbody = document.getElementById('admComplaintsTbody');
    if (!tbody) return;
    tbody.innerHTML = state.complaints
      .map(
        (c) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(c.id)}</td>
          <td>${UI.escapeHtml(c.txnRef)}</td>
          <td>${UI.escapeHtml(c.category)}</td>
          <td>${UI.badgeHtml(c.status)}</td>
          <td class="small text-secondary">${UI.escapeHtml(c.resolutionNotes)}</td>
          <td><button type="button" class="btn btn-sm fs-btn-outline" data-adm-cmp="${UI.escapeHtml(c.id)}">Review</button></td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="6" class="text-center text-secondary py-3">No customer complaints submitted.</td></tr>';
  }

  function renderRules() {
    document.getElementById('admRulesTbody').innerHTML = state.rules
      .map(
        (r) => `
        <tr>
          <td>
            <div class="fw-semibold">${UI.escapeHtml(r.id)} &middot; ${UI.escapeHtml(r.name)}</div>
          </td>
          <td class="small text-secondary">${UI.escapeHtml(r.description)}</td>
          <td>
            <input type="text" class="form-control form-control-sm fs-form-control" data-rule-threshold-label="${UI.escapeHtml(r.id)}" value="${UI.escapeHtml(r.threshold)}" style="min-width: 130px;">
            ${
              r.thresholdAmount !== null && r.thresholdAmount !== undefined
                ? `<input type="number" step="0.01" class="form-control form-control-sm fs-form-control mt-1" data-rule-threshold-amt="${UI.escapeHtml(r.id)}" value="${Number(r.thresholdAmount)}" style="min-width: 130px;">`
                : ''
            }
          </td>
          <td>
            <input type="number" min="0" max="100" class="form-control form-control-sm fs-form-control" data-rule-weight="${UI.escapeHtml(r.id)}" value="${Number(r.weight ?? 25)}" style="width: 78px;">
          </td>
          <td>${UI.badgeHtml(r.severity)}</td>
          <td>
            <div class="form-check form-switch mb-0">
              <input class="form-check-input" type="checkbox" data-rule-toggle="${UI.escapeHtml(r.id)}" ${r.enabled ? 'checked' : ''} aria-label="Toggle ${UI.escapeHtml(r.name)}">
            </div>
          </td>
          <td>
            <button type="button" class="btn btn-sm fs-btn-outline" data-rule-save="${UI.escapeHtml(r.id)}">Save</button>
          </td>
        </tr>
      `
      )
      .join('');
  }

  function renderAuditLogs() {
    document.getElementById('admAuditTbody').innerHTML = state.auditLogs
      .map(
        (log) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(log.id)}</td>
          <td>${UI.escapeHtml(log.userRef)}</td>
          <td>${UI.escapeHtml(log.action)}</td>
          <td class="small text-secondary">${UI.escapeHtml(log.type)}</td>
          <td class="small">${UI.escapeHtml(log.timestamp)}</td>
          <td>${UI.badgeHtml(log.result)}</td>
        </tr>
      `
      )
      .join('');
  }

  document.addEventListener('DOMContentLoaded', async () => {
    UI.initSidebarToggle();
    const switcher = UI.initViewSwitcher();

    const ctx = await UI.initSessionContext('admin');
    if (ctx.mode === 'redirecting') return;

    state.mode = ctx.mode;
    state.client = ctx.client;
    state.user = ctx.user;

    await loadAdminData();

    document.querySelectorAll('[data-quick-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switcher.switchTo(btn.dataset.quickNav));
    });

    renderOverview();
    renderCustomers();
    renderBusinessesAndApprovals();
    renderTransactions();
    renderAlertsAndInvestigations();
    renderComplaints();
    renderRules();
    renderAuditLogs();

    document.getElementById('admTxnSearch').addEventListener('input', (e) => {
      state.txnSearch = e.target.value;
      renderTransactions();
    });
    document.getElementById('admTxnStatus').addEventListener('change', (e) => {
      state.txnStatus = e.target.value;
      renderTransactions();
    });

    document.getElementById('admSettingsForm').addEventListener('submit', (e) => {
      e.preventDefault();
      UI.showToast('System settings saved.');
    });

    document.addEventListener('click', async (e) => {
      const bizBtn = e.target.closest('[data-biz-action]');
      if (bizBtn) {
        const biz = state.businesses.find((b) => String(b.id) === bizBtn.dataset.bizId);
        if (biz) {
          biz.status = bizBtn.dataset.bizAction;
          if (state.mode === 'supabase') {
            const { error: bizErr } = await state.client
              .from('businesses')
              .update({ verification_status: biz.status })
              .eq('id', biz.id);
            if (bizErr) {
              UI.showToast(`Approval update failed: ${bizErr.message}`);
              await loadAdminData();
              renderBusinessesAndApprovals();
              return;
            }
            await state.client.from('audit_logs').insert({
              actor_id: state.user.id,
              action: `${biz.status} business ${biz.name}`,
              target_table: 'businesses',
              target_id: String(biz.id),
              details: {
                user_ref: state.user.email,
                event_type: 'Business Approval',
                result: 'Success',
                verification_status: biz.status,
              },
            });
            await loadAdminData();
          } else {
            state.auditLogs.unshift({
              id: `AUD-${902 + state.auditLogs.length}`,
              userRef: 'ADMIN-01',
              action: `${biz.status} business ${biz.id}`,
              type: 'Business Approval',
              timestamp: '2026-12-16 22:45',
              result: 'Success',
            });
          }
          renderBusinessesAndApprovals();
          renderOverview();
          renderAuditLogs();
          UI.showToast(`Business ${biz.name} marked ${biz.status}.`);
        }
      }

      const invBtn = e.target.closest('[data-adm-inv]');
      if (invBtn) {
        const inv = state.investigations.find((i) => i.id === invBtn.dataset.admInv);
        if (inv) openAdminInvModal(inv);
      }

      const cmpBtn = e.target.closest('[data-adm-cmp]');
      if (cmpBtn) {
        const cmp = state.complaints.find((c) => c.id === cmpBtn.dataset.admCmp);
        if (cmp) openAdminComplaintModal(cmp);
      }

      const ruleSaveBtn = e.target.closest('[data-rule-save]');
      if (ruleSaveBtn && state.mode === 'supabase') {
        const ruleId = ruleSaveBtn.dataset.ruleSave;
        const rule = state.rules.find((r) => r.id === ruleId);
        if (!rule) return;
        const labelInput = document.querySelector(`[data-rule-threshold-label="${ruleId}"]`);
        const amtInput = document.querySelector(`[data-rule-threshold-amt="${ruleId}"]`);
        const weightInput = document.querySelector(`[data-rule-weight="${ruleId}"]`);
        const toggleInput = document.querySelector(`[data-rule-toggle="${ruleId}"]`);

        const { error } = await state.client.rpc('admin_update_risk_rule', {
          p_rule_id: ruleId,
          p_enabled: toggleInput ? toggleInput.checked : rule.enabled,
          p_threshold_amount: amtInput && amtInput.value !== '' ? Number(amtInput.value) : null,
          p_threshold_label: labelInput ? labelInput.value.trim() : rule.threshold,
          p_weight: weightInput ? Number(weightInput.value) : rule.weight,
        });
        if (error) {
          UI.showToast(`Rule update failed: ${error.message}`);
          return;
        }
        await loadAdminData();
        renderRules();
        renderAuditLogs();
        renderOverview();
        UI.showToast(`Saved ${ruleId} configuration.`);
      }
    });

    function openAdminInvModal(inv) {
      const body = document.getElementById('admInvModalBody');
      if (!body) return;
      const rulesHtml = (inv.triggeredRules || []).length
        ? inv.triggeredRules.map((r) => `<li><strong>${UI.escapeHtml(r.id)} (${UI.escapeHtml(r.name)})</strong> — ${UI.escapeHtml(r.reason || '')}</li>`).join('')
        : `<li>Severity: ${UI.escapeHtml(inv.severity)}</li>`;

      body.innerHTML = `
        <div class="d-flex justify-content-between align-items-center mb-3">
          <div><strong>${UI.escapeHtml(inv.id)}</strong> &middot; Txn ${UI.escapeHtml(inv.txnRef)} ${inv.riskScore ? `(Score: ${inv.riskScore}/100)` : ''}</div>
          ${UI.badgeHtml(inv.status)}
        </div>
        <div class="mb-3">
          <div class="small fw-semibold text-secondary mb-1">Triggered Rules</div>
          <ul class="small mb-0">${rulesHtml}</ul>
        </div>
        <div class="mb-3">
          <div class="small fw-semibold text-secondary mb-1">Analyst Notes</div>
          <ul class="small mb-2">${(inv.notes || []).map((n) => `<li>${UI.escapeHtml(n)}</li>`).join('') || '<li>No notes yet.</li>'}</ul>
          <input type="text" class="form-control fs-form-control" id="admInvNoteInput" placeholder="Optional analyst decision note...">
        </div>
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-sm btn-outline-primary" data-adm-inv-action="Under Investigation">Mark Under Investigation</button>
          <button type="button" class="btn btn-sm btn-success" data-adm-inv-action="Clear Transaction">Clear Transaction</button>
          <button type="button" class="btn btn-sm btn-danger" data-adm-inv-action="Confirm Suspicious Activity">Confirm Suspicious Activity</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-adm-inv-action="Close Investigation">Close Investigation</button>
        </div>
      `;

      body.querySelectorAll('[data-adm-inv-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const action = btn.dataset.admInvAction;
          const note = document.getElementById('admInvNoteInput')?.value.trim() || null;
          if (state.mode === 'supabase') {
            const { error } = await state.client.rpc('resolve_investigation', {
              p_investigation_id: inv.id,
              p_action: action,
              p_note: note,
            });
            if (error) {
              UI.showToast(`Investigation update failed: ${error.message}`);
              return;
            }
            await loadAdminData();
            renderOverview();
            renderTransactions();
            renderAlertsAndInvestigations();
            renderAuditLogs();
          }
          bootstrap.Modal.getOrCreateInstance(document.getElementById('admInvModal')).hide();
          UI.showToast(`${inv.id}: ${action}`);
        });
      });

      bootstrap.Modal.getOrCreateInstance(document.getElementById('admInvModal')).show();
    }

    function openAdminComplaintModal(cmp) {
      const body = document.getElementById('admComplaintModalBody');
      if (!body) return;
      body.innerHTML = `
        <div class="d-flex justify-content-between align-items-center mb-2">
          <strong>${UI.escapeHtml(cmp.id)} &middot; ${UI.escapeHtml(cmp.txnRef)}</strong>
          ${UI.badgeHtml(cmp.status)}
        </div>
        <div class="small mb-2"><strong>Category:</strong> ${UI.escapeHtml(cmp.category)}</div>
        <div class="small mb-3 p-2 rounded bg-light border">${UI.escapeHtml(cmp.description)}</div>
        <div class="mb-3">
          <label for="admCmpNotesInput" class="form-label fs-form-label">Resolution Notes</label>
          <textarea class="form-control fs-form-control" id="admCmpNotesInput" rows="3">${UI.escapeHtml(cmp.resolutionNotes || '')}</textarea>
        </div>
        <div class="d-flex gap-2">
          <button type="button" class="btn btn-sm btn-success" data-adm-cmp-status="Resolved">Resolve Complaint</button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-adm-cmp-status="Dismissed">Dismiss</button>
        </div>
      `;

      body.querySelectorAll('[data-adm-cmp-status]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const status = btn.dataset.admCmpStatus;
          const notes = document.getElementById('admCmpNotesInput')?.value.trim() || '';
          if (state.mode === 'supabase') {
            const { error } = await state.client.rpc('admin_resolve_complaint', {
              p_complaint_id: cmp.id,
              p_status: status,
              p_resolution_notes: notes,
            });
            if (error) {
              UI.showToast(`Complaint update failed: ${error.message}`);
              return;
            }
            await loadAdminData();
            renderOverview();
            renderComplaints();
            renderAuditLogs();
          }
          bootstrap.Modal.getOrCreateInstance(document.getElementById('admComplaintModal')).hide();
          UI.showToast(`${cmp.id} marked ${status}.`);
        });
      });

      bootstrap.Modal.getOrCreateInstance(document.getElementById('admComplaintModal')).show();
    }

    document.addEventListener('change', async (e) => {
      const toggle = e.target.closest('[data-rule-toggle]');
      if (toggle) {
        const rule = state.rules.find((r) => r.id === toggle.dataset.ruleToggle);
        if (rule) {
          rule.enabled = toggle.checked;
          if (state.mode === 'supabase') {
            const { error: ruleErr } = await state.client.rpc('admin_update_risk_rule', {
              p_rule_id: rule.id,
              p_enabled: rule.enabled,
            });
            if (ruleErr) {
              toggle.checked = !rule.enabled;
              rule.enabled = toggle.checked;
              UI.showToast(`Rule update failed: ${ruleErr.message}`);
              return;
            }
            await loadAdminData();
          } else {
            state.auditLogs.unshift({
              id: `AUD-${902 + state.auditLogs.length}`,
              userRef: 'ADMIN-01',
              action: `${rule.enabled ? 'Enabled' : 'Disabled'} ${rule.id}`,
              type: 'Rule Configuration',
              timestamp: '2026-12-16 22:45',
              result: 'Success',
            });
          }
          renderAuditLogs();
          renderOverview();
          UI.showToast(`${rule.name} ${rule.enabled ? 'enabled' : 'disabled'}.`);
        }
      }

      const invBtn = e.target.closest('[data-adm-inv]');
      if (invBtn) {
        const inv = state.investigations.find((i) => i.id === invBtn.dataset.admInv);
        if (inv) openAdminInvModal(inv);
      }

      const cmpBtn = e.target.closest('[data-adm-cmp]');
      if (cmpBtn) {
        const cmp = state.complaints.find((c) => c.id === cmpBtn.dataset.admCmp);
        if (cmp) openAdminComplaintModal(cmp);
      }

      const ruleSaveBtn = e.target.closest('[data-rule-save]');
      if (ruleSaveBtn && state.mode === 'supabase') {
        const ruleId = ruleSaveBtn.dataset.ruleSave;
        const rule = state.rules.find((r) => r.id === ruleId);
        if (!rule) return;
        const labelInput = document.querySelector(`[data-rule-threshold-label="${ruleId}"]`);
        const amtInput = document.querySelector(`[data-rule-threshold-amt="${ruleId}"]`);
        const weightInput = document.querySelector(`[data-rule-weight="${ruleId}"]`);
        const toggleInput = document.querySelector(`[data-rule-toggle="${ruleId}"]`);

        const { error } = await state.client.rpc('admin_update_risk_rule', {
          p_rule_id: ruleId,
          p_enabled: toggleInput ? toggleInput.checked : rule.enabled,
          p_threshold_amount: amtInput && amtInput.value !== '' ? Number(amtInput.value) : null,
          p_threshold_label: labelInput ? labelInput.value.trim() : rule.threshold,
          p_weight: weightInput ? Number(weightInput.value) : rule.weight,
        });
        if (error) {
          UI.showToast(`Rule update failed: ${error.message}`);
          return;
        }
        await loadAdminData();
        renderRules();
        renderAuditLogs();
        renderOverview();
        UI.showToast(`Saved ${ruleId} configuration.`);
      }
    });

    function openAdminInvModal(inv) {
      const body = document.getElementById('admInvModalBody');
      if (!body) return;
      const rulesHtml = (inv.triggeredRules || []).length
        ? inv.triggeredRules.map((r) => `<li><strong>${UI.escapeHtml(r.id)} (${UI.escapeHtml(r.name)})</strong> — ${UI.escapeHtml(r.reason || '')}</li>`).join('')
        : `<li>Severity: ${UI.escapeHtml(inv.severity)}</li>`;

      body.innerHTML = `
        <div class="d-flex justify-content-between align-items-center mb-3">
          <div><strong>${UI.escapeHtml(inv.id)}</strong> &middot; Txn ${UI.escapeHtml(inv.txnRef)} ${inv.riskScore ? `(Score: ${inv.riskScore}/100)` : ''}</div>
          ${UI.badgeHtml(inv.status)}
        </div>
        <div class="mb-3">
          <div class="small fw-semibold text-secondary mb-1">Triggered Rules</div>
          <ul class="small mb-0">${rulesHtml}</ul>
        </div>
        <div class="mb-3">
          <div class="small fw-semibold text-secondary mb-1">Analyst Notes</div>
          <ul class="small mb-2">${(inv.notes || []).map((n) => `<li>${UI.escapeHtml(n)}</li>`).join('') || '<li>No notes yet.</li>'}</ul>
          <input type="text" class="form-control fs-form-control" id="admInvNoteInput" placeholder="Optional analyst decision note...">
        </div>
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-sm btn-outline-primary" data-adm-inv-action="Under Investigation">Mark Under Investigation</button>
          <button type="button" class="btn btn-sm btn-success" data-adm-inv-action="Clear Transaction">Clear Transaction</button>
          <button type="button" class="btn btn-sm btn-danger" data-adm-inv-action="Confirm Suspicious Activity">Confirm Suspicious Activity</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-adm-inv-action="Close Investigation">Close Investigation</button>
        </div>
      `;

      body.querySelectorAll('[data-adm-inv-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const action = btn.dataset.admInvAction;
          const note = document.getElementById('admInvNoteInput')?.value.trim() || null;
          if (state.mode === 'supabase') {
            const { error } = await state.client.rpc('resolve_investigation', {
              p_investigation_id: inv.id,
              p_action: action,
              p_note: note,
            });
            if (error) {
              UI.showToast(`Investigation update failed: ${error.message}`);
              return;
            }
            await loadAdminData();
            renderOverview();
            renderTransactions();
            renderAlertsAndInvestigations();
            renderAuditLogs();
          }
          bootstrap.Modal.getOrCreateInstance(document.getElementById('admInvModal')).hide();
          UI.showToast(`${inv.id}: ${action}`);
        });
      });

      bootstrap.Modal.getOrCreateInstance(document.getElementById('admInvModal')).show();
    }

    function openAdminComplaintModal(cmp) {
      const body = document.getElementById('admComplaintModalBody');
      if (!body) return;
      body.innerHTML = `
        <div class="d-flex justify-content-between align-items-center mb-2">
          <strong>${UI.escapeHtml(cmp.id)} &middot; ${UI.escapeHtml(cmp.txnRef)}</strong>
          ${UI.badgeHtml(cmp.status)}
        </div>
        <div class="small mb-2"><strong>Category:</strong> ${UI.escapeHtml(cmp.category)}</div>
        <div class="small mb-3 p-2 rounded bg-light border">${UI.escapeHtml(cmp.description)}</div>
        <div class="mb-3">
          <label for="admCmpNotesInput" class="form-label fs-form-label">Resolution Notes</label>
          <textarea class="form-control fs-form-control" id="admCmpNotesInput" rows="3">${UI.escapeHtml(cmp.resolutionNotes || '')}</textarea>
        </div>
        <div class="d-flex gap-2">
          <button type="button" class="btn btn-sm btn-success" data-adm-cmp-status="Resolved">Resolve Complaint</button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-adm-cmp-status="Dismissed">Dismiss</button>
        </div>
      `;

      body.querySelectorAll('[data-adm-cmp-status]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const status = btn.dataset.admCmpStatus;
          const notes = document.getElementById('admCmpNotesInput')?.value.trim() || '';
          if (state.mode === 'supabase') {
            const { error } = await state.client.rpc('admin_resolve_complaint', {
              p_complaint_id: cmp.id,
              p_status: status,
              p_resolution_notes: notes,
            });
            if (error) {
              UI.showToast(`Complaint update failed: ${error.message}`);
              return;
            }
            await loadAdminData();
            renderOverview();
            renderComplaints();
            renderAuditLogs();
          }
          bootstrap.Modal.getOrCreateInstance(document.getElementById('admComplaintModal')).hide();
          UI.showToast(`${cmp.id} marked ${status}.`);
        });
      });

      bootstrap.Modal.getOrCreateInstance(document.getElementById('admComplaintModal')).show();
    }
  });
})();
