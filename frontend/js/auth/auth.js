/**
 * FraudSentinel - Authentication Controller (Supabase Auth)
 */

(function () {
  'use strict';

  const Utils = window.FraudSentinelUtils;
  const Supa = window.FraudSentinelSupabase;
  if (!Utils) return;

  function requireSupabaseClient() {
    const client = Supa ? Supa.getClient() : null;
    if (!client) {
      Utils.showAlert(
        'authAlertContainer',
        'error',
        'Backend not configured: Please set SUPABASE_URL and SUPABASE_ANON_KEY in frontend/js/supabase-client.js.'
      );
      return null;
    }
    return client;
  }

  function activateOtpVerification(client, { form, email, role, redirectUrl }) {
    const box = document.getElementById('otpVerificationBox');
    const targetEmailEl = document.getElementById('otpTargetEmail');
    const otpForm = document.getElementById('otpVerifyForm');
    const otpInput = document.getElementById('otpCodeInput');
    const verifyBtn = document.getElementById('verifyOtpBtn');
    const resendBtn = document.getElementById('resendOtpBtn');

    if (!box || !otpForm || !otpInput) return false;

    form.classList.add('d-none');
    box.classList.remove('d-none');
    if (targetEmailEl) targetEmailEl.textContent = email;
    otpInput.focus();

    if (!otpForm.dataset.bound) {
      otpForm.dataset.bound = 'true';
      otpForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        Utils.clearAlert('authAlertContainer');
        const token = otpInput.value.trim();
        if (!/^\d{6}$/.test(token)) {
          Utils.showAlert('authAlertContainer', 'error', 'Please enter the 6-digit verification code from your email.');
          return;
        }

        Utils.setButtonLoading(verifyBtn, true, 'Verifying code...');
        try {
          const { error } = await client.auth.verifyOtp({
            email,
            token,
            type: 'signup',
          });
          if (error) {
            Utils.showAlert('authAlertContainer', 'error', error.message);
            return;
          }
          const msg =
            role === 'business'
              ? 'Email verified! Your business is Pending Approval. Opening Business Portal...'
              : 'Email verified! Opening your Customer Portal...';
          Utils.showAlert('authAlertContainer', role === 'business' ? 'warning' : 'success', msg);
          setTimeout(() => {
            window.location.href = role === 'business' ? '../business/dashboard.html?status=pending' : '../customer/dashboard.html';
          }, 600);
        } catch (err) {
          Utils.showAlert('authAlertContainer', 'error', err.message || 'Verification failed.');
        } finally {
          Utils.setButtonLoading(verifyBtn, false);
        }
      });

      if (resendBtn) {
        resendBtn.addEventListener('click', async () => {
          Utils.clearAlert('authAlertContainer');
          Utils.setButtonLoading(resendBtn, true, 'Sending...');
          try {
            const { error } = await client.auth.resend({
              type: 'signup',
              email,
              options: { emailRedirectTo: redirectUrl },
            });
            if (error) {
              Utils.showAlert('authAlertContainer', 'error', error.message);
              return;
            }
            Utils.showAlert('authAlertContainer', 'success', 'A new verification code has been sent to your email.');
          } catch (err) {
            Utils.showAlert('authAlertContainer', 'error', err.message || 'Could not resend code.');
          } finally {
            Utils.setButtonLoading(resendBtn, false);
          }
        });
      }
    }
    return true;
  }

  function initLoginForm() {
    const form = document.getElementById('loginForm');
    if (!form) return;

    const emailInput = document.getElementById('loginEmail');
    const passwordInput = document.getElementById('loginPassword');
    const submitBtn = document.getElementById('loginSubmitBtn');
    const portalType = form.dataset.portalType || 'customer';

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      Utils.clearAlert('authAlertContainer');

      const emailValid = Utils.isValidEmail(emailInput.value);
      const passwordValid = passwordInput.value.trim().length >= 8;

      Utils.setFieldValidity(emailInput, emailValid, 'Please enter a valid email address.');
      Utils.setFieldValidity(passwordInput, passwordValid, 'Password must be at least 8 characters.');

      if (!emailValid || !passwordValid) {
        Utils.showAlert('authAlertContainer', 'error', 'Please fix the highlighted fields before signing in.');
        return;
      }

      const client = requireSupabaseClient();
      if (!client) return;

      Utils.setButtonLoading(submitBtn, true, 'Signing in...');

      try {
        const { data, error } = await client.auth.signInWithPassword({
          email: emailInput.value.trim(),
          password: passwordInput.value,
        });

        if (error) {
          Utils.showAlert('authAlertContainer', 'error', error.message);
          return;
        }

        const userId = data.user ? data.user.id : null;
        let targetUrl = portalType === 'business' ? '../business/dashboard.html' : '../customer/dashboard.html';
        let alertType = 'success';
        let alertMessage = 'Signed in successfully. Redirecting to your portal...';

        if (userId) {
          try {
            const deviceLabel = navigator.userAgent ? navigator.userAgent.slice(0, 80) : 'Web Browser';
            await client.from('login_activity').insert({
              user_id: userId,
              device: deviceLabel,
              location: 'Web Session',
              status: 'Verified',
            });
          } catch (_) {
            // Non-blocking: login_activity logging should never block sign-in
          }

          const { data: profile, error: profileError } = await client
            .from('profiles')
            .select('role')
            .eq('id', userId)
            .single();

          if (profileError) {
            Utils.showAlert('authAlertContainer', 'error', profileError.message || 'Unable to load your account profile.');
            return;
          }

          if (profile && profile.role === 'admin') {
            targetUrl = '../admin/dashboard.html';
          } else if (profile && profile.role === 'business') {
            const { data: business } = await client
              .from('businesses')
              .select('verification_status')
              .eq('owner_id', userId)
              .maybeSingle();

            if (business && business.verification_status === 'Pending') {
              targetUrl = '../business/dashboard.html?status=pending';
              alertType = 'warning';
              alertMessage = 'Pending Approval: Your business verification is pending admin review. Redirecting to your Business Portal...';
            } else {
              targetUrl = '../business/dashboard.html';
            }
          } else if (profile && profile.role === 'customer') {
            targetUrl = '../customer/dashboard.html';
          }
        }

        Utils.showAlert('authAlertContainer', alertType, alertMessage);
        setTimeout(() => {
          window.location.href = targetUrl;
        }, 700);
      } catch (err) {
        Utils.showAlert('authAlertContainer', 'error', err.message || 'Unable to sign in right now.');
      } finally {
        Utils.setButtonLoading(submitBtn, false);
      }
    });
  }

  function initCustomerRegisterForm() {
    const form = document.getElementById('customerRegisterForm');
    if (!form) return;

    Utils.bindPasswordStrength('regPassword', 'passwordStrengthMeter');

    const fullName = document.getElementById('regFullName');
    const email = document.getElementById('regEmail');
    const mobile = document.getElementById('regMobile');
    const password = document.getElementById('regPassword');
    const confirmPassword = document.getElementById('regConfirmPassword');
    const terms = document.getElementById('regTerms');
    const submitBtn = document.getElementById('registerSubmitBtn');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      Utils.clearAlert('authAlertContainer');

      const nameValid = fullName.value.trim().length >= 2;
      const emailValid = Utils.isValidEmail(email.value);
      const mobileValid = Utils.isValidPhone(mobile.value);
      const passValid = password.value.length >= 8;
      const confirmValid = passValid && confirmPassword.value === password.value;
      const termsValid = terms.checked;

      Utils.setFieldValidity(fullName, nameValid, 'Please enter your full name.');
      Utils.setFieldValidity(email, emailValid, 'Please enter a valid email address.');
      Utils.setFieldValidity(mobile, mobileValid, 'Please enter a valid mobile number.');
      Utils.setFieldValidity(password, passValid, 'Password must be at least 8 characters.');
      Utils.setFieldValidity(confirmPassword, confirmValid, 'Passwords do not match.');
      terms.classList.toggle('is-invalid', !termsValid);

      if (!nameValid || !emailValid || !mobileValid || !passValid || !confirmValid || !termsValid) {
        Utils.showAlert('authAlertContainer', 'error', 'Please complete all required fields and accept the terms.');
        return;
      }

      const client = requireSupabaseClient();
      if (!client) return;

      Utils.setButtonLoading(submitBtn, true, 'Creating account...');

      try {
        const emailValue = email.value.trim();
        const redirectUrl = new URL('customer-login.html', window.location.href).href;
        const { data, error } = await client.auth.signUp({
          email: emailValue,
          password: password.value,
          options: {
            emailRedirectTo: redirectUrl,
            data: {
              role: 'customer',
              full_name: fullName.value.trim(),
              mobile: mobile.value.trim(),
            },
          },
        });

        if (error) {
          Utils.showAlert('authAlertContainer', 'error', error.message);
          return;
        }

        if (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          Utils.showAlert(
            'authAlertContainer',
            'error',
            'An account with this email already exists. Please sign in on the Customer Login page instead.'
          );
          return;
        }

        if (data && data.session) {
          Utils.showAlert(
            'authAlertContainer',
            'success',
            'Account created! Opening your Customer Portal...'
          );
          setTimeout(() => {
            window.location.href = '../customer/dashboard.html';
          }, 500);
          return;
        }

        Utils.showAlert(
          'authAlertContainer',
          'success',
          'Account created! Enter the 6-digit code sent to your email below to open your portal.'
        );
        activateOtpVerification(client, { form, email: emailValue, role: 'customer', redirectUrl });
      } catch (err) {
        Utils.showAlert('authAlertContainer', 'error', err.message || 'Registration failed.');
      } finally {
        Utils.setButtonLoading(submitBtn, false);
      }
    });
  }

  function initBusinessRegisterForm() {
    const form = document.getElementById('businessRegisterForm');
    if (!form) return;

    Utils.bindPasswordStrength('bizPassword', 'passwordStrengthMeter');

    const bizName = document.getElementById('bizName');
    const bizEmail = document.getElementById('bizEmail');
    const contactPerson = document.getElementById('bizContactPerson');
    const mobile = document.getElementById('bizMobile');
    const category = document.getElementById('bizCategory');
    const address = document.getElementById('bizAddress');
    const password = document.getElementById('bizPassword');
    const confirmPassword = document.getElementById('bizConfirmPassword');
    const terms = document.getElementById('bizTerms');
    const submitBtn = document.getElementById('bizRegisterSubmitBtn');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      Utils.clearAlert('authAlertContainer');

      const nameValid = bizName.value.trim().length >= 2;
      const emailValid = Utils.isValidEmail(bizEmail.value);
      const contactValid = contactPerson.value.trim().length >= 2;
      const mobileValid = Utils.isValidPhone(mobile.value);
      const categoryValid = category.value !== '';
      const addressValid = address.value.trim().length >= 5;
      const passValid = password.value.length >= 8;
      const confirmValid = passValid && confirmPassword.value === password.value;
      const termsValid = terms.checked;

      Utils.setFieldValidity(bizName, nameValid, 'Please enter your business name.');
      Utils.setFieldValidity(bizEmail, emailValid, 'Please enter a valid business email.');
      Utils.setFieldValidity(contactPerson, contactValid, 'Please enter a primary contact person.');
      Utils.setFieldValidity(mobile, mobileValid, 'Please enter a valid mobile number.');
      Utils.setFieldValidity(category, categoryValid, 'Please select a business category.');
      Utils.setFieldValidity(address, addressValid, 'Please enter your business address.');
      Utils.setFieldValidity(password, passValid, 'Password must be at least 8 characters.');
      Utils.setFieldValidity(confirmPassword, confirmValid, 'Passwords do not match.');
      terms.classList.toggle('is-invalid', !termsValid);

      if (
        !nameValid ||
        !emailValid ||
        !contactValid ||
        !mobileValid ||
        !categoryValid ||
        !addressValid ||
        !passValid ||
        !confirmValid ||
        !termsValid
      ) {
        Utils.showAlert('authAlertContainer', 'error', 'Please complete all business registration fields accurately.');
        return;
      }

      const client = requireSupabaseClient();
      if (!client) return;

      Utils.setButtonLoading(submitBtn, true, 'Submitting application...');

      try {
        const emailValue = bizEmail.value.trim();
        const redirectUrl = new URL('business-login.html', window.location.href).href;
        const { data, error } = await client.auth.signUp({
          email: emailValue,
          password: password.value,
          options: {
            emailRedirectTo: redirectUrl,
            data: {
              role: 'business',
              full_name: contactPerson.value.trim(),
              business_name: bizName.value.trim(),
              contact_person: contactPerson.value.trim(),
              business_category: category.value,
              business_address: address.value.trim(),
              mobile: mobile.value.trim(),
            },
          },
        });

        if (error) {
          Utils.showAlert('authAlertContainer', 'error', error.message);
          return;
        }

        if (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          Utils.showAlert(
            'authAlertContainer',
            'error',
            'An account with this email already exists. Please sign in on the Business Login page instead.'
          );
          return;
        }

        if (data && data.session) {
          Utils.showAlert(
            'authAlertContainer',
            'warning',
            'Business account created! Your account is Pending Approval. Opening your Business Portal...'
          );
          setTimeout(() => {
            window.location.href = '../business/dashboard.html?status=pending';
          }, 600);
          return;
        }

        Utils.showAlert(
          'authAlertContainer',
          'success',
          'Business registration submitted! Enter the 6-digit code sent to your email below to verify.'
        );
        activateOtpVerification(client, { form, email: emailValue, role: 'business', redirectUrl });
      } catch (err) {
        Utils.showAlert('authAlertContainer', 'error', err.message || 'Business registration failed.');
      } finally {
        Utils.setButtonLoading(submitBtn, false);
      }
    });
  }

  function initForgotPasswordForm() {
    const form = document.getElementById('forgotPasswordForm');
    if (!form) return;

    const emailInput = document.getElementById('forgotEmail');
    const submitBtn = document.getElementById('forgotSubmitBtn');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      Utils.clearAlert('authAlertContainer');

      const emailValid = Utils.isValidEmail(emailInput.value);
      Utils.setFieldValidity(emailInput, emailValid, 'Please enter a valid account email.');

      if (!emailValid) {
        Utils.showAlert('authAlertContainer', 'error', 'Please provide a valid email address.');
        return;
      }

      const client = requireSupabaseClient();
      if (!client) return;

      Utils.setButtonLoading(submitBtn, true, 'Sending reset link...');

      try {
        const redirectTo = new URL('reset-password.html', window.location.href).href;
        const { error } = await client.auth.resetPasswordForEmail(emailInput.value.trim(), { redirectTo });
        if (error) {
          Utils.showAlert('authAlertContainer', 'error', error.message);
          return;
        }
        Utils.showAlert(
          'authAlertContainer',
          'success',
          'If an account matches this email, a password recovery link has been sent to your inbox.'
        );
      } catch (err) {
        Utils.showAlert('authAlertContainer', 'error', err.message || 'Could not send recovery email.');
      } finally {
        Utils.setButtonLoading(submitBtn, false);
      }
    });
  }

  function initResetPasswordForm() {
    const form = document.getElementById('resetPasswordForm');
    if (!form) return;

    Utils.bindPasswordStrength('newPassword', 'passwordStrengthMeter');

    const newPass = document.getElementById('newPassword');
    const confirmPass = document.getElementById('confirmNewPassword');
    const submitBtn = document.getElementById('resetSubmitBtn');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      Utils.clearAlert('authAlertContainer');

      const passValid = newPass.value.length >= 8;
      const confirmValid = passValid && confirmPass.value === newPass.value;

      Utils.setFieldValidity(newPass, passValid, 'New password must be at least 8 characters.');
      Utils.setFieldValidity(confirmPass, confirmValid, 'Passwords do not match.');

      if (!passValid || !confirmValid) {
        Utils.showAlert('authAlertContainer', 'error', 'Please ensure your new password meets the requirements.');
        return;
      }

      const client = requireSupabaseClient();
      if (!client) return;

      Utils.setButtonLoading(submitBtn, true, 'Updating password...');

      try {
        const { error } = await client.auth.updateUser({ password: newPass.value });
        if (error) {
          Utils.showAlert('authAlertContainer', 'error', error.message);
          return;
        }
        Utils.showAlert('authAlertContainer', 'success', 'Your password has been updated. You can now sign in.');
        form.reset();
      } catch (err) {
        Utils.showAlert('authAlertContainer', 'error', err.message || 'Password update failed.');
      } finally {
        Utils.setButtonLoading(submitBtn, false);
      }
    });
  }

  function initEmailVerificationUI() {
    const resendBtn = document.getElementById('resendVerifyBtn');
    const emailInput = document.getElementById('resendVerifyEmail');
    if (!resendBtn) return;

    resendBtn.addEventListener('click', async () => {
      Utils.clearAlert('authAlertContainer');
      const emailVal = emailInput ? emailInput.value.trim() : '';
      if (!Utils.isValidEmail(emailVal)) {
        Utils.showAlert('authAlertContainer', 'error', 'Please enter the email address you registered with.');
        return;
      }

      const client = requireSupabaseClient();
      if (!client) return;

      Utils.setButtonLoading(resendBtn, true, 'Sending...');
      try {
        const { error } = await client.auth.resend({ type: 'signup', email: emailVal });
        if (error) {
          Utils.showAlert('authAlertContainer', 'error', error.message);
          return;
        }
        Utils.showAlert('authAlertContainer', 'success', 'Verification email sent. Please check your inbox.');
      } catch (err) {
        Utils.showAlert('authAlertContainer', 'error', err.message || 'Could not resend verification email.');
      } finally {
        Utils.setButtonLoading(resendBtn, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    Utils.initPasswordToggles();
    initLoginForm();
    initCustomerRegisterForm();
    initBusinessRegisterForm();
    initForgotPasswordForm();
    initResetPasswordForm();
    initEmailVerificationUI();
  });
})();
