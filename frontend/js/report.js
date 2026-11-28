// js/report.js  |  "Report Lost Item" and "Report Found Item" forms
// Inline validation, a photo preview, big photos made smaller before upload, and a success screen.
LF.ready(function () {
  var form = document.querySelector('.report-form');
  if (!form) return;

  // The lost form has a "dateLost" field, the found form has "dateFound".
  var isLost = !!form.querySelector('[name="dateLost"]');
  var endpoint = isLost ? '/lost' : '/found';
  var MAX_PHOTO = 5 * 1024 * 1024; // 5 MB, same as the server
  var MAX_PICK = 25 * 1024 * 1024; // a picked file bigger than this is refused straight away

  form.noValidate = true; // the messages below replace the browser's own pop-up bubbles

  // The date can't be in the future
  var dateField = form.querySelector('input[type="date"]');
  if (dateField) {
    var now = new Date();
    dateField.max = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
  }

  // ---------- Inline validation ----------
  var MESSAGES = {
    itemName: 'Please enter the item name.',
    category: 'Please choose a category.',
    dateLost: 'Please pick the date you lost it.',
    dateFound: 'Please pick the date you found it.',
    location: 'Please enter the location.',
    verificationQuestion: 'Write a question of at least 10 characters.',
    verificationAnswer: 'Please enter the correct answer.'
  };

  function problemWith(input) {
    if (!input.willValidate && !input.required) return '';
    var value = (input.value || '').trim();
    if (input.required && !value) return MESSAGES[input.name] || 'This field is required.';
    if (input.minLength > 0 && value && value.length < input.minLength) {
      return MESSAGES[input.name] || 'Please write at least ' + input.minLength + ' characters.';
    }
    if (input.type === 'date' && value && input.max && value > input.max) return 'The date cannot be in the future.';
    return '';
  }

  var fields = Array.prototype.slice.call(form.querySelectorAll('input:not([type="file"]), select, textarea'));
  fields.forEach(function (input) {
    input.addEventListener('blur', function () {
      if (input.value || input.dataset.touched) LF.fieldError(input, problemWith(input));
      input.dataset.touched = '1';
    });
    input.addEventListener('input', function () {
      if (input.getAttribute('aria-invalid')) LF.fieldError(input, problemWith(input));
    });
  });

  // A little counter under the verification question
  var question = form.querySelector('#verificationQuestion');
  if (question) {
    var counter = LF.el('span', { class: 'char-count', 'aria-hidden': 'true' });
    question.closest('.form-group').appendChild(counter);
    var updateCounter = function () { counter.textContent = question.value.length + ' / ' + question.maxLength; };
    question.addEventListener('input', updateCounter);
    updateCounter();
  }

  // ---------- Photo preview ----------
  var photo = form.querySelector('input[type="file"]');
  var preview = document.getElementById('photoPreview');
  var previewUrl = null;

  function clearPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    if (preview) {
      preview.hidden = true;
      preview.replaceChildren();
    }
  }

  function size(bytes) {
    return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  // A drop area in front of the plain file input (the input stays, hidden, for keyboards and screen readers)
  if (photo) {
    var zoneTitle = LF.el('span', { class: 'dz-title', text: 'Add a photo' });
    var zoneSub = LF.el('span', { class: 'dz-sub', text: 'Tap to choose one, or drop it here' });
    var zone = LF.el('label', { class: 'dropzone', for: photo.id }, [
      LF.el('span', { class: 'dz-icon', 'aria-hidden': 'true' }, [LF.icon('image', 22)]),
      zoneTitle,
      zoneSub
    ]);
    photo.classList.add('sr-only');
    photo.after(zone);
    ['dragenter', 'dragover'].forEach(function (name) {
      zone.addEventListener(name, function (event) { event.preventDefault(); zone.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (name) {
      zone.addEventListener(name, function () { zone.classList.remove('is-over'); });
    });
    zone.addEventListener('drop', function (event) {
      event.preventDefault();
      if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
        photo.files = event.dataTransfer.files;
        photo.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  if (photo && preview) {
    photo.addEventListener('change', function () {
      clearPreview();
      LF.fieldError(photo, '');
      var file = photo.files[0];
      if (!file) return;

      if (file.size > MAX_PICK) {
        photo.value = '';
        LF.fieldError(photo, 'That photo is too large (maximum 5 MB).');
        return;
      }
      if (!/^image\//.test(file.type)) {
        photo.value = '';
        LF.fieldError(photo, 'Please choose an image file.');
        return;
      }

      previewUrl = URL.createObjectURL(file);
      var remove = LF.el('button', { type: 'button', class: 'photo-remove', text: 'Remove' });
      remove.addEventListener('click', function () {
        photo.value = '';
        clearPreview();
      });
      preview.replaceChildren(
        LF.el('img', { src: previewUrl, alt: 'Preview of the chosen photo' }),
        LF.el('div', { class: 'photo-meta' }, [LF.el('strong', { text: file.name }), document.createTextNode(size(file.size))]),
        remove
      );
      preview.hidden = false;
    });
  }

  // ---------- Success screen ----------
  function showSuccess(text, ref) {
    var symbol = LF.icon('check', 34);
    symbol.querySelector('polyline').setAttribute('class', 'draw');

    var parts = [
      LF.el('div', { class: 'result-icon', 'aria-hidden': 'true' }, [symbol]),
      LF.el('h2', { class: 'result-title', text: 'Report submitted' })
    ];
    if (ref) {
      parts.push(LF.el('p', { class: 'result-text', text: 'Your Reference ID' }));
      parts.push(LF.el('span', { class: 'ref-id', text: ref }));
    }
    parts.push(LF.el('p', { class: 'result-text', text: text }));
    parts.push(LF.el('a', { href: 'reports.html', class: 'btn', text: 'Go to My Reports' }));

    var panel = LF.el('div', { class: 'submit-success', role: 'status' }, parts);
    form.replaceWith(panel);
    var link = panel.querySelector('a');
    if (link) link.focus({ preventScroll: true });
    return link;
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    var button = form.querySelector('[type="submit"]');
    LF.showMessage(form, '');

    // check every field and show what is wrong, right under it
    var firstBad = null;
    fields.forEach(function (input) {
      var message = problemWith(input);
      LF.fieldError(input, message);
      if (message && !firstBad) firstBad = input;
    });
    if (firstBad) {
      firstBad.focus();
      LF.showMessage(form, 'Please fix the highlighted fields.', 'error');
      return;
    }

    var chosen = photo && photo.files[0];
    LF.setBusy(button, true, chosen ? 'Preparing photo...' : 'Submitting...');
    try {
      var data = new FormData(form);
      if (chosen) {
        var small = await LF.shrinkImage(chosen);
        if (small.size > MAX_PHOTO) {
          LF.showMessage(form, 'The photo is too large (maximum 5 MB).', 'error');
          LF.setBusy(button, false);
          return;
        }
        data.set('photo', small, small.name);
        button.textContent = 'Submitting...';
      }

      var result = await LF.request(endpoint, { method: 'POST', body: data });

      var ref = result.data && result.data.referenceId;
      var matchedText;
      if (!result.autoMatched) {
        matchedText = 'We will let you know when something matches.';
      } else if (isLost) {
        matchedText =
          'We found a possible match. The person who found it must answer your verification question first, then an admin will review it.';
      } else if (result.claimRequired) {
        matchedText =
          'We found a possible match! Open My Reports and press Claim to answer the owner\'s verification question. After that, an admin will review it.';
      } else {
        matchedText = 'We found a possible match. An admin will review it.';
      }

      clearPreview();
      LF.toast('Report submitted.', 'success');
      showSuccess(matchedText, ref);
      setTimeout(function () {
        if (!document.body.contains(document.querySelector('.submit-success'))) return;
        if (window.lfNavigate) window.lfNavigate('reports.html');
        else location.href = 'reports.html';
      }, result.autoMatched ? 12000 : 9000); // long enough to read (and note down) the Reference ID
    } catch (error) {
      LF.showMessage(form, error.message, 'error');
      LF.setBusy(button, false);
    }
  });
});
