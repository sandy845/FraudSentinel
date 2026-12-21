/**
 * FraudSentinel - Business Security Portal Controller
 * Connects to Supabase Auth, PostgreSQL, and Realtime when configured.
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
    business: null,
    page: 1,
    pageSize: 5,
    search: '',
    date: '',
    status: '',
    risk: '',
    sortBy: 'date',
    sortDir: 'desc',
    transactions: [],
    alerts: [],
    rules: [],
    investigations: [],
    team: [],
  };

  async function loadBusinessData() {
    if (state.mode !== 'supabase') {
      state.transactions = Data.transactions.map((t) => ({ ...t }));
      state.alerts = Data.alerts.map((a) => ({ ...a }));
      state.rules = Data.riskRules.map((r) => ({ ...r }));
      state.investigations = Data.investigations.map((i) => ({ ...i, notes: [...i.notes] }));
      state.team = Data.teamMembers.map((m) => ({ ...m }));
      return;
    }

    const [bizRes, txnsRes, alertsRes, rulesRes, invRes, teamRes] = await Promise.all([
      state.client.from('businesses').select('*').eq('owner_id', state.user.id).maybeSingle(),
      state.client.from('transactions').select('*').order('created_at', { ascending: false }),
      state.client.from('fraud_alerts').select('*').order('created_at', { ascending: false }),
      state.client.from('risk_rules').select('*').order('id'),
      state.client.from('investigations').select('*').order('created_at', { ascending: false }),
      state.client.from('business_team_members').select('*').order('created_at', { ascending: false }),
    ]);

    state.business = bizRes.data || null;
    const pendingBanner = document.getElementById('bizPendingApprovalBanner');
    if (pendingBanner) {
      const status = state.business ? state.business.verification_status : null;
      const isPending =
        status === 'Pending' ||
        new URLSearchParams(window.location.search).get('status') === 'pending';
      const isRejected = status === 'Rejected';
      pendingBanner.classList.toggle('d-none', !isPending && !isRejected);
      pendingBanner.classList.toggle('d-flex', isPending || isRejected);
      pendingBanner.classList.toggle('alert-warning', !isRejected);
      pendingBanner.classList.toggle('alert-danger', isRejected);
      if (isRejected) {
        pendingBanner.innerHTML =
          '<i class="bi bi-x-octagon fs-5" aria-hidden="true"></i><div><strong>Application Rejected:</strong> Your business verification request was rejected. Please contact platform support.</div>';
      }
      const isApproved = status === 'Approved';
      const inviteBtn = document.querySelector('[data-bs-target="#inviteMemberModal"]');
      if (inviteBtn && state.mode === 'supabase') inviteBtn.disabled = !isApproved;
    }
    if (state.business) {
      document.getElementById('setBizName').value = state.business.business_name || '';
      document.getElementById('setAlertEmail').value = state.business.business_email || '';
      document.getElementById('setAutoHold').checked = Boolean(state.business.auto_hold_high_risk);
    }

    state.transactions = (txnsRes.data || []).map((r) => ({
      id: r.id,
      customerRef: r.customer_id || 'N/A',
      merchant: r.merchant,
      amount: Number(r.amount),
      date: (r.created_at || '').slice(0, 16).replace('T', ' '),
      device: r.device_indicator,
      status: r.status,
      riskScore: r.risk_score,
      riskLevel: r.risk_level,
      riskExplanation: r.risk_explanation || '',
      triggeredRules: Array.isArray(r.triggered_rules) ? r.triggered_rules : [],
    }));

    state.alerts = (alertsRes.data || []).map((a) => ({
      id: a.id,
      txnRef: a.transaction_id,
      riskScore: a.risk_score,
      severity: a.severity,
      reason: a.reason,
      date: (a.created_at || '').slice(0, 16).replace('T', ' '),
      investigationStatus: a.investigation_status,
    }));

    state.rules = (rulesRes.data || []).map((r) => ({
      id: r.id,
      name: r.name,
      threshold: r.threshold_label,
      severity: r.severity,
    }));

    state.investigations = (invRes.data || []).map((i) => ({
      id: i.id,
      txnRef: i.transaction_id || 'N/A',
      riskScore: i.risk_score || 0,
      triggeredRules: Array.isArray(i.triggered_rules) ? i.triggered_rules : [],
      indicators: Array.isArray(i.triggered_rules) && i.triggered_rules.length
        ? i.triggered_rules.map((r) => `${r.id}: ${r.name}`)
        : [i.severity + ' Severity'],
      status: i.status,
      investigator: i.assigned_investigator,
      notes: Array.isArray(i.notes) ? i.notes : [],
      decisionHistory: i.decision_history,
    }));

    state.team = (teamRes.data || []).map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: m.role,
      status: m.access_status,
    }));
  }

  function renderOverview() {
    const txns = state.transactions;
    const totalVolume = txns.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    document.getElementById('bizStatTotal').textContent = txns.length;
    document.getElementById('bizStatApproved').textContent = txns.filter((t) => t.status === 'Approved').length;
    document.getElementById('bizStatPending').textContent = txns.filter((t) => t.status === 'Pending').length;
    document.getElementById('bizStatFlagged').textContent = txns.filter((t) => t.status === 'Flagged').length;
    document.getElementById('bizStatHighRisk').textContent = txns.filter((t) => t.riskLevel === 'High').length;
    const volEl = document.getElementById('bizStatVolume');
    if (volEl) volEl.textContent = UI.formatCurrency(totalVolume);

    const riskDistBody = document.getElementById('bizRiskDistBody');
    if (riskDistBody) {
      const total = txns.length || 1;
      const lowPct = txns.length ? Math.round((txns.filter((t) => t.riskLevel === 'Low').length / total) * 100) : 0;
      const medPct = txns.length ? Math.round((txns.filter((t) => t.riskLevel === 'Medium').length / total) * 100) : 0;
      const highPct = txns.length ? Math.max(0, 100 - lowPct - medPct) : 0;
      riskDistBody.innerHTML = `
        <div class="mb-3">
          <div class="d-flex justify-content-between small mb-1"><span>Low Risk</span><strong>${lowPct}%</strong></div>
          <div class="progress" style="height: 8px;"><div class="progress-bar bg-success" style="width: ${lowPct}%"></div></div>
        </div>
        <div class="mb-3">
          <div class="d-flex justify-content-between small mb-1"><span>Medium Risk</span><strong>${medPct}%</strong></div>
          <div class="progress" style="height: 8px;"><div class="progress-bar bg-warning" style="width: ${medPct}%"></div></div>
        </div>
        <div>
          <div class="d-flex justify-content-between small mb-1"><span>High Risk</span><strong>${highPct}%</strong></div>
          <div class="progress" style="height: 8px;"><div class="progress-bar bg-danger" style="width: ${highPct}%"></div></div>
        </div>
      `;
    }

    const alertDistBody = document.getElementById('bizAlertDistBody');
    if (alertDistBody) {
      const highAlerts = state.alerts.filter((a) => a.severity === 'High').length;
      const medAlerts = state.alerts.filter((a) => a.severity === 'Medium').length;
      const openAlerts = state.alerts.filter((a) => a.investigationStatus === 'Open').length;
      alertDistBody.innerHTML = `
        <div class="d-flex justify-content-between py-2 border-bottom small">
          <span>High Severity Alerts</span>
          <strong>${highAlerts}</strong>
        </div>
        <div class="d-flex justify-content-between py-2 border-bottom small">
          <span>Medium Severity Alerts</span>
          <strong>${medAlerts}</strong>
        </div>
        <div class="d-flex justify-content-between py-2 small">
          <span>Open Investigations</span>
          <strong>${openAlerts}</strong>
        </div>
      `;
    }

    const volumeItems =
      state.mode === 'supabase'
        ? UI.buildLast7DaysSeries(txns, { mode: 'sum', valueKey: 'amount', dateKey: 'date' })
        : [
            { label: 'Mon', value: 1200 },
            { label: 'Tue', value: 1850 },
            { label: 'Wed', value: 980 },
            { label: 'Thu', value: 2950, variant: 'is-warning' },
            { label: 'Fri', value: 2100 },
            { label: 'Sat', value: 1450, variant: 'is-teal' },
            { label: 'Sun', value: 1700, variant: 'is-teal' },
          ];

    UI.renderBarChart('bizVolumeChart', volumeItems, { valuePrefix: '$' });

    document.getElementById('bizRecentSuspiciousTbody').innerHTML = txns
      .filter((t) => t.status !== 'Approved')
      .map(
        (t) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(t.id)}</td>
          <td>${UI.escapeHtml(t.customerRef)}</td>
          <td class="fw-semibold">${UI.formatCurrency(t.amount)}</td>
          <td>${t.riskScore}/100</td>
          <td>${UI.badgeHtml(t.status)}</td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="5" class="text-center text-secondary py-3">No suspicious transactions.</td></tr>';

    document.getElementById('bizRecentInvList').innerHTML = state.investigations
      .map(
        (inv) => `
        <div class="p-2 mb-2 rounded border bg-light">
          <div class="d-flex justify-content-between align-items-center mb-1">
            <strong class="small">${UI.escapeHtml(inv.id)} &middot; ${UI.escapeHtml(inv.txnRef)}</strong>
            ${UI.badgeHtml(inv.status)}
          </div>
          <div class="small text-secondary">Investigator: ${UI.escapeHtml(inv.investigator)}</div>
        </div>
      `
      )
      .join('') || '<div class="small text-secondary">No investigations opened yet.</div>';
  }

  function renderTransactions() {
    const filtered = state.transactions.filter((t) => {
      const q = state.search.toLowerCase();
      const matchQ = !q || t.id.toLowerCase().includes(q) || String(t.customerRef).toLowerCase().includes(q);
      const matchDate = !state.date || t.date.startsWith(state.date);
      const matchStatus = !state.status || t.status === state.status;
      const matchRisk = !state.risk || t.riskLevel === state.risk;
      return matchQ && matchDate && matchStatus && matchRisk;
    });

    filtered.sort((a, b) => {
      const valA = a[state.sortBy];
      const valB = b[state.sortBy];
      const cmp = typeof valA === 'number' ? valA - valB : String(valA).localeCompare(String(valB));
      return state.sortDir === 'asc' ? cmp : -cmp;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    const paged = filtered.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);

    const tbody = document.getElementById('bizTxnTbody');
    if (!paged.length) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="fs-empty-state"><i class="bi bi-search"></i>No transactions match the active filters.</div></td></tr>`;
    } else {
      tbody.innerHTML = paged
        .map(
          (t) => `
          <tr>
            <td class="fw-semibold">${UI.escapeHtml(t.id)}</td>
            <td>${UI.escapeHtml(t.customerRef)}</td>
            <td class="fw-semibold">${UI.formatCurrency(t.amount)}</td>
            <td>${UI.escapeHtml(t.date)}</td>
            <td class="small text-secondary">${UI.escapeHtml(t.device)}</td>
            <td>${UI.badgeHtml(t.status)}</td>
            <td class="fw-semibold">${t.riskScore}/100</td>
            <td>${UI.badgeHtml(t.riskLevel)}</td>
            <td><button type="button" class="btn btn-sm fs-btn-outline" data-view-txn="${UI.escapeHtml(t.id)}">View</button></td>
          </tr>
        `
        )
        .join('');
    }

    document.getElementById('bizTxnPageInfo').textContent = `Page ${state.page} of ${totalPages} (${filtered.length} records)`;
    document.getElementById('bizTxnPrev').disabled = state.page <= 1;
    document.getElementById('bizTxnNext').disabled = state.page >= totalPages;
  }

  function renderAlerts() {
    document.getElementById('bizAlertsTbody').innerHTML = state.alerts
      .map(
        (a) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(a.id)}</td>
          <td>${UI.escapeHtml(a.txnRef)}</td>
          <td class="fw-semibold">${a.riskScore}/100</td>
          <td>${UI.badgeHtml(a.severity)}</td>
          <td class="small">${UI.escapeHtml(a.reason)}</td>
          <td>${UI.escapeHtml(a.date)}</td>
          <td>${UI.badgeHtml(a.investigationStatus)}</td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="7" class="text-center text-secondary py-3">No fraud alerts.</td></tr>';
  }

  function renderAnalytics() {
    const alertChartItems =
      state.mode === 'supabase'
        ? UI.buildLast7DaysSeries(
            state.alerts.map((a) => ({ date: a.date, status: a.severity })),
            { mode: 'count', dateKey: 'date' }
          )
        : [
            { label: 'W1', value: 2, variant: 'is-danger' },
            { label: 'W2', value: 4, variant: 'is-danger' },
            { label: 'W3', value: 3, variant: 'is-warning' },
            { label: 'W4', value: 5, variant: 'is-danger' },
          ];

    UI.renderBarChart('bizHighRiskChart', alertChartItems, { valueSuffix: ' alerts' });

    document.getElementById('bizRuleStatsList').innerHTML = state.rules
      .map(
        (r) => `
        <div class="d-flex justify-content-between align-items-center py-2 border-bottom">
          <div>
            <div class="fw-semibold small">${UI.escapeHtml(r.name)}</div>
            <div class="small text-secondary">${UI.escapeHtml(r.threshold)}</div>
          </div>
          ${UI.badgeHtml(r.severity)}
        </div>
      `
      )
      .join('');
  }

  function renderInvestigations() {
    document.getElementById('bizInvTbody').innerHTML = state.investigations
      .map(
        (inv) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(inv.id)}</td>
          <td>${UI.escapeHtml(inv.txnRef)}</td>
          <td class="small">${inv.indicators.map((i) => UI.escapeHtml(i)).join(', ')}</td>
          <td>${UI.badgeHtml(inv.status)}</td>
          <td>${UI.escapeHtml(inv.investigator)}</td>
          <td class="small text-secondary">${UI.escapeHtml(inv.decisionHistory)}</td>
          <td><button type="button" class="btn btn-sm fs-btn-outline" data-inv-id="${UI.escapeHtml(inv.id)}">Manage</button></td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="7" class="text-center text-secondary py-3">No active investigations.</td></tr>';
  }

  function openInvestigationModal(invId) {
    const inv = state.investigations.find((i) => i.id === invId);
    if (!inv) return;

    const isApprovedBiz = state.mode !== 'supabase' || (state.business && state.business.verification_status === 'Approved');
    const txn = state.transactions.find((t) => t.id === inv.txnRef);
    const rulesHtml = (inv.triggeredRules || []).length
      ? inv.triggeredRules.map((r) => `<li><strong>${UI.escapeHtml(r.id)} (${UI.escapeHtml(r.name)})</strong> — ${UI.escapeHtml(r.reason || '')}</li>`).join('')
      : inv.indicators.map((n) => `<li>${UI.escapeHtml(n)}</li>`).join('');

    const body = document.getElementById('invDetailBody');
    body.innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-3">
        <div>
          <strong>${UI.escapeHtml(inv.id)}</strong> &middot; Txn ${UI.escapeHtml(inv.txnRef)}
          ${txn ? `&middot; ${UI.formatCurrency(txn.amount)}` : ''}
          ${inv.riskScore ? `<span class="small text-secondary ms-1">(Score: ${inv.riskScore}/100)</span>` : ''}
        </div>
        ${UI.badgeHtml(inv.status)}
      </div>
      ${txn && txn.riskExplanation ? `<div class="small mb-2"><strong>Risk Explanation:</strong> ${UI.escapeHtml(txn.riskExplanation)}</div>` : ''}
      <div class="mb-3">
        <div class="small fw-semibold text-secondary mb-1">Triggered Rules</div>
        <ul class="small mb-0">${rulesHtml}</ul>
      </div>
      <div class="mb-3">
        <div class="small fw-semibold text-secondary mb-1">Analyst Notes &amp; History</div>
        <ul class="small mb-2">${inv.notes.map((n) => `<li>${UI.escapeHtml(n)}</li>`).join('')}</ul>
      </div>
      <form id="addInvNoteForm" class="d-flex gap-2 mb-3">
        <input type="text" class="form-control fs-form-control" id="newInvNoteInput" placeholder="Add investigation note..." required ${!isApprovedBiz ? 'disabled' : ''}>
        <button type="submit" class="btn fs-btn-outline btn-sm" ${!isApprovedBiz ? 'disabled' : ''}>Add Note</button>
      </form>
      <div class="border-top pt-3">
        <div class="small fw-semibold text-secondary mb-2">Investigation Actions</div>
        ${
          !isApprovedBiz
            ? '<div class="small text-warning">Business verification must be Approved to record investigation decisions.</div>'
            : `<div class="d-flex flex-wrap gap-2">
                 <button type="button" class="btn btn-sm btn-outline-primary" data-biz-inv-decision="Under Investigation">Mark Under Investigation</button>
                 <button type="button" class="btn btn-sm btn-success" data-biz-inv-decision="Clear Transaction">Clear Transaction</button>
                 <button type="button" class="btn btn-sm btn-danger" data-biz-inv-decision="Confirm Suspicious Activity">Confirm Suspicious Activity</button>
                 <button type="button" class="btn btn-sm btn-outline-secondary" data-biz-inv-decision="Close Investigation">Close Investigation</button>
               </div>`
        }
      </div>
    `;

    body.querySelector('#addInvNoteForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isApprovedBiz) return;
      const input = body.querySelector('#newInvNoteInput');
      if (!input.value.trim()) return;
      inv.notes.push(`${new Date().toISOString().slice(0, 10)} — ${input.value.trim()}`);
      if (state.mode === 'supabase') {
        const { error } = await state.client.from('investigations').update({ notes: inv.notes }).eq('id', inv.id);
        if (error) {
          UI.showToast(`Failed to add note: ${error.message}`);
          return;
        }
      }
      openInvestigationModal(inv.id);
      UI.showToast(`Note added to ${inv.id}.`);
    });

    body.querySelectorAll('[data-biz-inv-decision]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.bizInvDecision;
        const noteInput = body.querySelector('#newInvNoteInput');
        const note = noteInput ? noteInput.value.trim() : '';
        if (state.mode === 'supabase') {
          const { error } = await state.client.rpc('resolve_investigation', {
            p_investigation_id: inv.id,
            p_action: action,
            p_note: note || null,
          });
          if (error) {
            UI.showToast(`Action failed: ${error.message}`);
            return;
          }
          await loadBusinessData();
          renderOverview();
          renderTransactions();
          renderAlerts();
          renderInvestigations();
        }
        bootstrap.Modal.getOrCreateInstance(document.getElementById('invDetailModal')).hide();
        UI.showToast(`${inv.id}: ${action}`);
      });
    });

    bootstrap.Modal.getOrCreateInstance(document.getElementById('invDetailModal')).show();
  }

  function renderTeam() {
    document.getElementById('bizTeamTbody').innerHTML = state.team
      .map(
        (m) => `
        <tr>
          <td class="fw-semibold">${UI.escapeHtml(m.name)}</td>
          <td>${UI.escapeHtml(m.email)}</td>
          <td>${UI.escapeHtml(m.role)}</td>
          <td>${UI.badgeHtml(m.status)}</td>
        </tr>
      `
      )
      .join('') || '<tr><td colspan="4" class="text-center text-secondary py-3">No team members added yet.</td></tr>';
  }

  function initExportsAndForms() {
    document.getElementById('exportReportBtn').addEventListener('click', () => {
      const type = document.getElementById('reportTypeSelect').value;
      const csvRows = ['ID,Details,Status'];
      if (type === 'transactions') {
        state.transactions.forEach((t) => csvRows.push(`${t.id},"${t.merchant} ($${t.amount})",${t.status}`));
      } else if (type === 'alerts') {
        state.alerts.forEach((a) => csvRows.push(`${a.id},"${a.reason}",${a.severity}`));
      } else {
        state.rules.forEach((r) => csvRows.push(`${r.id},"${r.name}",${r.severity}`));
      }
      const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fraudsentinel-${type}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
      UI.showToast(`Exported ${type} CSV report.`);
    });

    document.getElementById('inviteMemberForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('invMemberName').value.trim();
      const email = document.getElementById('invMemberEmail').value.trim();
      const role = document.getElementById('invMemberRole').value;
      if (!name || !email) return;

      if (state.mode === 'supabase' && state.business) {
        const { error } = await state.client.from('business_team_members').insert({
          business_id: state.business.id,
          name,
          email,
          role,
          access_status: 'Invited',
        });
        if (error) {
          UI.showToast(`Invite failed: ${error.message}`);
          return;
        }
        await loadBusinessData();
      } else {
        state.team.push({
          id: `USR-0${state.team.length + 1}`,
          name,
          email,
          role,
          status: 'Invited',
        });
      }

      renderTeam();
      e.target.reset();
      bootstrap.Modal.getOrCreateInstance(document.getElementById('inviteMemberModal')).hide();
      UI.showToast(`Invitation queued for ${name}.`);
    });

    document.getElementById('bizSettingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.mode === 'supabase' && state.business) {
        const { error } = await state.client
          .from('businesses')
          .update({
            business_name: document.getElementById('setBizName').value.trim(),
            business_email: document.getElementById('setAlertEmail').value.trim(),
            auto_hold_high_risk: document.getElementById('setAutoHold').checked,
          })
          .eq('id', state.business.id);
        if (error) {
          UI.showToast(`Update failed: ${error.message}`);
          return;
        }
      }
      UI.showToast('Business settings saved.');
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    UI.initSidebarToggle();
    const switcher = UI.initViewSwitcher();

    const ctx = await UI.initSessionContext('business');
    if (ctx.mode === 'redirecting') return;

    state.mode = ctx.mode;
    state.client = ctx.client;
    state.user = ctx.user;

    await loadBusinessData();

    document.querySelectorAll('[data-quick-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switcher.switchTo(btn.dataset.quickNav));
    });

    renderOverview();
    renderTransactions();
    renderAlerts();
    renderAnalytics();
    renderInvestigations();
    renderTeam();
    initExportsAndForms();

    document.getElementById('bizTxnSearch').addEventListener('input', (e) => {
      state.search = e.target.value;
      state.page = 1;
      renderTransactions();
    });
    document.getElementById('bizTxnDate').addEventListener('change', (e) => {
      state.date = e.target.value;
      state.page = 1;
      renderTransactions();
    });
    document.getElementById('bizTxnStatus').addEventListener('change', (e) => {
      state.status = e.target.value;
      state.page = 1;
      renderTransactions();
    });
    document.getElementById('bizTxnRisk').addEventListener('change', (e) => {
      state.risk = e.target.value;
      state.page = 1;
      renderTransactions();
    });
    document.getElementById('bizTxnPrev').addEventListener('click', () => {
      if (state.page > 1) {
        state.page -= 1;
        renderTransactions();
      }
    });
    document.getElementById('bizTxnNext').addEventListener('click', () => {
      state.page += 1;
      renderTransactions();
    });

    document.querySelectorAll('.fs-sortable-th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (state.sortBy === key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortBy = key;
          state.sortDir = 'asc';
        }
        renderTransactions();
      });
    });

    document.addEventListener('click', (e) => {
      const invBtn = e.target.closest('[data-inv-id]');
      if (invBtn) openInvestigationModal(invBtn.dataset.invId);

      const txnBtn = e.target.closest('[data-view-txn]');
      if (txnBtn) {
        const txn = state.transactions.find((t) => t.id === txnBtn.dataset.viewTxn);
        if (txn) UI.showToast(`${txn.id}: ${txn.merchant} (${UI.formatCurrency(txn.amount)}) — ${txn.status}`);
      }
    });
  });
})();
