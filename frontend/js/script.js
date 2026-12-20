/**
 * FraudSentinel - Public Landing Page Interactions
 * Vanilla JavaScript (ES6+)
 * Presentation-layer only; structured for future modular expansion.
 */

(function () {
  'use strict';

  /**
   * Initialize sticky header shadow on scroll.
   */
  function initStickyHeader() {
    const header = document.getElementById('siteHeader');
    if (!header) return;

    const updateHeaderState = () => {
      header.classList.toggle('is-scrolled', window.scrollY > 12);
    };

    updateHeaderState();
    window.addEventListener('scroll', updateHeaderState, { passive: true });
  }

  /**
   * Initialize active navigation state tracking using IntersectionObserver.
   */
  function initActiveNavTracking() {
    const navLinks = document.querySelectorAll('.fs-nav-link[data-section]');
    if (!navLinks.length) return;

    const sections = Array.from(navLinks)
      .map((link) => document.getElementById(link.dataset.section))
      .filter(Boolean);

    const setActiveLink = (sectionId) => {
      navLinks.forEach((link) => {
        const isMatch = link.dataset.section === sectionId;
        link.classList.toggle('active', isMatch);
        if (isMatch) {
          link.setAttribute('aria-current', 'page');
        } else {
          link.removeAttribute('aria-current');
        }
      });
    };

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              setActiveLink(entry.target.id);
            }
          });
        },
        {
          rootMargin: '-25% 0px -60% 0px',
          threshold: 0.01,
        }
      );

      sections.forEach((section) => observer.observe(section));
    }

    navLinks.forEach((link) => {
      link.addEventListener('click', () => {
        setActiveLink(link.dataset.section);
      });
    });
  }

  /**
   * Collapse mobile navigation menu after clicking a link or action button.
   */
  function initMobileMenuAutoClose() {
    const navCollapse = document.getElementById('primaryNav');
    if (!navCollapse || typeof bootstrap === 'undefined') return;

    const interactiveItems = navCollapse.querySelectorAll('a, button');
    interactiveItems.forEach((item) => {
      item.addEventListener('click', () => {
        if (navCollapse.classList.contains('show')) {
          const bsCollapse = bootstrap.Collapse.getOrCreateInstance(navCollapse);
          bsCollapse.hide();
        }
      });
    });
  }

  /**
   * Enable keyboard and click selection state on platform feature cards.
   */
  function initFeatureCards() {
    const cards = document.querySelectorAll('.fs-feature-card');
    if (!cards.length) return;

    const toggleCard = (selectedCard) => {
      const wasActive = selectedCard.classList.contains('is-active');
      cards.forEach((card) => card.classList.remove('is-active'));
      if (!wasActive) {
        selectedCard.classList.add('is-active');
      }
    };

    cards.forEach((card) => {
      card.addEventListener('click', () => toggleCard(card));
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggleCard(card);
        }
      });
    });
  }

  /**
   * Wire placeholder triggers to an informational modal for upcoming portals/pages.
   */
  function initPlaceholderModal() {
    const modalEl = document.getElementById('placeholderModal');
    const titleEl = document.getElementById('placeholderModalTitle');
    const descEl = document.getElementById('placeholderModalDesc');

    if (!modalEl || !titleEl || !descEl || typeof bootstrap === 'undefined') return;

    const modalInstance = bootstrap.Modal.getOrCreateInstance(modalEl);
    const triggers = document.querySelectorAll('[data-placeholder-trigger]');

    triggers.forEach((trigger) => {
      trigger.addEventListener('click', (event) => {
        event.preventDefault();
        const title = trigger.dataset.placeholderTitle || 'Upcoming Feature';
        const desc =
          trigger.dataset.placeholderDesc ||
          'This module is planned for a future development phase.';

        titleEl.textContent = title;
        descEl.textContent = desc;
        modalInstance.show();
      });
    });
  }

  /**
   * Subtle scroll-reveal entrance animations for cards and workflow steps.
   */
  function initScrollReveal() {
    const targets = document.querySelectorAll(
      '.fs-feature-card, .fs-workflow-step, .fs-solution-card, .fs-security-item, .fs-cta-card'
    );
    if (!targets.length) return;

    const prefersReducedMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion || !('IntersectionObserver' in window)) return;

    targets.forEach((el) => el.classList.add('fs-reveal-pending'));

    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.remove('fs-reveal-pending');
            entry.target.classList.add('fs-reveal-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -30px 0px' }
    );

    targets.forEach((el) => revealObserver.observe(el));
  }

  /**
   * Animated fraud-detection network canvas behind the hero section.
   * Renders moving transaction nodes, connection lines, and verification pulses.
   */
  function initHeroNetworkCanvas() {
    const canvas = document.getElementById('heroNetworkCanvas');
    if (!canvas || !canvas.getContext) return;

    const prefersReducedMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const ctx = canvas.getContext('2d');
    let width = 0;
    let height = 0;
    let nodes = [];
    let packets = [];
    let rafId = null;

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(300, rect.width);
      height = Math.max(300, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const nodeCount = Math.max(18, Math.min(36, Math.floor((width * height) / 28000)));
      nodes = Array.from({ length: nodeCount }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.45,
        vy: (Math.random() - 0.5) * 0.45,
        r: 1.8 + Math.random() * 2,
        isTeal: Math.random() > 0.35,
      }));
      packets = [];
    }

    function step() {
      ctx.clearRect(0, 0, width, height);

      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 0 || n.x > width) n.vx *= -1;
        if (n.y < 0 || n.y > height) n.vy *= -1;
      }

      const maxDist = 155;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist < maxDist) {
            const alpha = (1 - dist / maxDist) * 0.24;
            ctx.strokeStyle = `rgba(32, 180, 134, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();

            if (packets.length < 14 && Math.random() < 0.0022) {
              packets.push({ a, b, t: 0, speed: 0.012 + Math.random() * 0.012, alert: Math.random() < 0.18 });
            }
          }
        }
      }

      for (let i = packets.length - 1; i >= 0; i--) {
        const p = packets[i];
        p.t += p.speed;
        if (p.t >= 1) {
          packets.splice(i, 1);
          continue;
        }
        const x = p.a.x + (p.b.x - p.a.x) * p.t;
        const y = p.a.y + (p.b.y - p.a.y) * p.t;
        ctx.fillStyle = p.alert ? 'rgba(245, 158, 11, 0.95)' : 'rgba(94, 234, 212, 0.95)';
        ctx.beginPath();
        ctx.arc(x, y, p.alert ? 3.2 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const n of nodes) {
        ctx.fillStyle = n.isTeal ? 'rgba(45, 212, 191, 0.72)' : 'rgba(148, 163, 184, 0.55)';
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(step);
    }

    resize();
    step();
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      } else if (!document.hidden && !rafId) {
        step();
      }
    });
  }

  /**
   * Set current year in footer copyright notice.
   */
  function initFooterYear() {
    const yearEl = document.getElementById('currentYear');
    if (yearEl) {
      yearEl.textContent = String(new Date().getFullYear());
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initStickyHeader();
    initActiveNavTracking();
    initMobileMenuAutoClose();
    initFeatureCards();
    initPlaceholderModal();
    initScrollReveal();
    initHeroNetworkCanvas();
    initFooterYear();
  });
})();
