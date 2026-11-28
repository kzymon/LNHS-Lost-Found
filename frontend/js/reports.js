// js/reports.js  |  "My Reports" page
// Two tabs (Lost / Found), search + status filter, 5 reports per page, full details in a pop-up,
// and the Claim pop-up where a finder answers the owner's verification question.
LF.ready(function () {
  var lostBody = document.querySelector('#lostTable tbody');
  var foundBody = document.querySelector('#foundTable tbody');
  if (!lostBody || !foundBody) return;

  var lostPager = LF.pager(lostBody, { columns: 4 });
  var foundPager = LF.pager(foundBody, { columns: 4 });

  var lostItems = null;  // null = still loading
  var foundItems = null;
  var filter = { text: '', status: 'all' };

  // ---------- Tabs ----------
  var tabsRoot = document.getElementById('reportTabs');
  var tabs = tabsRoot
    ? LF.tabs(tabsRoot, function (name) {
        try { history.replaceState(null, '', '#' + name); } catch (e) { /* file:// */ }
      })
    : null;
  if (tabs) tabs.select(location.hash === '#found' ? 'found' : 'lost');

  function setCount(id, value, alert) {
    var node = document.getElementById(id);
    if (!node) return;
    node.textContent = value === null ? '' : String(value);
    node.hidden = value === null;
    node.classList.toggle('is-alert', !!alert);
  }

  // ---------- Details pop-up ----------
  function openReportDialog(item, isLost, trigger) {
    var close = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Close' });

    var box = LF.el('div', { class: 'modal modal-wide', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'reportTitle' }, [
      LF.el('h3', { id: 'reportTitle', class: 'details-title' }, [
        LF.el('span', { class: 'status-badge ' + (isLost ? 'badge-lost' : 'badge-found'), text: isLost ? 'Lost' : 'Found' }),
        LF.el('span', { text: 'Report details' })
      ]),
      LF.el('div', { class: 'modal-body' }, [LF.itemDetails(item, isLost, { ownView: true })]),
      LF.el('div', { class: 'modal-actions' }, [close])
    ]);

    LF.openDialog(box, trigger, close);
  }

  // ---------- Claim: answer the owner's verification question (found reports only) ----------
  function openClaimDialog(item, trigger) {
    var close = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Close' });
    var body = LF.el('div', { class: 'modal-body claim-body' }, [
      LF.el('p', { class: 'details-note', text: 'Loading the question...' })
    ]);
    var actions = LF.el('div', { class: 'modal-actions' }, [close]);

    var box = LF.el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'claimTitle' }, [
      LF.el('h3', { id: 'claimTitle', class: 'details-title' }, [
        LF.el('span', { class: 'status-badge badge-found', text: 'Claim' }),
        LF.el('span', { text: 'Verify this item' })
      ]),
      body,
      actions
    ]);
    LF.openDialog(box, trigger, close);

    function showMessage(parent, text, type) {
      var old = parent.querySelector('.claim-message');
      if (old) old.remove();
      if (!text) return;
      parent.appendChild(LF.el('p', { class: 'claim-message claim-' + type, role: 'alert', text: text }));
    }

    // A result screen: animated icon, a title, a sentence and (optionally) the three steps.
    function showResult(kind, title, text, steps) {
      var symbol = LF.icon(kind === 'ok' ? 'check' : kind === 'fail' ? 'lock' : 'clock', 34);
      if (kind === 'ok') symbol.querySelector('polyline').setAttribute('class', 'draw');
      var parts = [
        LF.el('div', { class: 'result-icon result-' + kind, 'aria-hidden': 'true' }, [symbol]),
        LF.el('h4', { class: 'result-title', text: title }),
        LF.el('p', { class: 'result-text', text: text })
      ];
      if (steps) {
        parts.push(
          LF.el('ol', { class: 'steps', 'aria-label': 'What happens next' }, steps.map(function (step, i) {
            return LF.el('li', { class: 'step is-' + step.state }, [
              LF.el('span', { class: 'step-dot', text: step.state === 'done' ? '✓' : String(i + 1) }),
              LF.el('span', {}, [LF.el('strong', { text: step.title }), LF.el('small', { text: step.note })])
            ]);
          }))
        );
      }
      var wrap = LF.el('div', { class: 'claim-result', role: kind === 'fail' ? 'alert' : 'status' }, parts);
      body.replaceChildren(wrap);
      actions.replaceChildren(close);
      close.focus();
      return wrap;
    }

    var PASSED_STEPS = [
      { state: 'done', title: 'Answer verified', note: 'You answered the owner’s question correctly.' },
      { state: 'current', title: 'Pending administrator review', note: 'An admin will approve or reject your claim.' },
      { state: 'todo', title: 'Decision', note: 'The result shows in My Reports.' }
    ];

    var MANUAL_STEPS = [
      { state: 'done', title: 'Request sent', note: 'Your explanation is with the admin.' },
      { state: 'current', title: 'Pending administrator review', note: 'An admin will read it, then approve or reject.' },
      { state: 'todo', title: 'Decision', note: 'The result shows in My Reports.' }
    ];

    var info = null; // the latest answer from the server (question, attempts, manual request)

    function canAnswer() {
      return !!info && !info.verified && !info.locked && info.attemptsLeft > 0;
    }

    // The small text button that sits at the left of the pop-up's buttons.
    function altButton(label, onClick) {
      var button = LF.el('button', { type: 'button', class: 'btn-link claim-alt', text: label });
      button.addEventListener('click', onClick);
      return button;
    }

    function showDone(text, title) {
      showResult('ok', title || 'Answer verified', text, PASSED_STEPS);
      loadFound(); // the list now shows "Verified"
    }

    function showLocked() {
      showResult(
        'fail', 'Claim locked',
        'Too many wrong answers. This claim is locked for now. Please try again in 24 hours. ' +
        'If you cannot answer the question, you can still ask an admin to check it manually.'
      );
      actions.replaceChildren(altButton('Request Manual Verification', showManualForm), close);
    }

    // The request is with the admin: show what was sent, and what happens next.
    function showManualSent(justSent) {
      var manual = info.manual || {};
      var wrap = showResult(
        'wait',
        justSent ? 'Request sent' : 'Manual Verification Required',
        'Your request is waiting for an administrator. It is not approved automatically.',
        MANUAL_STEPS
      );
      var summary = LF.el('div', { class: 'manual-summary' }, [
        LF.el('span', { class: 'verify-label', text: 'Why you could not answer' }),
        LF.el('p', { class: 'manual-text', text: manual.reason || '' })
      ]);
      if (manual.evidence) {
        summary.appendChild(LF.el('span', { class: 'verify-label', text: 'Additional information' }));
        summary.appendChild(LF.el('p', { class: 'manual-text', text: manual.evidence }));
      }
      wrap.insertBefore(summary, wrap.querySelector('.steps'));
      if (canAnswer()) {
        actions.replaceChildren(altButton('Answer the question instead', showQuestionForm), close);
      }
    }

    // Decide which screen to show from what the server says.
    function route() {
      if (info.verified) return showDone('You already passed the verification. Your claim is pending administrator review.', 'Already verified');
      if (!info.required) {
        showResult('wait', 'Pending administrator review', 'No verification question is needed for this report. An admin will review it.');
        return;
      }
      if (info.manual && info.manual.requested) return showManualSent(false);
      if (info.locked) return showLocked();
      return showQuestionForm();
    }

    function showQuestion(data) {
      info = data;
      route();
    }

    // ---------- Request Manual Verification ----------
    function showManualForm() {
      var limits = info.manualLimits || { reasonMin: 15, reasonMax: 600, evidenceMax: 1000 };

      function field(id, label, optional, maxLength, rows, placeholder) {
        var input = LF.el('textarea', {
          id: id, class: 'form-input', rows: String(rows), maxlength: String(maxLength), placeholder: placeholder
        });
        var counter = LF.el('span', { class: 'char-count', 'aria-hidden': 'true' });
        var group = LF.el('div', { class: 'form-group' }, [
          LF.el('label', { for: id }, optional
            ? [label, LF.el('span', { class: 'optional', text: ' (optional)' })]
            : [label]),
          input,
          counter
        ]);
        function update() { counter.textContent = input.value.length + ' / ' + maxLength; }
        input.addEventListener('input', update);
        update();
        return { group: group, input: input };
      }

      var reason = field(
        'manualReason', 'Why can’t you answer the question?', false, limits.reasonMax, 4,
        'Example: I found it in the corridor and never met the owner, so I do not know the answer.'
      );
      var evidence = field(
        'manualEvidence', 'Additional information or evidence', true, limits.evidenceMax, 4,
        'Anything that helps the admin check your claim: where and when you found it, marks on it, what is inside.'
      );

      var submit = LF.el('button', { type: 'submit', class: 'btn-save', text: 'Submit Request' });
      var cancel = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Cancel' });
      cancel.addEventListener('click', function () { close.click(); });

      var form = LF.el('form', { id: 'manualForm', class: 'claim-form', novalidate: 'novalidate' }, [
        LF.el('p', {
          class: 'claim-intro',
          text: 'Not sure of the answer? Tell the admin why and add anything that supports your claim. ' +
            'The admin reads it and decides. Nothing is approved automatically.'
        }),
        reason.group,
        evidence.group,
        LF.el('p', {
          class: 'claim-hint',
          text: canAnswer()
            ? 'Sending this does not use your answer attempts. You can still answer the question later.'
            : 'Sending this does not change your answer attempts.'
        })
      ]);
      submit.setAttribute('form', 'manualForm');

      body.replaceChildren(form);
      var buttons = [];
      if (canAnswer()) buttons.push(altButton('Back to the question', showQuestionForm));
      buttons.push(cancel, submit);
      actions.replaceChildren.apply(actions, buttons);
      reason.input.focus();

      reason.input.addEventListener('input', function () {
        LF.fieldError(reason.input, '');
        showMessage(form, '');
      });

      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        showMessage(form, '');
        var why = reason.input.value.trim();
        if (why.length < limits.reasonMin) {
          LF.fieldError(
            reason.input,
            why ? 'Please explain a little more (at least ' + limits.reasonMin + ' characters).' : 'Please tell the admin why you cannot answer.'
          );
          reason.input.focus();
          return;
        }

        LF.setBusy(submit, true, 'Sending...');
        reason.input.disabled = true;
        evidence.input.disabled = true;
        try {
          var fresh = await LF.request('/found/' + encodeURIComponent(item.id) + '/claim/manual', {
            method: 'POST',
            body: { reason: why, evidence: evidence.input.value.trim() }
          });
          info = fresh;
          LF.toast('Request sent. An admin will review it.', 'success');
          showManualSent(true);
          loadFound(); // the list now shows "Manual Verification Required"
        } catch (error) {
          LF.setBusy(submit, false);
          reason.input.disabled = false;
          evidence.input.disabled = false;
          if (error.status === 409) {
            // already sent (another tab) or verified meanwhile: show the real state
            try { showQuestion(await LF.request('/found/' + encodeURIComponent(item.id) + '/claim')); loadFound(); return; } catch (e) { /* fall through */ }
          }
          showMessage(form, error.message, 'error');
        }
      });
    }

    // ---------- The verification question ----------
    function showQuestionForm() {
      var input = LF.el('input', {
        type: 'text', id: 'claimAnswer', class: 'form-input', maxlength: '100',
        autocomplete: 'off', placeholder: 'Type your answer', 'aria-describedby': 'claimHint'
      });
      var submit = LF.el('button', { type: 'submit', class: 'btn-save', text: 'Verify' });
      var cancel = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Cancel' });
      var attemptsNote = LF.el('p', { id: 'claimHint', class: 'claim-hint' });
      var maxAttempts = Math.max(3, info.attemptsLeft || 0);

      function setAttempts(left) {
        var dots = LF.el('span', { class: 'attempt-dots', 'aria-hidden': 'true' });
        for (var i = 0; i < maxAttempts; i++) {
          dots.appendChild(LF.el('span', { class: 'attempt-dot' + (i >= left ? ' is-used' : '') }));
        }
        attemptsNote.replaceChildren(
          dots,
          LF.el('span', {
            text: left + ' attempt' + (left === 1 ? '' : 's') + ' left. Capitals, spaces and punctuation do not matter.'
          })
        );
      }
      setAttempts(info.attemptsLeft);

      var form = LF.el('form', { class: 'claim-form', novalidate: 'novalidate' }, [
        LF.el('p', { class: 'claim-intro', text: 'The owner of the lost item wrote a private question. Look at the item you found and answer it to show it really is theirs.' }),
        LF.el('p', { class: 'claim-question' }, [
          LF.el('span', { class: 'verify-label', text: 'Question' }),
          LF.el('span', { text: info.question })
        ]),
        LF.el('label', { for: 'claimAnswer', class: 'claim-label', text: 'Your answer' }),
        input,
        attemptsNote
      ]);
      body.replaceChildren(form);
      var manualOption = altButton('Request Manual Verification', showManualForm);
      actions.replaceChildren(manualOption, cancel, submit);
      submit.setAttribute('form', 'claimForm');
      form.id = 'claimForm';
      cancel.addEventListener('click', function () { close.click(); });
      input.focus();

      function shake() {
        input.classList.remove('is-shaking');
        void input.offsetWidth; // restart the animation
        input.classList.add('is-shaking');
      }

      input.addEventListener('input', function () {
        input.removeAttribute('aria-invalid');
        showMessage(form, '');
      });

      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        showMessage(form, '');
        if (!input.value.trim()) {
          input.setAttribute('aria-invalid', 'true');
          showMessage(form, 'Please type your answer.', 'error');
          shake();
          input.focus();
          return;
        }

        LF.setBusy(submit, true, 'Checking...');
        input.disabled = true;
        manualOption.disabled = true;
        try {
          await LF.request('/found/' + encodeURIComponent(item.id) + '/claim', {
            method: 'POST',
            body: { answer: input.value }
          });
          LF.toast('Verified. Your claim is now pending administrator review.', 'success');
          showDone(
            'Your claim is now pending administrator review. Passing verification does not approve it automatically.',
            'Answer verified'
          );
        } catch (error) {
          var data = error.data || {};
          LF.setBusy(submit, false);
          input.disabled = false;
          manualOption.disabled = false;
          if (typeof data.attemptsLeft === 'number') info.attemptsLeft = data.attemptsLeft;
          if (data.manual) info.manual = data.manual;
          if (data.locked || error.status === 429) {
            info.locked = true;
            route(); // "Claim locked" (with the manual option), or the sent request if there is one
            return;
          }
          if (typeof data.attemptsLeft === 'number') setAttempts(data.attemptsLeft);
          input.setAttribute('aria-invalid', 'true');
          showMessage(form, error.message, 'error');
          shake();
          input.select();
          input.focus();
        }
      });
    }

    LF.request('/found/' + encodeURIComponent(item.id) + '/claim')
      .then(showQuestion)
      .catch(function (error) {
        body.replaceChildren(LF.el('p', { class: 'claim-message claim-error', role: 'alert', text: error.message }));
      });
  }

  // ---------- The Status cell ----------
  // Always: the status badge. Under it, one plain sentence about what happens next.
  function statusCell(item, isLost) {
    var status = item.status || 'pending';
    var parts = [LF.el('span', { class: 'status-badge status-' + status, text: status })];

    if (status === 'pending') {
      parts.push(LF.el('span', { class: 'status-sub', text: 'Waiting for a match' }));
    } else if (status === 'returned') {
      parts.push(LF.el('span', { class: 'status-sub', text: isLost ? 'Returned to you' : 'Returned to the owner' }));
    } else if (status === 'matched') {
      if (isLost) {
        parts.push(LF.el('span', { class: 'status-sub', text: 'Possible match found' }));
      } else if (item.claimRequired && !item.claimVerified && !item.manualRequested) {
        var claim = LF.el('button', { type: 'button', class: 'btn-claim', text: 'Claim' });
        claim.addEventListener('click', function () { openClaimDialog(item, claim); });
        parts.push(claim);
        parts.push(LF.el('span', { class: 'status-sub', text: 'Answer the owner’s question' }));
      } else {
        if (item.claimRequired && item.claimVerified) {
          parts.push(LF.el('span', { class: 'verify-badge verify-passed', text: '✓ Verified' }));
        } else if (item.claimRequired && item.manualRequested) {
          parts.push(LF.el('span', { class: 'verify-badge verify-manual', text: 'Manual Verification Required' }));
        }
        parts.push(LF.el('span', { class: 'status-sub', text: 'Pending administrator review' }));
        if (item.claimRequired && !item.claimVerified && item.manualRequested) {
          var request = LF.el('button', { type: 'button', class: 'btn-view', text: 'View request' });
          request.addEventListener('click', function () { openClaimDialog(item, request); });
          parts.push(request);
        }
      }
    }
    return LF.el('div', { class: 'status-stack' }, parts);
  }

  // ---------- Rows ----------
  function titleOf(item, isLost) {
    return isLost
      ? LF.stripLabel(item.itemName) || 'Lost item'
      : LF.categoryLabel(item.category);
  }

  function metaOf(item, isLost) {
    if (isLost) return LF.categoryLabel(item.category);
    return LF.stripLabel(item.description) || item.location || '';
  }

  function thumb(item) {
    var box = LF.el('span', { class: 'item-thumb' });
    var url = LF.fileUrl(item.image);
    if (!url) {
      box.appendChild(LF.icon('image', 22));
      return box;
    }
    var image = LF.lazyImage(url, '');
    image.addEventListener('error', function () {
      image.remove();
      box.appendChild(LF.icon('image', 22));
    });
    box.appendChild(image);
    return box;
  }

  function row(item, isLost) {
    var view = LF.el('button', { type: 'button', class: 'btn-view', text: 'View' });
    view.addEventListener('click', function () {
      openReportDialog(item, isLost, view);
    });

    var summary = LF.el('div', { class: 'item-cell' }, [
      thumb(item),
      LF.el('div', {}, [
        LF.el('span', { class: 'item-title', text: titleOf(item, isLost) }),
        LF.el('span', { class: 'item-meta', text: metaOf(item, isLost).slice(0, 60) }),
        view
      ])
    ]);

    return LF.el('tr', {}, [
      LF.el('td', {}, [LF.el('span', { class: 'ref-id', text: item.referenceId || '—' })]),
      LF.el('td', {}, [summary]),
      LF.el('td', { text: LF.formatDate(isLost ? item.dateLost : item.dateFound) }),
      LF.el('td', {}, [statusCell(item, isLost)])
    ]);
  }

  // ---------- Search + status filter ----------
  function fold(text) {
    return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  function passes(item, isLost) {
    if (filter.status !== 'all' && (item.status || 'pending') !== filter.status) return false;
    var words = fold(filter.text).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    var haystack = fold([
      item.referenceId, titleOf(item, isLost), LF.categoryLabel(item.category),
      item.location, LF.stripLabel(item.description), (item.keywords || []).join(' ')
    ].join(' '));
    return words.every(function (word) { return haystack.indexOf(word) !== -1; });
  }

  function draw(pager, items, isLost, firstPage) {
    if (items === null) return;
    var shown = items.filter(function (item) { return passes(item, isLost); });
    var empty = !items.length
      ? (isLost
          ? { icon: 'search', title: 'No lost reports yet', text: 'Lost something? Report it and we will look for a match.', action: { label: 'Report a lost item', href: 'report-lost.html' } }
          : { icon: 'box', title: 'No found reports yet', text: 'Found something? Report it so its owner can claim it.', action: { label: 'Report a found item', href: 'report-found.html' } })
      : { icon: 'search', tone: 'gray', title: 'No reports match', text: 'Try a different search or status filter.' };
    pager.show(shown.map(function (item) { return row(item, isLost); }), empty, firstPage);

    var needsClaim = !isLost && items.some(function (item) {
      return item.status === 'matched' && item.claimRequired && !item.claimVerified && !item.manualRequested;
    });
    setCount(isLost ? 'lostCount' : 'foundCount', items.length, needsClaim);
  }

  function render(firstPage) {
    draw(lostPager, lostItems, true, firstPage);
    draw(foundPager, foundItems, false, firstPage);
  }

  var searchInput = document.getElementById('reportSearch');
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      filter.text = searchInput.value;
      render(true);
    });
  }

  var chips = document.querySelectorAll('.filter-chip[data-status]');
  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      filter.status = chip.dataset.status;
      chips.forEach(function (other) {
        var on = other === chip;
        other.classList.toggle('is-active', on);
        other.setAttribute('aria-pressed', String(on));
      });
      render(true);
    });
  });

  // ---------- Load ----------
  lostPager.message('Loading...');
  foundPager.message('Loading...');
  setCount('lostCount', null);
  setCount('foundCount', null);

  LF.request('/lost/my')
    .then(function (items) {
      lostItems = items;
      draw(lostPager, lostItems, true);
    })
    .catch(function (error) { lostPager.message(LF.loadError(error)); });

  function loadFound() {
    return LF.request('/found/my')
      .then(function (items) {
        foundItems = items;
        draw(foundPager, foundItems, false);
      })
      .catch(function (error) { foundPager.message(LF.loadError(error)); });
  }
  loadFound();
});
