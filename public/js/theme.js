(() => {
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try { preference = localStorage.getItem('nv-theme'); } catch {}
  function apply(dark) {
    document.documentElement.classList.toggle('dark', dark);
    document.querySelectorAll('.theme-toggle').forEach(button => {
      button.setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} theme`);
      button.title = button.getAttribute('aria-label');
    });
  }
  apply(preference === 'dark' || (preference !== 'light' && system.matches));
  const eyeIcon = visible => visible
    ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
    : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  document.addEventListener('DOMContentLoaded', () => {
    apply(document.documentElement.classList.contains('dark'));
    // All account forms receive the same accessible password control.
    document.querySelectorAll('input[type="password"]').forEach((input, index) => {
      if (input.id && document.querySelector(`[data-password="${input.id}"]`)) return;
      input.id ||= `account-password-${index}`;
      if (!input.hasAttribute('aria-label')) input.setAttribute('aria-label', input.closest('label')?.textContent.trim() || 'Password');
      let wrapper = input.closest('.password-input');
      if (!wrapper) {
        wrapper = document.createElement('div');
        wrapper.className = 'password-input';
        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(input);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiet password-visibility';
      button.innerHTML = eyeIcon(false);
      button.setAttribute('aria-label', 'Show password');
      button.setAttribute('aria-controls', input.id);
      button.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        button.innerHTML = eyeIcon(show);
        button.setAttribute('aria-label', (show ? 'Hide' : 'Show') + ' password');
      });
      wrapper.appendChild(button);
    });
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.theme-toggle')) return;
    preference = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
    apply(preference === 'dark');
    try { localStorage.setItem('nv-theme', preference); } catch {}
  });
  system.addEventListener('change', event => { if (!['light', 'dark'].includes(preference)) apply(event.matches); });
})();
