/**
 * FraudSentinel - Customer Portal Controller
 * Connects to Supabase Auth, PostgreSQL, Realtime, and evaluate-transaction Edge Function
 * when supabase-config.js is configured; falls back cleanly to local sample data otherwise.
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
    profile: null,
    page: 1,
    pageSize: 4,
    search: '',
    status: '',
    risk: '',
    alertSearch: '',
    alertStatus: '',
    alertSeverity: '',
    transactions: [],
    alerts: [],
    complaints: [],
    loginActivity: [],
  };

  function mapDbTxn(row) {
    return {
      id: row.id,
      customerRef: row.customer_id,
      merchant: row.merchant,
      amount: Number(row.amount),
      date: (row.created_at || '').slice(0, 16).replace('T', ' '),
      method: row.payment_method,
      device: row.device_indicator,
      status: row.status,
      riskScore: row.risk_score,
      riskLevel: row.risk_level,
      riskExplanation: row.risk_explanation || '',
      triggeredRules: Array.isArray(row.triggered_rules) ? row.triggered_rules : [],
      historicalContext: row.historical_context && typeof row.historical_context === 'object' ? row.historical_context : null,
      evaluatedAt: (row.evaluated_at || row.created_at || '').slice(0, 19).replace('T', ' '),
      indicators: Array.isArray(row.indicators) ? row.indicators : [],
      timeline: Array.isArray(row.timeline) ? row.timeline : [],
    };
  }

  function mapDbAlert(row) {
    return {
      id: row.id,
      txnRef: row.transaction_id,
      type: row.alert_type,
      severity: row.severity,
      riskScore: row.risk_score,
      reason: row.reason,
      date: (row.created_at || '').slice(0, 16).replace('T', ' '),
      description: row.description,
      read: Boolean(row.is_read),
    };
  }

  function mapDbComplaint(row) {
    return {
      id: row.id,
      txnRef: row.transaction_id,
      category: row.category,
      date: (row.created_at || '').slice(0, 10),
      status: row.status,
      notes: row.resolution_notes || 'Pending review.',
    };
  }

  async function loadPortalData() {
    if (state.mode !== 'supabase') {
      state.transactions = Data.transactions.filter((t) => t.customerRef === Data.customerProfile.id);
      state.alerts = Data.alerts.map((a) => ({ ...a }));
      state.complaints = Data.complaints.map((c) => ({ ...c }));
      state.loginActivity = Data.customerProfile.loginActivity.map((l) => ({ ...l }));
      return;
    }

    const [txnsRes, alertsRes, cmpRes, logRes] = await Promise.all([
      state.client.from('transactions').select('*').order('created_at', { ascending: false }),
      state.client.from('fraud_alerts').select('*').order('created_at', { ascending: false }),
      state.client.from('complaints').select('*').order('created_at', { ascending: false }),
      state.client.from('login_activity').select('*').order('created_at', { ascending: false }).limit(10),
    ]);

    state.transactions = (txnsRes.data || []).map(mapDbTxn);
    state.alerts = (alertsRes.data || []).map(mapDbAlert);
    state.complaints = (cmpRes.data || []).map(mapDbComplaint);
    state.loginActivity = (logRes.data || []).map((l) => ({
      device: l.device,
      location: l.location,
      time: (l.created_at || '').slice(0, 16).replace('T', ' '),
      status: l.status,
    }));

    if (state.profile) {
      const displayName = (state.profile.full_name || state.profile.email || 'User').trim();
      const firstName = displayName.split(/\s+/)[0] || displayName;
      const initials = displayName
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() || '')
        .join('') || 'U';

      const welcomeEl = document.getElementById('customerWelcomeTitle');
      const headerNameEl = document.getElementById('customerHeaderName');
      const avatarEl = document.getElementById('customerAvatar');
      if (welcomeEl) welcomeEl.textContent = `Welcome back, ${firstName}`;
      if (headerNameEl) headerNameEl.textContent = displayName;
      if (avatarEl) avatarEl.textContent = initials;

      const heroAvatarEl = document.getElementById('profHeroAvatar');
      const heroNameEl = document.getElementById('profHeroName');
      const heroEmailEl = document.getElementById('profHeroEmail');
      const heroRoleEl = document.getElementById('profHeroRole');
      const memberSinceEl = document.getElementById('profMemberSince');
      const summaryRoleEl = document.getElementById('profSummaryRole');
      const roleLabel = state.profile.role
        ? state.profile.role.charAt(0).toUpperCase() + state.profile.role.slice(1)
        : 'Customer';

      if (heroAvatarEl) heroAvatarEl.textContent = initials;
      if (heroNameEl) heroNameEl.textContent = displayName;
      if (heroEmailEl) heroEmailEl.textContent = state.profile.email || '—';
      if (heroRoleEl) heroRoleEl.textContent = roleLabel;
      if (summaryRoleEl) summaryRoleEl.textContent = roleLabel;
      if (memberSinceEl && state.profile.created_at) {
        const joined = new Date(state.profile.created_at).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
        memberSinceEl.textContent = `Member since ${joined}`;
      }

      const statTxnsEl = document.getElementById('profStatTxns');
      const statAlertsEl = document.getElementById('profStatAlerts');
      const statCmpEl = document.getElementById('profStatComplaints');
      if (statTxnsEl) statTxnsEl.textContent = state.transactions.length;
      if (statAlertsEl) statAlertsEl.textContent = state.alerts.length;
      if (statCmpEl) statCmpEl.textContent = state.complaints.length;

      document.getElementById('profName').value = state.profile.full_name || '';
      document.getElementById('profEmail').value = state.profile.email || '';
      document.getElementById('profMobile').value = state.profile.mobile || '';
      document.getElementById('pref2fa').checked = Boolean(state.profile.two_factor_enabled);
      document.getElementById('prefEmailAlerts').checked = Boolean(state.profile.alert_email_enabled);
      document.getElementById('prefSmsAlerts').checked = Boolean(state.profile.alert_sms_enabled);
    }
  }

  function renderOverview() {
    document.getElementById('statTotalTxns').textContent = state.transactions.length;
    document.getElementById('statApprovedTxns').textContent = state.transactions.filter((t) => t.status === 'Approved').length;
    document.getElementById('statPendingTxns').textContent = state.transactions.filter((t) => t.status === 'Pending').length;
    document.getElementById('statFlaggedTxns').textContent = state.transactions.filter((t) => t.status === 'Flagged').length;

    const chartItems =
      state.mode === 'supabase'
        ? UI.buildLast7DaysSeries(state.transactions, { mode: 'sum', valueKey: 'amount', dateKey: 'date' })
        : [
            { label: 'Mon', value: 320 },
            { label: 'Tue', value: 148 },
            { label: 'Wed', value: 490 },
            { label: 'Thu', value: 2450, variant: 'is-danger' },
            { label: 'Fri', value: 620, variant: 'is-warning' },
            { label: 'Sat', value: 180, variant: 'is-teal' },
            { label: 'Sun', value: 260, variant: 'is-teal' },
          ];

    UI.renderBarChart('customerActivityChart', chartItems, { valuePrefix: '$' });

    const alertsBox = document.getElementById('overviewAlertsList');
    if (!state.alerts.length) {
      alertsBox.innerHTML = '<div class="small text-secondary">No security alerts recorded.</div>';
    } else {
      alertsBox.innerHTML = state.alerts
        .slice(0, 3)
        .map(
          (a) => `
          <div class="p-2 mb-2 rounded border bg-light">
            <div class="d-flex justify-content-between align-items-center mb-1">
              <strong class="small">${UI.escapeHtml(a.type)}</strong>
              ${UI.badgeHtml(a.severity)}
            </div>
            <div class="small text-secondary">${UI.escapeHtml(a.description)}</div>
          </div>
        `
        )
        .join('');
    }

    const tbody = document.getElementById('overviewTxnTbody');
    if (!state.transactions.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="text-center text-secondary py-3">No transactions yet. Click "Simulate Payment" to test rule evaluation.</td></tr>';
    } else {
      tbody.innerHTML = state.transactions
        .slice(0, 4)
        .map(
          (t) => `
          <tr>
            <td class="fw-semibold">${UI.escapeHtml(t.id)}</td>
            <td>${UI.escapeHtml(t.date)}</td>
            <td>${UI.escapeHtml(t.merchant)}</td>
            <td class="fw-semibold">${UI.formatCurrency(t.amount)}</td>
            <td>${UI.badgeHtml(t.status)}</td>
            <td>${UI.badgeHtml(t.riskLevel)}</td>
            <td><button type="button" class="btn btn-sm fs-btn-outline" data-txn-id="${UI.escapeHtml(t.id)}">View</button></td>
          </tr>
        `
        )
        .join('');
    }
  }

  function renderTransactionsTable() {
    const filtered = state.transactions.filter((t) => {
      const q = state.search.toLowerCase();
      const matchQuery = !q || t.id.toLowerCase().includes(q) || t.merchant.toLowerCase().includes(q);
      const matchStatus = !state.status || t.status === state.status;
      const matchRisk = !state.risk || t.riskLevel === state.risk;
      return matchQuery && matchStatus && matchRisk;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;

    const start = (state.page - 1) * state.pageSize;
    const paged = filtered.slice(start, start + state.pageSize);
    const tbody = document.getElementById('customerTxnTbody');

    if (!paged.length) {
      tbody.innerHTML = `<tr><td colspan="7"><div class="fs-empty-state"><i class="bi bi-search"></i>No matching transactions found.</div></td></tr>`;
    } else {
      tbody.innerHTML = paged
        .map(
          (t) => `
          <tr>
            <td class="fw-semibold">${UI.escapeHtml(t.id)}</td>
            <td>${UI.escapeHtml(t.date)}</td>
            <td>${UI.escapeHtml(t.merchant)}</td>
            <td class="fw-semibold">${UI.formatCurrency(t.amount)}</td>
            <td>${UI.badgeHtml(t.status)}</td>
            <td>${UI.badgeHtml(t.riskLevel)}</td>
            <td><button type="button" class="btn btn-sm fs-btn-outline" data-txn-id="${UI.escapeHtml(t.id)}">Details</button></td>
          </tr>
        `
        )
        .join('');
    }

    document.getElementById('txnPaginationInfo').textContent = `Page ${state.page} of ${totalPages} (${filtered.length} records)`;
    document.getElementById('txnPrevPage').disabled = state.page <= 1;
    document.getElementById('txnNextPage').disabled = state.page >= totalPages;
  }

  function openTxnModal(txnId) {
    const txn = state.transactions.find((t) => t.id === txnId);
    if (!txn) return;

    const hist = txn.historicalContext;
    const histHtml = hist
      ? `<div class="mb-3 p-2 rounded border bg-light small">
           <div class="fw-semibold text-uppercase text-secondary mb-1">Historical Behaviour Snapshot</div>
           <div>Prior Txns: <strong>${Number(hist.total_previous_txns || 0)}</strong> &middot; Historical Avg: <strong>${UI.formatCurrency(hist.historical_avg_amount || 0)}</strong> &middot; Recent (10m): <strong>${Number(hist.recent_10m_txns || 0)}</strong> &middot; Recognized Device: <strong>${hist.recognized_device ? 'Yes' : 'No'}</strong></div>
         </div>`
      : '';

    const rulesHtml = txn.triggeredRules && txn.triggeredRules.length
      ? txn.triggeredRules
          .map(
            (r) => `<li><strong>${UI.escapeHtml(r.id || '')} (${UI.escapeHtml(r.name || '')})</strong> +${Number(r.points || 0)} pts — ${UI.escapeHtml(r.reason || '')}</li>`
          )
          .join('')
      : txn.indicators.map((ind) => `<li>${UI.escapeHtml(ind)}</li>`).join('');

    const modalBody = document.getElementById('txnDetailBody');
    modalBody.innerHTML = `
      <div class="row g-3 mb-3">
        <div class="col-sm-6">
          <div class="small text-secondary">Transaction Reference</div>
          <div class="fw-bold">${UI.escapeHtml(txn.id)}</div>
        </div>
        <div class="col-sm-6">
          <div class="small text-secondary">Amount &amp; Evaluated At</div>
          <div class="fw-bold">${UI.formatCurrency(txn.amount)} &middot; ${UI.escapeHtml(txn.evaluatedAt || txn.date)}</div>
        </div>
        <div class="col-sm-6">
          <div class="small text-secondary">Payment Method &amp; Device</div>
          <div>${UI.escapeHtml(txn.method)} &middot; ${UI.escapeHtml(txn.device)}</div>
        </div>
        <div class="col-sm-6">
          <div class="small text-secondary">Status &amp; Rule Risk Score</div>
          <div>${UI.badgeHtml(txn.status)} ${UI.badgeHtml(txn.riskLevel)} <span class="small text-secondary ms-1">(Score: ${txn.riskScore}/100)</span></div>
        </div>
      </div>
      ${txn.riskExplanation ? `<div class="mb-3 small"><strong>Risk Explanation:</strong> ${UI.escapeHtml(txn.riskExplanation)}</div>` : ''}
      ${histHtml}
      <div class="mb-3">
        <div class="small fw-semibold text-uppercase text-secondary mb-1">Triggered Rules &amp; Indicators</div>
        <ul class="small mb-0">${rulesHtml}</ul>
      </div>
      <div>
        <div class="small fw-semibold text-uppercase text-secondary mb-2">Transaction Timeline</div>
        <div class="fs-timeline">
          ${txn.timeline
            .map(
              (item) => `
              <div class="fs-timeline-item">
                <div class="small fw-semibold">${UI.escapeHtml(item.time)}</div>
                <div class="small text-secondary">${UI.escapeHtml(item.event)}</div>
              </div>
            `
            )
            .join('')}
        </div>
      </div>
    `;

    bootstrap.Modal.getOrCreateInstance(document.getElementById('txnDetailModal')).show();
  }

  function renderAlerts() {
    const filteredAlerts = state.alerts.filter((a) => {
      const q = state.alertSearch.toLowerCase();
      const matchQ =
        !q ||
        a.id.toLowerCase().includes(q) ||
        String(a.txnRef || '').toLowerCase().includes(q) ||
        String(a.reason || a.description || '').toLowerCase().includes(q);
      const matchStatus =
        !state.alertStatus ||
        (state.alertStatus === 'unread' && !a.read) ||
        (state.alertStatus === 'read' && a.read);
      const matchSeverity = !state.alertSeverity || a.severity === state.alertSeverity;
      return matchQ && matchStatus && matchSeverity;
    });

    const tbody = document.getElementById('customerAlertsTbody');
    if (!filteredAlerts.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center text-secondary py-3">No security alerts match the active filters.</td></tr>';
    } else {
      tbody.innerHTML = filteredAlerts
        .map(
          (a) => `
          <tr>
            <td class="fw-semibold">${UI.escapeHtml(a.id)}</td>
            <td>
              <div class="fw-semibold">${UI.escapeHtml(a.type)}</div>
              <div class="small text-secondary">${UI.escapeHtml(a.description)}</div>
            </td>
            <td>${UI.badgeHtml(a.severity)}</td>
            <td>${UI.escapeHtml(a.date)}</td>
            <td>${a.read ? UI.badgeHtml('Read') : UI.badgeHtml('Unread')}</td>
            <td>
              ${
                a.read
                  ? '<span class="small text-secondary">Acknowledged</span>'
                  : `<button type="button" class="btn btn-sm fs-btn-outline" data-mark-read="${UI.escapeHtml(a.id)}">Mark Read</button>`
              }
            </td>
          </tr>
        `
        )
        .join('');
    }

    const unreadCount = state.alerts.filter((a) => !a.read).length;
    const dot = document.getElementById('notifDot');
    if (dot) dot.classList.toggle('d-none', unreadCount === 0);

    const unreadBadge = document.getElementById('notifUnreadBadge');
    if (unreadBadge) {
      unreadBadge.textContent = unreadCount;
      unreadBadge.classList.toggle('d-none', unreadCount === 0);
    }

    const dropList = document.getElementById('notifDropdownList');
    if (dropList) {
      dropList.innerHTML = state.alerts.length
        ? state.alerts
            .slice(0, 6)
            .map((a) => {
              const sev = String(a.severity || '').toLowerCase();
              const iconCls = sev === 'high' ? 'is-high' : sev === 'medium' ? 'is-med' : 'is-low';
              const iconName = sev === 'high' ? 'bi-exclamation-triangle-fill' : sev === 'medium' ? 'bi-shield-exclamation' : 'bi-shield-check';
              return `
                <div class="fs-notif-item ${a.read ? '' : 'is-unread'}">
                  <span class="fs-notif-item-icon ${iconCls}"><i class="bi ${iconName}" aria-hidden="true"></i></span>
                  <div class="flex-grow-1 min-w-0">
                    <div class="d-flex justify-content-between align-items-center gap-2">
                      <span class="fw-semibold small text-truncate">${UI.escapeHtml(a.type)}</span>
                      ${a.read ? '' : '<span class="badge bg-primary-subtle text-primary" style="font-size: 0.62rem;">New</span>'}
                    </div>
                    <div class="small text-secondary text-truncate">${UI.escapeHtml(a.description || a.reason || '')}</div>
                    <div class="text-secondary" style="font-size: 0.7rem;">${UI.escapeHtml(a.date)}</div>
                  </div>
                </div>
              `;
            })
            .join('')
        : `
          <div class="fs-notif-empty">
            <div class="fs-notif-empty-icon"><i class="bi bi-shield-check" aria-hidden="true"></i></div>
            <div class="fw-semibold small text-dark mb-1">All Caught Up</div>
            <div class="small text-secondary">No security alerts right now.</div>
          </div>
        `;
    }
  }

  function renderComplaints() {
    const tbody = document.getElementById('customerComplaintsTbody');
    tbody.innerHTML = state.complaints.length
      ? state.complaints
          .map(
            (c) => `
            <tr>
              <td class="fw-semibold">${UI.escapeHtml(c.id)}</td>
              <td>${UI.escapeHtml(c.txnRef)}</td>
              <td>${UI.escapeHtml(c.category)}</td>
              <td>${UI.escapeHtml(c.date)}</td>
              <td>${UI.badgeHtml(c.status)}</td>
              <td class="small text-secondary">${UI.escapeHtml(c.notes)}</td>
            </tr>
          `
          )
          .join('')
      : '<tr><td colspan="6" class="text-center text-secondary py-3">No complaints submitted.</td></tr>';
  }

  function populateReportTxnSelect() {
    const select = document.getElementById('reportTxnRef');
    select.innerHTML = '<option value="">Select a transaction...</option>';
    state.transactions.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `${t.id} — ${t.merchant} (${UI.formatCurrency(t.amount)})`;
      select.appendChild(opt);
    });
  }

  function initForms() {
    populateReportTxnSelect();

    document.getElementById('suspiciousReportForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const txnRef = document.getElementById('reportTxnRef').value;
      const reason = document.getElementById('reportReason').value;
      const desc = document.getElementById('reportDescription').value.trim();

      if (!txnRef || !reason || desc.length < 10) {
        UI.showToast('Please complete all report fields (minimum 10 characters description).');
        return;
      }

      const newId = `CMP-${Math.floor(200 + Math.random() * 799)}`;
      if (state.mode === 'supabase') {
        const { error } = await state.client.from('complaints').insert({
          id: newId,
          customer_id: state.user.id,
          transaction_id: txnRef,
          category: reason,
          description: desc,
        });
        if (error) {
          UI.showToast(`Error submitting report: ${error.message}`);
          return;
        }
        await loadPortalData();
      } else {
        state.complaints.unshift({
          id: newId,
          txnRef,
          category: reason,
          date: '2026-12-16',
          status: 'Under Review',
          notes: 'Submitted via Customer Portal.',
        });
      }

      renderComplaints();
      e.target.reset();
      UI.showToast('Suspicious activity report submitted.');
    });

    document.getElementById('newTxnForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const merchant = document.getElementById('simMerchant').value.trim();
      const amount = Number(document.getElementById('simAmount').value);
      const method = document.getElementById('simMethod').value;
      const device = document.getElementById('simDevice').value;
      const resultBox = document.getElementById('simEvalResult');
      const submitBtn = document.getElementById('simTxnSubmitBtn');

      if (!merchant || !Number.isFinite(amount) || amount <= 0) {
        UI.showToast('Please enter a valid merchant name and positive amount.');
        return;
      }

      if (resultBox) resultBox.classList.add('d-none');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Submitting...';
      }

      try {
        let evaluatedTxn = null;
        if (state.mode === 'supabase') {
          const { data: fnData, error: fnError } = await state.client.functions.invoke('evaluate-transaction', {
            body: { merchant, amount, payment_method: method, device_indicator: device },
          });

          if (!fnError && fnData && fnData.transaction) {
            evaluatedTxn = fnData.transaction;
          } else {
            const { data: rpcData, error: rpcError } = await state.client.rpc('evaluate_transaction', {
              p_merchant: merchant,
              p_amount: amount,
              p_payment_method: method,
              p_device_indicator: device,
            });
            if (rpcError) {
              UI.showToast(`Evaluation error: ${rpcError.message}`);
              return;
            }
            evaluatedTxn = rpcData ? rpcData.transaction : null;
          }

          await loadPortalData();
        } else {
          const score = amount > 2000 ? 82 : device.includes('Unrecognized') ? 55 : 12;
          const level = score >= 70 ? 'High' : score >= 40 ? 'Medium' : 'Low';
          const status = score >= 70 ? 'Flagged' : score >= 40 ? 'Pending' : 'Approved';
          evaluatedTxn = {
            id: `TXN-${Math.floor(1000 + Math.random() * 9000)}`,
            status,
            risk_score: score,
            risk_level: level,
            risk_explanation: 'Local preview evaluation (connect Supabase for historical intelligence).',
            triggered_rules: [],
            evaluated_at: new Date().toISOString(),
          };
          state.transactions.unshift({
            id: evaluatedTxn.id,
            customerRef: Data.customerProfile.id,
            merchant,
            amount,
            date: '2026-12-16 22:40',
            method,
            device,
            status,
            riskScore: score,
            riskLevel: level,
            riskExplanation: evaluatedTxn.risk_explanation,
            triggeredRules: [],
            evaluatedAt: evaluatedTxn.evaluated_at.slice(0, 19).replace('T', ' '),
            indicators: [evaluatedTxn.risk_explanation],
            timeline: [{ time: '22:40:00', event: `Evaluated as ${status}` }],
          });
        }

        renderOverview();
        renderTransactionsTable();
        renderAlerts();
        populateReportTxnSelect();
        e.target.reset();

        const modalEl = document.getElementById('newTxnModal');
        if (modalEl && typeof bootstrap !== 'undefined') {
          const modalInstance = bootstrap.Modal.getInstance(modalEl) || bootstrap.Modal.getOrCreateInstance(modalEl);
          modalInstance.hide();
        }
        if (resultBox) {
          resultBox.innerHTML = '';
          resultBox.classList.add('d-none');
        }
        if (evaluatedTxn) {
          UI.showToast(`Submitted ${evaluatedTxn.id}: ${evaluatedTxn.status} (${evaluatedTxn.risk_score}/100)`);
        } else {
          UI.showToast('Payment submitted.');
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Submit';
        }
      }
    });

    document.getElementById('customerProfileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const updatedName = document.getElementById('profName').value.trim();
      const updatedMobile = document.getElementById('profMobile').value.trim();
      if (state.mode === 'supabase') {
        const { error } = await state.client
          .from('profiles')
          .update({
            full_name: updatedName,
            mobile: updatedMobile,
            updated_at: new Date().toISOString(),
          })
          .eq('id', state.user.id);
        if (error) {
          UI.showToast(`Profile update failed: ${error.message}`);
          return;
        }
        if (state.profile) {
          state.profile.full_name = updatedName;
          state.profile.mobile = updatedMobile;
          const displayName = (updatedName || state.profile.email || 'User').trim();
          const firstName = displayName.split(/\s+/)[0] || displayName;
          const initials = displayName
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase() || '')
            .join('') || 'U';
          const welcomeEl = document.getElementById('customerWelcomeTitle');
          const headerNameEl = document.getElementById('customerHeaderName');
          const avatarEl = document.getElementById('customerAvatar');
          if (welcomeEl) welcomeEl.textContent = `Welcome back, ${firstName}`;
          if (headerNameEl) headerNameEl.textContent = displayName;
          if (avatarEl) avatarEl.textContent = initials;

          const heroAvatarEl = document.getElementById('profHeroAvatar');
          const heroNameEl = document.getElementById('profHeroName');
          const menuNameEl = document.querySelector('.fs-profile-menu-name');
          if (heroAvatarEl) heroAvatarEl.textContent = initials;
          if (heroNameEl) heroNameEl.textContent = displayName;
          if (menuNameEl) menuNameEl.textContent = displayName;
        }
      }
      UI.showToast('Profile information saved.');
    });

    ['pref2fa', 'prefEmailAlerts', 'prefSmsAlerts'].forEach((id) => {
      document.getElementById(id).addEventListener('change', async () => {
        if (state.mode === 'supabase') {
          await state.client
            .from('profiles')
            .update({
              two_factor_enabled: document.getElementById('pref2fa').checked,
              alert_email_enabled: document.getElementById('prefEmailAlerts').checked,
              alert_sms_enabled: document.getElementById('prefSmsAlerts').checked,
            })
            .eq('id', state.user.id);
        }
        UI.showToast('Security preference updated.');
      });
    });
  }

  function renderLoginActivity() {
    document.getElementById('loginActivityTbody').innerHTML = state.loginActivity
      .map(
        (l) => `
        <tr>
          <td>${UI.escapeHtml(l.device)}</td>
          <td>${UI.escapeHtml(l.location)}</td>
          <td>${UI.escapeHtml(l.time)}</td>
          <td>${UI.badgeHtml(l.status)}</td>
        </tr>
      `
      )
      .join('');
  }

  function subscribeRealtime() {
    if (state.mode !== 'supabase' || !state.client) return;
    state.client
      .channel('customer-alerts-live')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'fraud_alerts' },
        async () => {
          await loadPortalData();
          renderOverview();
          renderAlerts();
          UI.showToast('New security alert received.');
        }
      )
      .subscribe();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    UI.initSidebarToggle();
    const switcher = UI.initViewSwitcher();

    const ctx = await UI.initSessionContext('customer');
    if (ctx.mode === 'redirecting') return;

    state.mode = ctx.mode;
    state.client = ctx.client;
    state.user = ctx.user;
    state.profile = ctx.profile;

    await loadPortalData();

    document.querySelectorAll('[data-quick-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switcher.switchTo(btn.dataset.quickNav));
    });

    renderOverview();
    renderTransactionsTable();
    renderAlerts();
    renderComplaints();
    renderLoginActivity();
    initForms();
    subscribeRealtime();

    document.getElementById('txnSearchInput').addEventListener('input', (e) => {
      state.search = e.target.value;
      state.page = 1;
      renderTransactionsTable();
    });
    document.getElementById('txnStatusFilter').addEventListener('change', (e) => {
      state.status = e.target.value;
      state.page = 1;
      renderTransactionsTable();
    });
    document.getElementById('txnRiskFilter').addEventListener('change', (e) => {
      state.risk = e.target.value;
      state.page = 1;
      renderTransactionsTable();
    });
    document.getElementById('txnPrevPage').addEventListener('click', () => {
      if (state.page > 1) {
        state.page -= 1;
        renderTransactionsTable();
      }
    });
    document.getElementById('txnNextPage').addEventListener('click', () => {
      state.page += 1;
      renderTransactionsTable();
    });

    const alertSearchEl = document.getElementById('alertSearchInput');
    const alertStatusEl = document.getElementById('alertStatusFilter');
    const alertSeverityEl = document.getElementById('alertSeverityFilter');
    if (alertSearchEl) {
      alertSearchEl.addEventListener('input', (e) => {
        state.alertSearch = e.target.value;
        renderAlerts();
      });
    }
    if (alertStatusEl) {
      alertStatusEl.addEventListener('change', (e) => {
        state.alertStatus = e.target.value;
        renderAlerts();
      });
    }
    if (alertSeverityEl) {
      alertSeverityEl.addEventListener('change', (e) => {
        state.alertSeverity = e.target.value;
        renderAlerts();
      });
    }

    document.addEventListener('click', async (e) => {
      const txnBtn = e.target.closest('[data-txn-id]');
      if (txnBtn) openTxnModal(txnBtn.dataset.txnId);

      const markBtn = e.target.closest('[data-mark-read]');
      if (markBtn) {
        const alertItem = state.alerts.find((a) => a.id === markBtn.dataset.markRead);
        if (alertItem) {
          alertItem.read = true;
          if (state.mode === 'supabase') {
            await state.client.from('fraud_alerts').update({ is_read: true }).eq('id', alertItem.id);
          }
          renderAlerts();
          renderOverview();
          UI.showToast(`Alert ${alertItem.id} marked as read.`);
        }
      }
    });

    document.getElementById('markAllReadBtn').addEventListener('click', async () => {
      state.alerts.forEach((a) => (a.read = true));
      if (state.mode === 'supabase') {
        await state.client.from('fraud_alerts').update({ is_read: true }).eq('customer_id', state.user.id);
      }
      renderAlerts();
      renderOverview();
      UI.showToast('All notifications marked as read.');
    });
  });
})();
