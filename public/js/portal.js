const eyeSvg = visible => visible
  ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
  : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
document.querySelectorAll('[data-password]').forEach(button => button.addEventListener('click', () => {
  const input = document.getElementById(button.dataset.password);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.innerHTML = eyeSvg(show);
  button.setAttribute('aria-label', (show ? 'Hide' : 'Show') + ' password');
  button.setAttribute('aria-pressed', String(show));
  button.textContent = show ? 'Hide' : 'Show';
}));
const partnerRegister = document.querySelector('[data-partner-register]');
if (partnerRegister) {
  const steps = [...partnerRegister.querySelectorAll('[data-register-step]')];
  const labels = [...partnerRegister.querySelectorAll('[data-step-label]')];
  const previous = partnerRegister.querySelector('[data-register-prev]');
  const next = partnerRegister.querySelector('[data-register-next]');
  const submit = partnerRegister.querySelector('[data-register-submit]');
  const reviewSummary = partnerRegister.querySelector('[data-review-summary]');
  const updateReview = () => {
    if (!reviewSummary) return;
    const value = name => partnerRegister.elements[name]?.value || 'Not provided';
    const rows = [
      ['Applicant', value('fullName')],
      ['Business', value('businessName')],
      ['Type', value('businessType')],
      ['Location', `${value('city')}, ${value('state')}`],
      ['Properties', value('propertyCount')]
    ];
    reviewSummary.replaceChildren();
    const list = document.createElement('dl');
    rows.forEach(([label, text]) => {
      const item = document.createElement('div');
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = label;
      description.textContent = text;
      item.append(term, description);
      list.append(item);
    });
    reviewSummary.append(list);
  };
  let step = 1;
  const syncSteps = () => {
    steps.forEach(section => {
      const active = Number(section.dataset.registerStep) === step;
      section.hidden = !active;
      section.querySelectorAll('input,select,textarea').forEach(control => { control.disabled = !active; });
    });
    labels.forEach(label => {
      const number = Number(label.dataset.stepLabel);
      label.classList.toggle('active', number === step);
      label.classList.toggle('complete', number < step);
    });
    previous.hidden = step === 1;
    next.hidden = step === steps.length;
    submit.hidden = step !== steps.length;
  };
  const validateStep = () => {
    const active = steps[step - 1];
    const controls = [...active.querySelectorAll('input,select,textarea')];
    const valid = controls.every(control => control.checkValidity());
    if (!valid) active.querySelector(':invalid')?.reportValidity();
    return valid;
  };
  previous.addEventListener('click', () => { step -= 1; syncSteps(); });
  next.addEventListener('click', () => { if (validateStep()) { step += 1; updateReview(); syncSteps(); } });
  partnerRegister.addEventListener('input', event => {
    event.target.removeAttribute('aria-invalid');
    event.target.setCustomValidity('');
    const existing = event.target.closest('label')?.querySelector('.field-error');
    existing?.remove();
  });
  partnerRegister.addEventListener('submit', event => {
    if (step < steps.length) {
      event.preventDefault();
      if (validateStep()) {
        step += 1;
        updateReview();
        syncSteps();
      }
      return;
    }
    partnerRegister.querySelectorAll('input,select,textarea').forEach(control => { control.disabled = false; });
  });
  partnerRegister.addEventListener('focusout', event => {
    if (!event.target.matches('input,select,textarea') || event.target.checkValidity()) return;
    const label = event.target.closest('label');
    if (!label || label.querySelector('.field-error')) return;
    const message = document.createElement('small');
    message.className = 'field-error';
    message.textContent = event.target.validationMessage;
    label.append(message);
  });
  partnerRegister.addEventListener('invalid', event => {
    event.target.setAttribute('aria-invalid', 'true');
  }, true);
  const password = partnerRegister.querySelector('[name="password"]');
  const confirm = partnerRegister.querySelector('[name="confirmPassword"]');
  const syncPasswordMatch = () => {
    if (!confirm || !password) return;
    confirm.setCustomValidity(confirm.value && confirm.value !== password.value ? 'Passwords must match.' : '');
  };
  password?.addEventListener('input', syncPasswordMatch);
  confirm?.addEventListener('input', syncPasswordMatch);
  syncSteps();
}
document.querySelector('.mobile-toggle')?.addEventListener('click', event => {
  const open = window.innerWidth > 760
    ? !document.querySelector('.portal-shell').classList.toggle('sidebar-collapsed')
    : document.getElementById('portal-sidebar').classList.toggle('open');
  event.currentTarget.setAttribute('aria-expanded', String(open));
});
const dialog = document.getElementById('confirm-dialog');
let pending;
document.querySelectorAll('form').forEach(form => form.addEventListener('submit', event => {
  if (form.dataset.confirm && !form.dataset.confirmed) {
    event.preventDefault();
    pending = { form, submitter: event.submitter };
    document.getElementById('confirm-message').textContent = form.dataset.confirm;
    dialog.showModal();
    return;
  }
  form.setAttribute('aria-busy', 'true');
  setTimeout(() => form.querySelectorAll('button').forEach(button => {
    button.disabled = true;
    if (button.classList.contains('primary') || button.matches('button:not(.quiet)')) {
      if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
      if (form.getAttribute('action')?.endsWith('/login')) button.textContent = 'Signing in...';
      if (form.hasAttribute('data-partner-register')) button.textContent = 'Submitting...';
    }
  }), 0);
}));
document.getElementById('confirm-no')?.addEventListener('click', () => { pending = null; dialog.close(); });
document.getElementById('confirm-yes')?.addEventListener('click', () => {
  dialog.close();
  if (pending) {
    pending.form.dataset.confirmed = 'yes';
    pending.form.requestSubmit(pending.submitter);
  }
});
const success = document.querySelector('.notice.success');
if (success) {
  const toast = document.getElementById('portal-toast');
  toast.textContent = success.textContent.replace('×', '').trim();
  toast.hidden = false;
  setTimeout(() => { toast.hidden = true; }, 4500);
}
document.querySelectorAll('.notice .dismiss').forEach(button => button.addEventListener('click', () => button.closest('.notice').remove()));

document.querySelectorAll('[data-copy-reference]').forEach(button => button.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(button.dataset.copyReference);
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = 'Copy reference'; }, 1800);
  } catch {
    button.textContent = 'Copy unavailable';
  }
}));
const refreshStatus = document.querySelector('[data-refresh-status]');
if (refreshStatus) {
  const refresh = async () => {
    refreshStatus.disabled = true;
    refreshStatus.textContent = 'Refreshing...';
    try {
      const response = await fetch('/partner/application-status/data', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Status unavailable');
      const status = await response.json();
      const current = document.querySelector('.status-pill')?.textContent.trim();
      const updated = document.querySelector('.status-pill')?.dataset.statusUpdated;
      if (current !== status.status || updated !== new Date(status.statusUpdatedAt).toISOString()) window.location.reload();
      else refreshStatus.textContent = 'Status is current';
    } catch {
      refreshStatus.textContent = 'Try again';
    } finally {
      setTimeout(() => {
        refreshStatus.disabled = false;
        refreshStatus.textContent = 'Refresh Status';
      }, 1800);
    }
  };
  refreshStatus.addEventListener('click', refresh);
  if (document.querySelector('.status-pending-approval,.status-under-review')) {
    setInterval(refresh, 60000);
  }
}
