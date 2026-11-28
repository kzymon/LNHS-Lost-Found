// Show / Hide password
// Works on every page that has a ".btn-show" button next to a password field.
document.querySelectorAll('.btn-show').forEach(function (button) {
  var group = button.closest('.password-group');
  var input = group ? group.querySelector('input') : null;
  if (!input) return;

  button.setAttribute('aria-pressed', 'false');

  button.addEventListener('click', function () {
    var isHidden = input.type === 'password';

    input.type = isHidden ? 'text' : 'password';
    button.textContent = isHidden ? 'Hide' : 'Show';
    button.setAttribute('aria-pressed', String(isHidden));

    // keep the cursor in the field so the user can keep typing
    input.focus();
    var end = input.value.length;
    input.setSelectionRange(end, end);
  });
});
