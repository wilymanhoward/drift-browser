import { ipcRenderer } from 'electron';
import { secureLoginOrigin } from '../shared/passwords';

// Runs in every page's isolated world. It never sees saved passwords until
// the user picks one from the menu, and the main process decides the origin.
// Only real input counts (isTrusted), so a page's own scripts cannot open the
// picker or the save prompt by faking clicks, typing or submits.
if (window === window.top && secureLoginOrigin(location.href)) {
  const textTypes = ['text', 'email', 'tel', ''];
  let typed: HTMLInputElement | null = null;
  // The username is the last text field before the password in its form.
  const usernameField = (password: HTMLInputElement) => {
    const fields = (
      password.form ?? document
    ).querySelectorAll<HTMLInputElement>('input');
    for (let i = fields.length - 1; i >= 0; i--) {
      const input = fields[i];
      if (
        textTypes.includes(input.getAttribute('type') ?? '') &&
        input.compareDocumentPosition(password) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
        return input;
    }
    return null;
  };
  const usablePassword = (input: HTMLInputElement) =>
    input.isConnected &&
    input.ownerDocument === document &&
    input.type === 'password' &&
    !input.disabled &&
    !input.readOnly &&
    input.checkVisibility({
      visibilityProperty: true,
      opacityProperty: true,
    }) &&
    (!input.form || !!secureLoginOrigin(input.form.action || location.href));
  // Most clicks on empty text fields are unrelated to sign-in. Avoid
  // materializing every input on a large page just to find a password.
  const passwordField = (form: HTMLFormElement | null) => {
    for (const input of (form ?? document).querySelectorAll<HTMLInputElement>(
      'input[type="password" i]',
    ))
      if (input.form === form && usablePassword(input)) return input;
  };
  const capture = (form: HTMLFormElement | null) => {
    if (typed?.value && typed.form === form && usablePassword(typed))
      ipcRenderer.send(
        'drift:password-submit',
        usernameField(typed)?.value ?? '',
        typed.value,
      );
  };
  const fill = (input: HTMLInputElement, value: string) => {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  document.addEventListener(
    'input',
    (event) => {
      if (
        event.isTrusted &&
        event.target instanceof HTMLInputElement &&
        event.target.type === 'password'
      )
        typed = event.target;
    },
    true,
  );
  document.addEventListener(
    'submit',
    (event) => {
      if (event.isTrusted && event.target instanceof HTMLFormElement)
        capture(event.target);
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (
        event.isTrusted &&
        event.key === 'Enter' &&
        typed &&
        event.target === typed
      )
        capture(typed.form);
    },
    true,
  );
  // Many sign-in pages never submit a form, so a submit-type button counts.
  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted) return;
      const target = event.target as Element;
      const button = target.closest?.('button, input[type="submit"]') as
        HTMLButtonElement | HTMLInputElement | null;
      if (button?.type === 'submit') return capture(button.form);
      if (!(target instanceof HTMLInputElement) || target.value) return;
      const password =
        target.type === 'password'
          ? target
          : textTypes.includes(target.getAttribute('type') ?? '')
            ? passwordField(target.form)
            : undefined;
      if (
        !password ||
        !usablePassword(password) ||
        password.autocomplete === 'new-password'
      )
        return;
      const form = password.form;
      const action = form?.action;
      const canFill = () =>
        document.visibilityState === 'visible' &&
        usablePassword(password) &&
        password.form === form &&
        form?.action === action &&
        !password.value &&
        password.autocomplete !== 'new-password';
      const username = usernameField(password);
      if (target !== password && target !== username) return;
      const bounds = target.getBoundingClientRect();
      void ipcRenderer
        .invoke('drift:password-suggest', {
          left: bounds.left,
          top: bounds.top,
          bottom: bounds.bottom,
        })
        .then((login: { username: string; password: string } | null) => {
          if (!login || !canFill() || usernameField(password) !== username)
            return;
          if (username) {
            if (
              username.form !== form ||
              !username.isConnected ||
              username.disabled ||
              username.readOnly ||
              !username.checkVisibility({
                visibilityProperty: true,
                opacityProperty: true,
              })
            )
              return;
            fill(username, login.username);
          }
          // Username handlers can rerender the form while filling.
          if (!canFill()) return;
          password.focus();
          if (canFill() && document.activeElement === password)
            fill(password, login.password);
        })
        .catch(() => undefined);
    },
    true,
  );
}
