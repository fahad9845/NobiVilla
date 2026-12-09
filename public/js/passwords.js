document.querySelectorAll('form').forEach(form => {
  const password = form.elements.password, confirmation = form.elements.confirmPassword;
  if (confirmation && password) {
    const check = () => confirmation.setCustomValidity(password.value === confirmation.value ? '' : 'Passwords must match.');
    password.addEventListener('input', check);
    confirmation.addEventListener('input', check);
  }
  const output = form.querySelector('[data-strength]');
  const bar = form.querySelector('[data-strength-bar]');
  if (output && password) {
    password.addEventListener('input', () => {
      const value = password.value;
      const variety = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter(r => r.test(value)).length;
      if (!value) {
        output.textContent = '';
        if (bar) bar.dataset.level = '';
      } else if (value.length < 10) {
        output.textContent = 'Too short: use at least 10 characters.';
        if (bar) bar.dataset.level = 'weak';
      } else if (value.length >= 16 || (value.length >= 12 && variety >= 3)) {
        output.textContent = 'Strong password';
        if (bar) bar.dataset.level = 'strong';
      } else {
        output.textContent = 'Valid length; adding variety or length makes it stronger.';
        if (bar) bar.dataset.level = 'medium';
      }
    });

    document.querySelectorAll('[data-password]').forEach(button => {
      const input = document.getElementById(button.dataset.password);
      if (!input) return;
      button.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        button.setAttribute('aria-pressed', String(show));
        button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      });
    });
  }
});
