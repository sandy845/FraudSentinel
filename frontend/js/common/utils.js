/**
 * FraudSentinel - Common Frontend Utilities
 * Reusable UI helpers across Authentication, Customer, Business, and Admin portals.
 */

window.FraudSentinelUtils = (function () {
  'use strict';

  /**
   * Toggle password visibility for inputs with [data-password-toggle].
   */
  function initPasswordToggles() {
    const toggleButtons = document.querySelectorAll('[data-password-toggle]');
    toggleButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-password-toggle');
        const input = document.getElementById(targetId);
        const icon = btn.querySelector('i');
        if (!input) return;

        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';
        btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
        btn.setAttribute('aria-pressed', String(isPassword));

        if (icon) {
          icon.classList.toggle('bi-eye', !isPassword);
          icon.classList.toggle('bi-eye-slash', isPassword);
        }
      });
    });
  }

  /**
   * Evaluate password strength on a 0-4 scale.
   * @param {string} password
   * @returns {{ score: number, label: string, levelClass: string }}
   */
  function evaluatePasswordStrength(password) {
    if (!password) {
      return { score: 0, label: 'Enter a password (min. 8 characters)', levelClass: '' };
    }

    let score = 0;
    if (password.length >= 8) score += 1;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
    if (/\d/.test(password)) score += 1;
    if (/[^A-Za-z0-9]/.test(password)) score += 1;

    const map = {
      1: { label: 'Weak — add uppercase, numbers, or symbols', levelClass: 'is-weak' },
      2: { label: 'Fair — add numbers or special characters', levelClass: 'is-fair' },
      3: { label: 'Good — add a special character for stronger security', levelClass: 'is-good' },
      4: { label: 'Strong password', levelClass: 'is-strong' },
    };

    const result = map[score] || { label: 'Too short (minimum 8 characters)', levelClass: 'is-weak' };
    return { score: Math.max(score, password.length > 0 ? 1 : 0), ...result };
  }

  /**
   * Bind a password input to a strength meter UI.
   */
  function bindPasswordStrength(inputId, meterId) {
    const input = document.getElementById(inputId);
    const meter = document.getElementById(meterId);
    if (!input || !meter) return;

    const bars = meter.querySelectorAll('.fs-strength-bar');
    const textEl = meter.querySelector('.fs-strength-text');

    input.addEventListener('input', () => {
      const { score, label, levelClass } = evaluatePasswordStrength(input.value);
      bars.forEach((bar, index) => {
        bar.classList.remove('is-weak', 'is-fair', 'is-good', 'is-strong');
        if (input.value.length > 0 && index < score) {
          bar.classList.add(levelClass);
        }
      });
      if (textEl) {
        textEl.textContent = label;
      }
    });
  }

  /**
   * Validate basic email format.
   */
  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim());
  }

  /**
   * Validate mobile number format (7 to 15 digits with optional +, spaces, hyphens).
   */
  function isValidPhone(phone) {
    const digits = String(phone).replace(/[\s\-()+]/g, '');
    return /^\d{7,15}$/.test(digits);
  }

  /**
   * Set field validation visual state.
   */
  function setFieldValidity(input, isValid, errorMessage) {
    if (!input) return;
    const container = input.closest('.mb-3, .col-sm-6, .col-12') || input.parentElement;
    const feedback = container ? container.querySelector('.invalid-feedback') : null;

    input.classList.toggle('is-invalid', !isValid);
    input.classList.toggle('is-valid', isValid);
    if (feedback && !isValid && errorMessage) {
      feedback.textContent = errorMessage;
    }
  }

  /**
   * Display an inline status banner (success or error).
   */
  function showAlert(containerId, type, message) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const isSuccess = type === 'success';
    const iconClass = isSuccess ? 'bi-check-circle-fill' : 'bi-exclamation-triangle-fill';
    const alertClass = isSuccess ? 'fs-auth-alert-success' : 'fs-auth-alert-error';

    container.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.className = `fs-auth-alert ${alertClass}`;
    wrapper.setAttribute('role', 'alert');

    const icon = document.createElement('i');
    icon.className = `bi ${iconClass}`;
    icon.setAttribute('aria-hidden', 'true');

    const text = document.createElement('div');
    text.textContent = message;

    wrapper.appendChild(icon);
    wrapper.appendChild(text);
    container.appendChild(wrapper);
  }

  function clearAlert(containerId) {
    const container = document.getElementById(containerId);
    if (container) {
      container.innerHTML = '';
    }
  }

  /**
   * Toggle loading spinner state on a submit button.
   */
  function setButtonLoading(button, isLoading, loadingText) {
    if (!button) return;
    if (isLoading) {
      button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>${loadingText || 'Processing...'}`;
    } else {
      button.disabled = false;
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
      }
    }
  }

  return {
    initPasswordToggles,
    evaluatePasswordStrength,
    bindPasswordStrength,
    isValidEmail,
    isValidPhone,
    setFieldValidity,
    showAlert,
    clearAlert,
    setButtonLoading,
  };
})();
