// js/auth.js  |  login and register forms
LF.ready(function () {
  // form field by its name="..." (works in every browser)
  function field(form, name) {
    return form.querySelector('[name="' + name + '"]');
  }

  var loginForm = document.querySelector('.login-form');
  var registerForm = document.querySelector('.register-form');

  // ---------- Login ----------
  if (loginForm) {
    loginForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      var button = loginForm.querySelector('[type="submit"]');
      LF.showMessage(loginForm, '');
      LF.setBusy(button, true, 'Logging in...');

      try {
        var data = await LF.request('/auth/login', {
          method: 'POST',
          noRedirect: true, // a wrong password must show a message, not reload the page
          body: {
            email: field(loginForm, 'email').value,
            password: field(loginForm, 'password').value
          }
        });
        LF.saveSession(data.token, data.user);
        var next = data.user.role === 'admin' ? 'admin.html' : 'main.html';
        if (window.lfNavigate) window.lfNavigate(next);
        else location.href = next;
      } catch (error) {
        LF.showMessage(loginForm, error.message, 'error');
        LF.setBusy(button, false);
      }
    });
  }

  // ---------- Register ----------
  if (registerForm) {
    var role = field(registerForm, 'role');
    var lrn = field(registerForm, 'lrn');

    // Only students need an LRN (exactly 12 digits). Teachers and staff may leave it empty.
    function updateLrnField() {
      var isStudent = role.value === 'student';
      lrn.required = isStudent;
      lrn.placeholder = isStudent ? 'LRN Number' : 'ID Number (optional)';
      lrn.maxLength = isStudent ? 12 : 30;
      if (isStudent) lrn.value = lrn.value.replace(/\D/g, '').slice(0, 12);
    }
    role.addEventListener('change', updateLrnField);
    lrn.addEventListener('input', function () {
      if (role.value === 'student') lrn.value = lrn.value.replace(/\D/g, '');
    });
    updateLrnField();

    registerForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      var button = registerForm.querySelector('[type="submit"]');
      LF.showMessage(registerForm, '');
      LF.setBusy(button, true, 'Creating account...');

      try {
        await LF.request('/auth/register', {
          method: 'POST',
          body: {
            name: field(registerForm, 'fullName').value,
            email: field(registerForm, 'email').value,
            lrn: lrn.value,
            role: role.value,
            password: field(registerForm, 'password').value
          }
        });
        LF.showMessage(registerForm, 'Account created! Taking you to the login page...', 'success');
        setTimeout(function () {
          if (window.lfNavigate) window.lfNavigate('login.html');
          else location.href = 'login.html';
        }, 1200);
      } catch (error) {
        LF.showMessage(registerForm, error.message, 'error');
        LF.setBusy(button, false);
      }
    });
  }
});
