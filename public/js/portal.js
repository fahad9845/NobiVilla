const eyeSvg = visible => visible
  ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
  : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
document.querySelectorAll('[data-password]').forEach(button => button.addEventListener('click', () => {
  const input = document.getElementById(button.dataset.password);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.innerHTML = eyeSvg(show);
  button.setAttribute('aria-label', (show ? 'Hide' : 'Show') + ' password');
}));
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
