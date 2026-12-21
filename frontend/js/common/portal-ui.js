/**
 * FraudSentinel - Shared Portal Shell & Reusable UI Helpers
 */

window.FraudSentinelPortal = (function () {
  'use strict';

  /**
   * Initialize responsive sidebar toggle & backdrop.
   */
  function initSidebarToggle() {
    const sidebar = document.getElementById('portalSidebar');
    const toggleBtn = document.getElementById('sidebarToggleBtn');
    const backdrop = document.getElementById('sidebarBackdrop');
    if (!sidebar || !toggleBtn || !backdrop) return;

    const closeSidebar = () => {
      sidebar.classList.remove('open');
      backdrop.classList.remove('show');
    };

    toggleBtn.addEventListener('click', () => {
      const isOpen = sidebar.classList.toggle('open');
      backdrop.classList.toggle('show', isOpen);
    });

    backdrop.addEventListener('click', closeSidebar);
    sidebar.querySelectorAll('.fs-sidebar-link').forEach((link) => {
      link.addEventListener('click', () => {
        if (window.innerWidth < 992) closeSidebar();
      });
    });
  }

  /**
   * Initialize SPA-style view switching inside a portal with URL hash history support.
   */
  function initViewSwitcher(onViewChange) {
    const navButtons = document.querySelectorAll('.fs-sidebar-link[data-view]');
    const sections = document.querySelectorAll('.fs-portal-view[data-view-section]');
    const breadcrumbEl = document.getElementById('breadcrumbCurrent');
    const validViews = new Set(Array.from(navButtons).map((b) => b.dataset.view));

    function switchTo(viewId, { updateHash = true } = {}) {
      if (!validViews.has(viewId)) return;
      navButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.view === viewId);
      });
      sections.forEach((sec) => {
        sec.classList.toggle('d-none', sec.dataset.viewSection !== viewId);
      });
      const activeBtn = Array.from(navButtons).find((b) => b.dataset.view === viewId);
      if (breadcrumbEl && activeBtn) {
        breadcrumbEl.textContent = activeBtn.textContent.trim();
      }
      if (updateHash && window.location.hash !== `#${viewId}`) {
        history.pushState({ viewId }, '', `#${viewId}`);
      }
      if (typeof onViewChange === 'function') {
        onViewChange(viewId);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    navButtons.forEach((btn) => {
      btn.addEventListener('click', () => switchTo(btn.dataset.view));
    });

    window.addEventListener('popstate', () => {
      const hashView = window.location.hash.replace('#', '');
      if (hashView && validViews.has(hashView)) {
        switchTo(hashView, { updateHash: false });
      } else if (navButtons.length) {
        switchTo(navButtons[0].dataset.view, { updateHash: false });
      }
    });

    const initialHash = window.location.hash.replace('#', '');
    if (initialHash && validViews.has(initialHash)) {
      switchTo(initialHash, { updateHash: false });
    }

    return { switchTo };
  }

  /**
   * Smoothly animate a dashboard numeric KPI to its real target value.
   */
  const activeCounterFrames = new WeakMap();

  function animateNumber(elOrId, targetValue, options = {}) {
    const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
    if (!el) return;

    const target = Number(targetValue);
    const safeTarget = Number.isFinite(target) ? target : 0;
    const format = options.format || 'integer';
    const duration = typeof options.duration === 'number' ? options.duration : 780;
    const delay = typeof options.delay === 'number' ? options.delay : 0;

    const formatOut = (val) => {
      if (format === 'currency') return formatCurrency(val);
      if (format === 'percent') return `${Math.round(val)}%`;
      if (format === 'decimal') return Number(val).toFixed(options.decimals ?? 1);
      return Math.round(val).toLocaleString('en-US');
    };

    const prevRaw = el.dataset.counterValue;
    const startValue = prevRaw !== undefined && Number.isFinite(Number(prevRaw)) ? Number(prevRaw) : 0;

    const existingFrame = activeCounterFrames.get(el);
    if (existingFrame) cancelAnimationFrame(existingFrame);

    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || startValue === safeTarget) {
      el.textContent = formatOut(safeTarget);
      el.dataset.counterValue = String(safeTarget);
      return;
    }

    const startTime = performance.now() + delay;

    function tick(now) {
      if (now < startTime) {
        activeCounterFrames.set(el, requestAnimationFrame(tick));
        return;
      }
      const progress = Math.min(1, (now - startTime) / duration);
      // Cubic ease-out for calm, executive counting
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startValue + (safeTarget - startValue) * eased;
      el.textContent = formatOut(current);

      if (progress < 1) {
        activeCounterFrames.set(el, requestAnimationFrame(tick));
      } else {
        el.textContent = formatOut(safeTarget);
        el.dataset.counterValue = String(safeTarget);
        activeCounterFrames.delete(el);
      }
    }

    activeCounterFrames.set(el, requestAnimationFrame(tick));
  }

  /**
   * Show a non-intrusive toast notification with smooth exit & duplicate suppression.
   */
  function showToast(message) {
    let container = document.getElementById('fsToastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'fsToastContainer';
      container.className = 'fs-toast-container';
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }

    // Avoid duplicate stacked toasts with identical text
    const existing = Array.from(container.querySelectorAll('.fs-toast span')).some(
      (s) => s.textContent === message
    );
    if (existing) return;

    const toast = document.createElement('div');
    toast.className = 'fs-toast';
    toast.innerHTML = `<i class="bi bi-check-circle-fill text-success" aria-hidden="true"></i><span></span>`;
    toast.querySelector('span').textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('is-leaving');
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  /**
   * Render a semantic status or severity badge.
   */
  function badgeHtml(label) {
    const val = String(label || '').toLowerCase();
    let cls = 'fs-badge-neutral';
    if (['approved', 'low', 'active', 'resolved', 'success', 'verified', 'closed', 'cleared as legitimate'].includes(val)) {
      cls = 'fs-badge-success';
    } else if (['pending', 'medium', 'under review', 'in review', 'pending verification', 'invited'].includes(val)) {
      cls = 'fs-badge-warning';
    } else if (['flagged', 'high', 'open', 'rejected', 'error'].includes(val)) {
      cls = 'fs-badge-danger';
    } else if (['current session', 'recorded'].includes(val)) {
      cls = 'fs-badge-info';
    }
    return `<span class="fs-badge ${cls}">${escapeHtml(label)}</span>`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatCurrency(amount) {
    return '$' + Number(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /**
   * Render an interactive, animated bar chart inside a container.
   */
  function renderBarChart(containerId, items, options = {}) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const prefix = options.valuePrefix || '';
    const suffix = options.valueSuffix || '';
    const maxVal = Math.max(...items.map((i) => i.value), 1);

    el.innerHTML = items
      .map((item, idx) => {
        const pct = Math.max(10, Math.round((item.value / maxVal) * 100));
        const variant = item.variant ? ` ${item.variant}` : '';
        const formatted = item.formattedValue || `${prefix}${Number(item.value || 0).toLocaleString('en-US')}${suffix}`;
        const delayMs = idx * 55;
        return `
          <div class="fs-bar-col" tabindex="0" role="button" aria-label="${escapeHtml(item.label)}: ${escapeHtml(formatted)}" style="--bar-delay: ${delayMs}ms">
            <span class="fs-bar-tooltip">${escapeHtml(item.label)} &middot; ${escapeHtml(formatted)}</span>
            <div class="fs-bar-track">
              <div class="fs-bar-fill${variant}" style="height: ${pct}%"></div>
            </div>
            <span class="fs-bar-label">${escapeHtml(item.label)}</span>
          </div>
        `;
      })
      .join('');

    const cols = el.querySelectorAll('.fs-bar-col');
    cols.forEach((col) => {
      col.addEventListener('click', (e) => {
        e.stopPropagation();
        const wasActive = col.classList.contains('is-active');
        cols.forEach((c) => c.classList.remove('is-active'));
        if (!wasActive) {
          col.classList.add('is-active');
          el.classList.add('has-active');
        } else {
          el.classList.remove('has-active');
        }
      });
    });

    if (!el.dataset.chartOutsideBound) {
      el.dataset.chartOutsideBound = 'true';
      document.addEventListener('click', () => {
        el.classList.remove('has-active');
        el.querySelectorAll('.fs-bar-col.is-active').forEach((c) => c.classList.remove('is-active'));
      });
    }
  }

  /**
   * Initialize Supabase session guard & logout handlers.
   * Falls back cleanly to mock mode only if supabase-config.js has no URL/key yet.
   * @param {'customer'|'business'|'admin'} expectedRole
   */
  async function initSessionContext(expectedRole) {
    const supa = window.FraudSentinelSupabase;
    const pill = document.querySelector('.fs-demo-pill');
    const logoutLinks = document.querySelectorAll('[data-logout-action]');

    if (!supa || !supa.isConfigured()) {
      if (pill) {
        pill.innerHTML = '<i class="bi bi-database-dash" aria-hidden="true"></i> Local Preview (Add Supabase Keys)';
      }
      return { mode: 'mock', client: null, user: null, profile: null };
    }

    const client = supa.getClient();
    const { data: sessionData } = await client.auth.getSession();
    const session = sessionData ? sessionData.session : null;

    if (!session || !session.user) {
      const loginPath = expectedRole === 'business' ? '../auth/business-login.html' : '../auth/customer-login.html';
      window.location.href = loginPath;
      return { mode: 'redirecting', client, user: null, profile: null };
    }

    const { data: profile } = await client
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .single();

    if (profile && profile.role && expectedRole && profile.role !== expectedRole) {
      if (profile.role === 'admin') {
        window.location.href = '../admin/dashboard.html';
        return { mode: 'redirecting', client, user: session.user, profile };
      }
      if (profile.role === 'business') {
        window.location.href = '../business/dashboard.html';
        return { mode: 'redirecting', client, user: session.user, profile };
      }
      window.location.href = '../customer/dashboard.html';
      return { mode: 'redirecting', client, user: session.user, profile };
    }

    if (profile && (profile.full_name || profile.email)) {
      const displayName = (profile.full_name || profile.email).trim();
      const nameEl = document.querySelector('.fs-profile-btn .d-none.d-sm-inline');
      const avatarEl = document.querySelector('.fs-profile-btn .fs-avatar');
      const menuNameEl = document.querySelector('.fs-profile-menu-name');
      const menuEmailEl = document.querySelector('.fs-profile-menu-email');
      const menuRoleEl = document.querySelector('.fs-role-chip');

      if (nameEl) nameEl.textContent = displayName;
      if (menuNameEl) menuNameEl.textContent = displayName;
      if (menuEmailEl && profile.email) menuEmailEl.textContent = profile.email;
      if (menuRoleEl && profile.role) {
        menuRoleEl.textContent = profile.role.charAt(0).toUpperCase() + profile.role.slice(1);
      }
      if (avatarEl) {
        const initials = displayName
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((p) => p[0].toUpperCase())
          .join('');
        avatarEl.textContent = initials || 'FS';
      }
    }

    logoutLinks.forEach((el) => {
      el.addEventListener('click', async (e) => {
        e.preventDefault();
        await client.auth.signOut();
        window.location.href = expectedRole === 'business' ? '../auth/business-login.html' : '../auth/customer-login.html';
      });
    });

    return { mode: 'supabase', client, user: session.user, profile };
  }

  /**
   * Build a 7-day chart series from real timestamped records.
   */
  function buildLast7DaysSeries(records, { mode = 'sum', valueKey = 'amount', dateKey = 'date' } = {}) {
    const days = [];
    const byDay = {};
    const now = new Date();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const isoDay = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { weekday: 'short' });
      const entry = { isoDay, label, value: 0, hasFlagged: false, hasPending: false };
      days.push(entry);
      byDay[isoDay] = entry;
    }

    (records || []).forEach((rec) => {
      const rawDate = String(rec[dateKey] || rec.created_at || rec.timestamp || '').slice(0, 10);
      const bucket = byDay[rawDate];
      if (!bucket) return;
      bucket.value += mode === 'count' ? 1 : Number(rec[valueKey] || 0);
      const status = String(rec.status || rec.result || '').toLowerCase();
      if (status === 'flagged' || status === 'high' || status === 'rejected') bucket.hasFlagged = true;
      else if (status === 'pending' || status === 'medium') bucket.hasPending = true;
    });

    return days.map((d) => ({
      label: d.label,
      value: Math.round(d.value * 100) / 100,
      variant: d.hasFlagged ? 'is-danger' : d.hasPending ? 'is-warning' : d.value > 0 ? 'is-teal' : '',
    }));
  }

  return {
    initSidebarToggle,
    initViewSwitcher,
    initSessionContext,
    animateNumber,
    showToast,
    badgeHtml,
    escapeHtml,
    formatCurrency,
    renderBarChart,
    buildLast7DaysSeries,
  };
})();
