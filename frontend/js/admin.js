// js/admin.js  |  Admin panel
// Approve matches, review unmatched items, manage accounts (5 rows per page in every table)
LF.ready(function () {
  var matchedBody = document.querySelector('#matchedTable tbody');
  var unmatchedBody = document.querySelector('#unmatchedTable tbody');
  var usersBody = document.querySelector('#usersTable tbody');
  if (!matchedBody || !unmatchedBody) return;

  var matchedPager = LF.pager(matchedBody, { columns: 7 });
  var unmatchedPager = LF.pager(unmatchedBody, { columns: 6 });
  var usersPager = usersBody ? LF.pager(usersBody, { columns: 7 }) : null;

  var matchData = null;      // the Matches table data as last loaded (null = still loading)
  var unmatchedData = null;  // { lost: [...], found: [...] }
  var usersLoaded = false;

  // Messages slide in at the top right and fade away by themselves
  function showNotice(text, type) {
    LF.toast(text, type || 'success');
  }

  // What you decided in this visit (shown in Recent activity, newest first)
  var sessionLog = [];
  function logDecision(text, tone, iconName) {
    sessionLog.unshift({ text: text, tone: tone, icon: iconName, at: Date.now() });
    sessionLog = sessionLog.slice(0, 6);
    renderDashboard();
  }

  // The row changes colour (green = approved, red = rejected / deleted), then slides away.
  function leaveRow(button, tone) {
    var row = button && button.closest ? button.closest('tr') : null;
    if (!row || LF.reduceMotion) return Promise.resolve();
    row.classList.add(tone === 'ok' ? 'row-ok' : 'row-bad');
    return new Promise(function (resolve) {
      setTimeout(function () {
        row.classList.add('row-leaving');
        setTimeout(resolve, 300);
      }, 320);
    });
  }

  // ---------- Claim Verification (the owner's private question; the answer is never available) ----------
  var VERIFY_LABELS = {
    passed: 'Passed',
    manual: 'Manual Verification Required',
    waiting: 'Waiting',
    locked: 'Locked',
    'not-required': 'Not required'
  };

  var VERIFY_NOTES = {
    passed: 'Pending your review',
    manual: 'Read the explanation, then decide',
    waiting: 'Finder has not answered',
    locked: 'Locked for 24 hours',
    'not-required': 'Older report'
  };

  function verifyBadge(verification) {
    var state = (verification && verification.status) || 'not-required';
    return LF.el('span', { class: 'verify-badge verify-' + state, text: VERIFY_LABELS[state] || state });
  }

  // badge + one short sentence (used in the Matches table)
  function verifyCell(verification) {
    var state = (verification && verification.status) || 'not-required';
    return LF.el('div', { class: 'cell-stack' }, [
      verifyBadge(verification),
      LF.el('span', { class: 'cell-sub', text: VERIFY_NOTES[state] || '' })
    ]);
  }

  // Approving needs a passed verification, or a Manual Verification request that the admin reviews
  // (the server checks this too). Nothing is ever approved without the admin pressing Approve.
  function canApprove(verification) {
    return !verification || !verification.required || verification.status === 'passed' || verification.status === 'manual';
  }

  // ---------- Matched items ----------
  function matchRow(found) {
    var lost = found.matchedWith || {};
    var student = lost.user || {};
    var score = Math.round(found.matchScore || 0);

    var verification = found.verification || null;
    var approve = LF.el('button', { type: 'button', class: 'btn-approve', text: 'Approve & Return' });
    if (!canApprove(verification)) {
      approve.disabled = true;
      approve.title = 'The finder has not passed the Claim Verification Question or asked for Manual Verification yet.';
    }
    approve.addEventListener('click', function () {
      approveReturn(found.id, approve, verification);
    });

    var decline = LF.el('button', { type: 'button', class: 'btn-decline', text: 'Reject' });
    decline.addEventListener('click', function () {
      declineMatch(found.id, decline);
    });

    var view = LF.el('button', { type: 'button', class: 'btn-view', text: 'View' });
    view.addEventListener('click', function () {
      openMatchDialog(found, view);
    });

    return LF.el('tr', {}, [
      LF.el('td', {}, [view]),
      LF.el('td', {}, [
        LF.el('span', { class: 'match-score' + (score >= 80 ? '' : ' match-score-mid'), text: String(score) })
      ]),
      LF.el('td', {}, [verifyCell(verification)]),
      LF.el('td', { text: student.name || '\u2014' }),
      LF.el('td', { text: student.email || '\u2014' }),
      LF.el('td', { text: LF.formatDate(found.dateFound) }),
      LF.el('td', {}, [LF.el('div', { class: 'action-buttons' }, [approve, decline])])
    ]);
  }

  function loadMatches() {
    matchedPager.message('Loading...');
    return LF.request('/admin/matches')
      .then(function (matches) {
        matchData = matches;
        matchedPager.show(matches.map(matchRow), { icon: 'check', tone: 'ok', title: 'All caught up', text: 'No matches are waiting for your approval.' });
        renderDashboard();
      })
      .catch(function (error) {
        matchedPager.message(LF.loadError(error));
      });
  }

  async function approveReturn(foundId, button, verification) {
    var manual = !!verification && verification.status === 'manual';
    var yes = await LF.confirm({
      title: manual ? 'Approve without the answer?' : 'Approve this match?',
      message: manual
        ? 'The finder did not answer the verification question. You are approving based on their explanation. The item is marked as returned and the student is notified by email.'
        : 'The item is marked as returned and the student is notified by email.',
      confirmText: 'Approve & Return',
      tone: 'ok',
      trigger: button
    });
    if (!yes) return;

    LF.setBusy(button, true, 'Approving...');
    try {
      var data = await LF.request('/admin/approve/' + encodeURIComponent(foundId), { method: 'PUT' });
      showNotice(
        data.emailSent
          ? 'Item returned. The student was notified by email.'
          : 'Item returned. (Email not sent: ' + (data.emailNote || 'unknown reason') + ')',
        'success'
      );
      logDecision('Approved a match and returned the item', 'ok', 'check');
      await leaveRow(button, 'ok');
      loadMatches();
    } catch (error) {
      showNotice(error.message, 'error');
      LF.setBusy(button, false);
    }
  }

  async function declineMatch(foundId, button) {
    var yes = await LF.confirm({
      title: 'Reject this match?',
      message:
        'Use this when the two reports are not really the same item, or the found report looks false.\n\n' +
        'The FOUND report (and its photo) will be deleted. The LOST report goes back to Unmatched and waits for another match.\n\n' +
        'This cannot be undone.',
      confirmText: 'Reject match',
      tone: 'danger',
      icon: 'x',
      trigger: button
    });
    if (!yes) return;

    LF.setBusy(button, true, 'Rejecting...');
    try {
      var data = await LF.request('/admin/decline/' + encodeURIComponent(foundId), { method: 'PUT' });
      // the server says "declined"; the screen says "rejected" everywhere
      showNotice(String(data.message || 'Match rejected.').replace(/declined/i, 'rejected'), 'success');
      logDecision('Rejected a match', 'danger', 'x');
      await leaveRow(button, 'bad');
      loadMatches();
      loadUnmatched();
      loadUsers(); // the finder's report count changes
    } catch (error) {
      showNotice(error.message, 'error');
      LF.setBusy(button, false);
    }
  }

  // ---------- Unmatched items ----------
  function unmatchedRow(entry) {
    var item = entry.item;
    var isLost = entry.type === 'Lost';
    var person = item.user || {};

    var view = LF.el('button', { type: 'button', class: 'btn-view', text: 'View' });
    view.addEventListener('click', function () {
      openDetailsDialog(entry, view);
    });

    var del = LF.el('button', { type: 'button', class: 'btn-delete', text: 'Delete' });
    del.addEventListener('click', function () {
      deleteReport(entry, del);
    });

    return LF.el('tr', {}, [
      LF.el('td', {}, [
        LF.el('span', { class: 'status-badge ' + (isLost ? 'badge-lost' : 'badge-found'), text: entry.type })
      ]),
      LF.el('td', {}, [LF.el('span', { class: 'ref-id', text: item.referenceId || '\u2014' })]),
      LF.el('td', {}, [view]),
      LF.el('td', { text: LF.formatDate(isLost ? item.dateLost : item.dateFound) }),
      LF.el('td', {}, [
        LF.el('div', { class: 'cell-stack' }, [
          LF.el('div', { text: person.name || '\u2014' }),
          LF.el('div', { class: 'cell-sub', text: person.email || '' })
        ])
      ]),
      LF.el('td', {}, [del])
    ]);
  }

  // ---------- Details pop-ups (the shared code lives in api.js) ----------

  // Unmatched Items -> Details -> View
  function openDetailsDialog(entry, trigger) {
    var isLost = entry.type === 'Lost';
    var close = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Close' });

    var box = LF.el('div', { class: 'modal modal-wide', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'detailsTitle' }, [
      LF.el('h3', { id: 'detailsTitle', class: 'details-title' }, [
        LF.el('span', { class: 'status-badge ' + (isLost ? 'badge-lost' : 'badge-found'), text: entry.type }),
        LF.el('span', { text: 'Item details' })
      ]),
      LF.el('div', { class: 'modal-body' }, [LF.itemDetails(entry.item, isLost)]),
      LF.el('div', { class: 'modal-actions' }, [close])
    ]);

    LF.openDialog(box, trigger, close);
  }

  // Matched Items -> Details -> View: the lost and the found report in rows that line up,
  // so every fact (and both "View Image" buttons) sit side by side.
  function openMatchDialog(found, trigger) {
    var lost = found.matchedWith || {};
    var score = Math.round(found.matchScore || 0);
    var close = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Close' });

    function norm(value) { return String(value || '').trim().toLowerCase(); }
    function text(value) { return document.createTextNode(value || '\u2014'); }
    function daysApart(a, b) { return Math.abs(new Date(a) - new Date(b)) / 86400000; }

    function chips(words, others) {
      words = words || [];
      var other = (others || []).map(norm);
      if (!words.length) return document.createTextNode('None');
      return LF.el('span', {}, words.map(function (word) {
        var shared = other.indexOf(norm(word)) !== -1;
        return LF.el('span', { class: 'chip' + (shared ? ' chip-match' : ''), text: word });
      }));
    }

    function who(item) {
      var user = item.user || {};
      return LF.el('div', {}, [
        LF.el('div', { text: user.name || '\u2014' }),
        LF.el('div', { class: 'cell-sub', text: user.email || '' })
      ]);
    }

    function refChip(item) {
      return LF.el('span', { class: 'ref-id', text: item.referenceId || '\u2014' });
    }

    // Why the matcher linked them (sent by the server). Missing on very old servers.
    var why = found.match || null;
    var shared = (why && why.sharedWords) || [];

    // A shared word may be written slightly differently ("keychains" / "keychain"), so match the start.
    function isSharedWord(piece) {
      var lower = piece.toLowerCase();
      return shared.some(function (word) {
        return lower.indexOf(word) === 0 || (word.length > 3 && word.slice(-1) === 'y' && lower.indexOf(word.slice(0, -1) + 'ie') === 0);
      });
    }

    // The text with the shared words marked. Words that sit next to each other (only spaces or a
    // hyphen between them) become ONE highlight: "ESSENTIAL LIP BALM 03 CAMELLIA", not five boxes.
    // A pasted-in "Text:" label is left out. Returns { node, count } (count = number of highlights).
    function highlighted(value, emptyText) {
      var textValue = LF.stripLabel(value);
      if (!textValue) return { node: document.createTextNode(emptyText || '\u2014'), count: 0 };
      if (!shared.length) return { node: document.createTextNode(textValue), count: 0 };

      var GAP = /^[ \t-]+$/;                       // what may sit between two words of one highlight
      var parts = textValue.split(/([A-Za-z0-9]+)/); // odd places = words, even places = what is between
      var hit = [];
      var i;

      for (i = 1; i < parts.length; i += 2) hit[i] = isSharedWord(parts[i]);

      // "key chain" is the shared word "keychain" written as two words: mark both halves
      for (i = 1; i + 2 < parts.length; i += 2) {
        if (!hit[i] && !hit[i + 2] && GAP.test(parts[i + 1]) && isSharedWord(parts[i] + parts[i + 2])) {
          hit[i] = true;
          hit[i + 2] = true;
        }
      }

      var box = document.createElement('span');
      var count = 0;
      i = 0;
      while (i < parts.length) {
        if (i % 2 === 1 && hit[i]) {
          var run = parts[i];
          var k = i;
          while (k + 2 < parts.length && hit[k + 2] && GAP.test(parts[k + 1])) {
            run += parts[k + 1] + parts[k + 2]; // keep the original spaces and capitals
            k += 2;
          }
          box.appendChild(LF.el('mark', { class: 'hl', text: run }));
          count += 1;
          i = k + 1;
        } else {
          if (parts[i]) box.appendChild(document.createTextNode(parts[i]));
          i += 1;
        }
      }
      return { node: box, count: count };
    }

    var rows = [];
    // tag = a green note such as "same" when the two reports agree on this row
    function row(label, lostNode, foundNode, tag) {
      var labelParts = [LF.el('span', { class: 'cmp-label-text', text: label })];
      if (tag) labelParts.push(LF.el('span', { class: 'cmp-tag', text: '\u2713 ' + tag }));
      rows.push(LF.el('div', { class: 'cmp-row' + (tag ? ' cmp-same' : '') }, [
        LF.el('div', { class: 'cmp-label' }, labelParts),
        LF.el('div', { class: 'cmp-cell', 'data-side': 'Lost' }, [lostNode]),
        LF.el('div', { class: 'cmp-cell', 'data-side': 'Found' }, [foundNode])
      ]));
    }

    var sameCategory = !!norm(lost.category) && norm(lost.category) === norm(found.category);
    var samePlace = !!norm(lost.location) && norm(lost.location) === norm(found.location);
    var closeDates = !!(lost.dateLost && found.dateFound) && daysApart(lost.dateLost, found.dateFound) <= 5;
    var foundWords = (found.keywords || []).map(norm);
    var sharedWords = (lost.keywords || []).some(function (word) { return foundWords.indexOf(norm(word)) !== -1; });

    row('Reference ID', refChip(lost), refChip(found));
    row('Item name', highlighted(lost.itemName).node, text(''));
    row('Category', text(LF.categoryLabel(lost.category)), text(LF.categoryLabel(found.category)), sameCategory ? 'same' : '');
    var lostDescription = highlighted(lost.description, 'No description given');
    var foundDescription = highlighted(found.description, 'No description given');
    row('Description', lostDescription.node, foundDescription.node, lostDescription.count && foundDescription.count ? 'shared' : '');
    row('Keywords', chips(lost.keywords, found.keywords), chips(found.keywords, lost.keywords), sharedWords ? 'shared' : '');
    row('Location', text(lost.location), text(found.location), samePlace ? 'same' : '');
    row('Date', text(LF.formatDate(lost.dateLost)), text(LF.formatDate(found.dateFound)), closeDates ? 'close' : '');
    row('Reported by', who(lost), who(found));
    row('Photo', LF.photoViewer(lost, true), LF.photoViewer(found, false));

    // The reason for the match, or a warning when there is no shared word at all
    function whyBanner() {
      if (!why) return document.createTextNode('');

      if (!why.matchable) {
        return LF.el('div', { class: 'cmp-why cmp-why-warn', role: 'alert' }, [
          LF.el('strong', { text: 'Possible false match. ' }),
          document.createTextNode(
            'These reports share no words in their name, description or keywords' +
              (why.foundBeforeLost ? ', and the item was found long before it was lost' : '') +
              '. Check the photos, then Reject it if they are different items.'
          )
        ]);
      }

      var parts = [LF.el('strong', { text: 'Matched on: ' })];
      shared.forEach(function (word) { parts.push(LF.el('span', { class: 'chip chip-match', text: word })); });
      if (why.place === 'same') parts.push(LF.el('span', { class: 'why-tag', text: 'same place' }));
      else if (why.place === 'partial') parts.push(LF.el('span', { class: 'why-tag', text: 'similar place' }));
      if (why.datesClose) parts.push(LF.el('span', { class: 'why-tag', text: 'dates within 5 days' }));
      if (why.colorConflict) parts.push(LF.el('span', { class: 'why-tag why-tag-warn', text: 'different colours' }));
      return LF.el('div', { class: 'cmp-why' }, parts);
    }

    // What the finder wrote when they could not answer the question (shown to admins only)
    function manualBlock(manual) {
      var parts = [
        LF.el('p', { class: 'manual-box-head' }, [
          LF.el('span', { class: 'manual-title' }, [
            LF.icon('user', 15),
            LF.el('strong', { text: 'Manual Verification request' })
          ]),
          LF.el('span', { class: 'manual-date', text: LF.formatDate(manual.requestedAt) })
        ]),
        LF.el('span', { class: 'verify-label', text: 'Why they cannot answer the question' }),
        LF.el('p', { class: 'manual-text', text: manual.reason || '\u2014' }),
        LF.el('span', { class: 'verify-label', text: 'Additional information or evidence' }),
        LF.el('p', { class: 'manual-text' + (manual.evidence ? '' : ' manual-none'), text: manual.evidence || 'Nothing added.' })
      ];
      return LF.el('div', { class: 'manual-box' }, parts);
    }

    // Claim Verification: the question, and whether the finder answered it correctly
    function verificationBox() {
      var info = found.verification;
      if (!info) return document.createTextNode('');

      var parts = [
        LF.el('div', { class: 'verify-head' }, [
          LF.el('strong', { text: 'Claim verification ' }),
          verifyBadge(info)
        ])
      ];
      if (!info.required) {
        parts.push(LF.el('p', { class: 'verify-line', text: 'This is an older lost report with no verification question. Review it as usual.' }));
      } else {
        parts.push(LF.el('p', { class: 'verify-q' }, [
          LF.el('span', { class: 'verify-label', text: 'Owner\u2019s question' }),
          LF.el('span', { text: info.question || '\u2014' })
        ]));
        var line;
        var manual = info.manual || null;
        if (info.status === 'passed') {
          line = 'The finder answered correctly on ' + LF.formatDate(info.verifiedAt) + '. You can approve or reject this claim.' +
            (manual ? ' They had also sent a Manual Verification request (below).' : '');
        } else if (info.status === 'manual') {
          line = 'The finder could not answer the question and asked for Manual Verification on ' + LF.formatDate(manual && manual.requestedAt) +
            (info.failedAttempts ? ' (' + info.failedAttempts + ' wrong answer' + (info.failedAttempts === 1 ? '' : 's') + ' so far)' : '') +
            '. Read what they sent, then approve or reject. Nothing was approved automatically.';
        } else if (info.status === 'locked') {
          line = 'The finder used all wrong-answer attempts and is locked out for 24 hours. You can reject this match. A Manual Verification request would unlock approval.';
        } else {
          line = 'The finder has not answered yet' + (info.failedAttempts ? ' (' + info.failedAttempts + ' wrong so far)' : '') + '. Approval unlocks after a correct answer or a Manual Verification request.';
        }
        parts.push(LF.el('p', { class: 'verify-line', text: line }));
        if (manual) parts.push(manualBlock(manual));
        parts.push(LF.el('p', { class: 'verify-line verify-private', text: 'The correct answer is stored encrypted and cannot be viewed by anyone.' }));
      }
      return LF.el('div', { class: 'verify-box verify-box-' + info.status }, parts);
    }

    var head = LF.el('div', { class: 'cmp-head' }, [
      LF.el('div', {}),
      LF.el('div', { class: 'cmp-col' }, [LF.el('span', { class: 'status-badge badge-lost', text: 'Lost report' })]),
      LF.el('div', { class: 'cmp-col' }, [LF.el('span', { class: 'status-badge badge-found', text: 'Found report' })])
    ]);

    var box = LF.el('div', { class: 'modal modal-xwide', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'matchTitle' }, [
      LF.el('h3', { id: 'matchTitle', class: 'details-title' }, [
        LF.el('span', { text: 'Match details' }),
        LF.el('span', { class: 'match-score' + (score >= 80 ? '' : ' match-score-mid'), text: 'Score ' + score })
      ]),
      LF.el('div', { class: 'modal-body' }, [
        verificationBox(),
        whyBanner(),
        LF.el('p', { class: 'cmp-note', text: 'Green rows and highlighted words show what the two reports have in common. "Close" means the dates are within 5 days.' }),
        LF.el('div', { class: 'cmp', role: 'table' }, [head].concat(rows))
      ]),
      LF.el('div', { class: 'modal-actions' }, [close])
    ]);

    LF.openDialog(box, trigger, close);
  }

  async function deleteReport(entry, button) {
    var who = (entry.item.user && entry.item.user.name) || 'this person';
    var yes = await LF.confirm({
      title: 'Delete this report?',
      message:
        'The ' + entry.type.toLowerCase() + ' report by ' + who + ' and its photo will be permanently removed. Use this for false reports.',
      confirmText: 'Delete report',
      tone: 'danger',
      trigger: button
    });
    if (!yes) return;

    LF.setBusy(button, true, 'Deleting...');
    try {
      await LF.request(
        '/admin/unmatched/' + encodeURIComponent(entry.type.toLowerCase()) + '/' + encodeURIComponent(entry.item.id),
        { method: 'DELETE' }
      );
      showNotice('Report deleted.', 'success');
      logDecision('Deleted a ' + entry.type.toLowerCase() + ' report', 'danger', 'trash');
      await leaveRow(button, 'bad');
      loadUnmatched();
      loadUsers(); // the owner's report count changes
    } catch (error) {
      showNotice(error.message, 'error');
      LF.setBusy(button, false);
    }
  }

  function loadUnmatched() {
    unmatchedPager.message('Loading...');
    return LF.request('/admin/unmatched')
      .then(function (data) {
        var rows = []
          .concat(data.lost.map(function (item) { return { type: 'Lost', item: item }; }))
          .concat(data.found.map(function (item) { return { type: 'Found', item: item }; }))
          .sort(function (a, b) {
            return new Date(b.item.createdAt) - new Date(a.item.createdAt);
          });
        unmatchedData = data;
        unmatchedPager.show(rows.map(unmatchedRow), { icon: 'inbox', tone: 'ok', title: 'Nothing needs review', text: 'Every report is matched or waiting for its pair.' });
        renderDashboard();
      })
      .catch(function (error) {
        unmatchedPager.message(LF.loadError(error));
      });
  }

  // ---------- Registered accounts ----------
  var users = [];       // the list as last loaded (also updated after an edit)
  var editingId = null; // the account whose row is currently being edited
  var search = { text: '', field: 'all' };

  // "Nicol\u00e9" and "nicole" count as the same when searching
  function fold(text) {
    return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  // Every word you type must be found (in the chosen field, or in name + email + LRN).
  function matchesSearch(person) {
    var words = fold(search.text).split(/\s+/).filter(Boolean);
    if (!words.length) return true;

    var haystack =
      search.field === 'all'
        ? fold(person.name + ' ' + person.email + ' ' + (person.lrn || ''))
        : fold(person[search.field]);

    return words.every(function (word) {
      return haystack.indexOf(word) !== -1;
    });
  }

  // firstPage = true when the search changed (so you never stay on an empty page 3)
  // While one row is being edited, the column widths are held where they were, so the
  // edit boxes don't push the other columns around (that made the other rows wrap and jump).
  var usersTable = document.getElementById('usersTable');
  var frozenWidths = null;
  var INPUT_FLOORS = [160, 200, 130, 140]; // Name, Email, Role, LRN: room for the edit boxes
  // Columns that can spare width, and the least each one needs. The Action column never gives any
  // up, so its buttons keep their single line.
  var DONORS = [{ index: 1, keep: 190 }, { index: 4, keep: 112 }, { index: 5, keep: 100 }];

  function releaseColumns() {
    frozenWidths = null;
    if (!usersTable) return;
    usersTable.classList.remove('is-editing');
    usersTable.style.tableLayout = '';
    usersTable.style.width = '';
    usersTable.querySelectorAll('thead th').forEach(function (th) { th.style.width = ''; });
  }

  function measureColumns() {
    if (!usersTable || frozenWidths || getComputedStyle(usersTable).display !== 'table') return;
    var heads = usersTable.querySelectorAll('thead th');
    var widths = Array.prototype.map.call(heads, function (th) { return th.getBoundingClientRect().width; });
    if (widths.length < 7 || widths.some(function (w) { return !w; })) return;

    INPUT_FLOORS.forEach(function (floor, i) {
      var missing = Math.max(0, floor - widths[i]);
      DONORS.forEach(function (donor) {
        if (missing <= 0 || donor.index === i) return;
        var take = Math.min(missing, Math.max(0, widths[donor.index] - donor.keep));
        widths[donor.index] -= take;
        widths[i] += take;
        missing -= take;
      });
      widths[i] += missing; // nobody could spare it: the table gets a little wider (it scrolls inside its box)
    });
    frozenWidths = widths;
  }

  function applyColumns() {
    if (!usersTable) return;
    if (editingId === null || !frozenWidths) return releaseColumns();
    var heads = usersTable.querySelectorAll('thead th');
    var total = 0;
    usersTable.classList.add('is-editing');
    usersTable.style.tableLayout = 'fixed';
    frozenWidths.forEach(function (w, i) {
      total += w;
      if (heads[i]) heads[i].style.width = w + 'px';
    });
    usersTable.style.width = total + 'px';
  }

  function renderUsers(firstPage) {
    if (editingId !== null) measureColumns(); // before the row changes into the edit form
    var shown = users.filter(matchesSearch);
    var searching = search.text.trim() !== '';

    var count = document.getElementById('userCount');
    if (count) {
      count.textContent = searching
        ? 'Showing ' + shown.length + ' of ' + users.length + ' accounts'
        : users.length + (users.length === 1 ? ' account' : ' accounts');
    }

    var emptyText = !users.length
      ? { icon: 'users', title: 'No accounts yet', text: 'Accounts appear here once people register.' }
      : { icon: 'search', tone: 'gray', title: 'No accounts match', text: 'Nothing matched "' + search.text.trim() + '". Try another word or field.' };
    usersPager.show(shown.map(userRow), emptyText, firstPage);
    applyColumns();
  }

  var searchInput = document.getElementById('userSearch');
  var searchField = document.getElementById('userSearchField');
  var PLACEHOLDERS = {
    all: 'Search by name, email or LRN',
    name: 'Search by name',
    email: 'Search by email',
    lrn: 'Search by LRN / ID number'
  };

  if (usersPager && searchInput && searchField) {
    searchInput.addEventListener('input', function () {
      search.text = searchInput.value;
      renderUsers(true);
    });
    searchField.addEventListener('change', function () {
      search.field = searchField.value;
      searchInput.placeholder = PLACEHOLDERS[search.field] || PLACEHOLDERS.all;
      renderUsers(true);
    });
  }

  function userRow(person) {
    return person.id === editingId ? editRow(person) : viewRow(person);
  }

  function viewRow(person) {
    var isAdmin = person.role === 'admin';
    var me = LF.getUser();
    var isSelf = !!me && me.id === person.id;
    var action;

    if (isAdmin && !isSelf) {
      action = document.createTextNode('\u2014'); // other admins can't be changed from here
    } else {
      var buttons = [];

      if (!isAdmin) {
        var edit = LF.el('button', { type: 'button', class: 'btn-edit', text: 'Edit' });
        edit.addEventListener('click', function () {
          editingId = person.id;
          renderUsers();
        });
        buttons.push(edit);
      }

      var password = LF.el('button', {
        type: 'button',
        class: 'btn-password',
        text: 'Password',
        title: isSelf ? 'Change my password' : 'Change the password of ' + person.name
      });
      password.addEventListener('click', function () {
        openPasswordDialog(person, password);
      });
      buttons.push(password);

      if (!isAdmin) {
        var del = LF.el('button', { type: 'button', class: 'btn-delete', text: 'Delete' });
        del.addEventListener('click', function () {
          deleteAccount(person, del);
        });
        buttons.push(del);
      }

      action = LF.el('div', { class: 'action-buttons' }, buttons);
    }

    return LF.el('tr', {}, [
      LF.el('td', { text: person.name }),
      LF.el('td', { text: person.email }),
      LF.el('td', {}, [
        LF.el('span', { class: 'status-badge' + (isAdmin ? ' role-admin' : ''), text: person.role })
      ]),
      LF.el('td', { text: person.lrn || '\u2014' }),
      LF.el('td', { text: person.lostCount + ' lost, ' + person.foundCount + ' found' }),
      LF.el('td', { text: LF.formatDate(person.createdAt) }),
      LF.el('td', {}, [action])
    ]);
  }

  // The same row, but with boxes to fix typos in
  function editRow(person) {
    var nameInput = LF.el('input', { type: 'text', class: 'cell-input', maxlength: '100', 'aria-label': 'Full name' });
    var emailInput = LF.el('input', { type: 'email', class: 'cell-input', maxlength: '200', 'aria-label': 'Email' });
    var roleSelect = LF.el('select', { class: 'cell-input', 'aria-label': 'Role' },
      ['student', 'teacher', 'staff'].map(function (role) {
        return LF.el('option', { value: role, text: role });
      })
    );
    var lrnInput = LF.el('input', { type: 'text', class: 'cell-input', 'aria-label': 'LRN or ID number' });

    nameInput.value = person.name;
    emailInput.value = person.email;
    roleSelect.value = person.role;
    lrnInput.value = person.lrn || '';

    // Students need a 12-digit LRN; teachers and staff may leave it empty.
    function syncLrn() {
      var isStudent = roleSelect.value === 'student';
      lrnInput.placeholder = isStudent ? '12 digits' : 'Optional';
      lrnInput.maxLength = isStudent ? 12 : 30;
      if (isStudent) lrnInput.value = lrnInput.value.replace(/\D/g, '').slice(0, 12);
    }
    roleSelect.addEventListener('change', syncLrn);
    lrnInput.addEventListener('input', function () {
      if (roleSelect.value === 'student') lrnInput.value = lrnInput.value.replace(/\D/g, '');
    });
    syncLrn();

    var errorBox = LF.el('div', { class: 'cell-error', role: 'alert' });
    var save = LF.el('button', { type: 'button', class: 'btn-save', text: 'Save' });
    var cancel = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Cancel' });

    function doSave() {
      saveAccount(person, {
        name: nameInput.value,
        email: emailInput.value,
        role: roleSelect.value,
        lrn: lrnInput.value
      }, save, errorBox);
    }
    function doCancel() {
      editingId = null;
      renderUsers();
    }

    save.addEventListener('click', doSave);
    cancel.addEventListener('click', doCancel);
    [nameInput, emailInput, lrnInput].forEach(function (input) {
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') doSave();
        if (event.key === 'Escape') doCancel();
      });
    });

    var editTr = LF.el('tr', { class: 'row-editing' }, [
      LF.el('td', {}, [nameInput]),
      LF.el('td', {}, [emailInput]),
      LF.el('td', {}, [roleSelect]),
      LF.el('td', {}, [lrnInput]),
      LF.el('td', { text: person.lostCount + ' lost, ' + person.foundCount + ' found' }),
      LF.el('td', { text: LF.formatDate(person.createdAt) }),
      LF.el('td', {}, [LF.el('div', { class: 'action-buttons' }, [save, cancel]), errorBox])
    ]);
    LF.labelRow(document.getElementById('usersTable'), editTr);
    return editTr;
  }

  async function saveAccount(person, fields, button, errorBox) {
    errorBox.textContent = '';
    LF.setBusy(button, true, 'Saving...');
    try {
      var data = await LF.request('/admin/users/' + encodeURIComponent(person.id), {
        method: 'PUT',
        body: fields
      });
      Object.assign(person, data.user); // keeps the report counts
      editingId = null;
      renderUsers();
      showNotice('Account updated: ' + person.name + ' (' + person.email + ')', 'success');
      logDecision('Updated the account of ' + person.name, 'primary', 'user');
      loadMatches();   // these tables also show names and emails
      loadUnmatched();
    } catch (error) {
      errorBox.textContent = error.message; // shown right under the Save button
      LF.setBusy(button, false);
    }
  }

  // ---------- Change password (pop-up) ----------
  // For someone else: new password + confirm + YOUR admin password.
  // For yourself: new password + confirm + your current password.
  function openPasswordDialog(person, trigger) {
    var me = LF.getUser();
    var isSelf = !!me && me.id === person.id;

    function passwordField(labelText, name, autocomplete) {
      var input = LF.el('input', {
        type: 'password',
        name: name,
        class: 'modal-input',
        autocomplete: autocomplete,
        maxlength: '72',
        required: ''
      });
      var wrap = LF.el('label', { class: 'modal-field' }, [LF.el('span', { text: labelText }), input]);
      return { wrap: wrap, input: input };
    }

    var next = passwordField('New password', 'newPassword', 'new-password');
    var again = passwordField('Confirm new password', 'confirmPassword', 'new-password');
    var confirmWith = passwordField(
      isSelf ? 'Your current password' : 'Your admin password (to confirm)',
      'adminPassword',
      'current-password'
    );

    var showBox = LF.el('input', { type: 'checkbox' });
    var showRow = LF.el('label', { class: 'modal-show' }, [showBox, LF.el('span', { text: 'Show passwords' })]);
    showBox.addEventListener('change', function () {
      [next, again, confirmWith].forEach(function (field) {
        field.input.type = showBox.checked ? 'text' : 'password';
      });
    });

    var errorBox = LF.el('div', { class: 'modal-error', role: 'alert' });
    var cancel = LF.el('button', { type: 'button', class: 'btn-cancel', text: 'Cancel' });
    var save = LF.el('button', { type: 'submit', class: 'btn-save', text: 'Change Password' });

    var form = LF.el(
      'form',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'passwordTitle', novalidate: '' },
      [
        LF.el('h3', { id: 'passwordTitle', text: isSelf ? 'Change my password' : 'Change password' }),
        LF.el('p', {
          class: 'modal-sub',
          text: isSelf ? person.email : person.name + ' (' + person.email + ')'
        }),
        next.wrap,
        LF.el('p', { class: 'modal-hint', text: 'At least 6 characters.' }),
        again.wrap,
        LF.el('div', { class: 'modal-divider' }),
        confirmWith.wrap,
        showRow,
        errorBox,
        LF.el('div', { class: 'modal-actions' }, [cancel, save])
      ]
    );

    var backdrop = LF.el('div', { class: 'modal-backdrop' }, [form]);
    document.body.appendChild(backdrop);
    document.body.classList.add('modal-open');
    next.input.focus();

    function close() {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      document.body.classList.remove('modal-open');
      if (trigger && trigger.isConnected) trigger.focus();
    }

    // Esc closes; Tab stays inside the pop-up
    function onKey(event) {
      if (event.key === 'Escape') return close();
      if (event.key !== 'Tab') return;
      var items = form.querySelectorAll('input, button');
      var first = items[0];
      var last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey);

    cancel.addEventListener('click', close);
    backdrop.addEventListener('mousedown', function (event) {
      if (event.target === backdrop) close(); // clicking outside the box
    });

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      errorBox.textContent = '';

      var newPassword = next.input.value;
      var problem = '';
      if (newPassword.length < 6) problem = 'The new password must be at least 6 characters.';
      else if (newPassword !== again.input.value) problem = 'The two new passwords do not match.';
      else if (!confirmWith.input.value) {
        problem = isSelf ? 'Please enter your current password.' : 'Please enter your admin password to confirm.';
      }
      if (problem) {
        errorBox.textContent = problem;
        return;
      }

      LF.setBusy(save, true, 'Saving...');
      try {
        var data = await LF.request('/admin/users/' + encodeURIComponent(person.id) + '/password', {
          method: 'PUT',
          body: {
            newPassword: newPassword,
            confirmPassword: again.input.value,
            adminPassword: confirmWith.input.value
          }
        });

        if (isSelf && data.token) LF.saveSession(data.token, me); // keeps you logged in
        close();
        showNotice(
          isSelf
            ? 'Your password was changed.'
            : 'Password changed for ' + person.name + '. They must log in again with the new password.',
          'success'
        );
        logDecision(isSelf ? 'Changed your password' : 'Changed the password of ' + person.name, 'primary', 'lock');
      } catch (error) {
        errorBox.textContent = error.message;
        confirmWith.input.value = '';
        LF.setBusy(save, false);
        confirmWith.input.focus();
      }
    });
  }

  function loadUsers() {
    if (!usersPager) return Promise.resolve();
    usersPager.message('Loading...');
    return LF.request('/admin/users')
      .then(function (people) {
        users = people;
        usersLoaded = true;
        editingId = null;
        renderUsers();
        renderDashboard();
      })
      .catch(function (error) {
        usersPager.message(LF.loadError(error));
      });
  }

  async function deleteAccount(person, button) {
    var reports = person.lostCount + person.foundCount;
    var yes = await LF.confirm({
      title: 'Delete this account?',
      message:
        person.name + ' (' + person.email + ')\n\n' +
        (reports
          ? 'Their ' + person.lostCount + ' lost and ' + person.foundCount + ' found report(s) and photos will be deleted too.\n\n'
          : '') +
        'This cannot be undone.',
      confirmText: 'Delete account',
      tone: 'danger',
      trigger: button
    });
    if (!yes) return;

    LF.setBusy(button, true, 'Deleting...');
    try {
      var data = await LF.request('/admin/users/' + encodeURIComponent(person.id), { method: 'DELETE' });
      showNotice(
        'Account deleted (' + data.removedLost + ' lost and ' + data.removedFound + ' found report(s) removed).',
        'success'
      );
      logDecision('Deleted the account of ' + person.name, 'danger', 'trash');
      await leaveRow(button, 'bad');
      users = users.filter(function (entry) { return entry.id !== person.id; });
      renderUsers();
      loadMatches();
      loadUnmatched();
    } catch (error) {
      showNotice(error.message, 'error');
      LF.setBusy(button, false);
    }
  }

  // ---------- Tabs ----------
  var SECTIONS = ['matched', 'unmatched', 'users'];
  var tabsRoot = document.getElementById('adminTabs');
  var tabs = tabsRoot
    ? LF.tabs(tabsRoot, function (name) {
        try { history.replaceState(null, '', '#' + name); } catch (e) { /* file:// */ }
      })
    : null;
  if (tabs) {
    var wanted = location.hash.slice(1);
    tabs.select(SECTIONS.indexOf(wanted) !== -1 ? wanted : 'matched');
  }

  function setCount(id, value, alert) {
    var node = document.getElementById(id);
    if (!node) return;
    node.hidden = value === null;
    node.textContent = value === null ? '' : String(value);
    node.classList.toggle('is-alert', !!alert);
  }

  // ---------- Dashboard: numbers, recent activity, chart ----------
  var statsBox = document.getElementById('adminStats');
  var stats = {};
  if (statsBox) {
    stats = {
      matched: { target: 'matched', card: LF.stat({ icon: 'link', tone: 'warn', label: 'Awaiting Approval', sub: 'Loading...', as: 'button' }) },
      verified: { target: 'matched', card: LF.stat({ icon: 'shield', tone: 'ok', label: 'Ready to Review', sub: 'Loading...', as: 'button' }) },
      unmatched: { target: 'unmatched', card: LF.stat({ icon: 'inbox', tone: 'lost', label: 'Unmatched Reports', sub: 'Loading...', as: 'button' }) },
      users: { target: 'users', card: LF.stat({ icon: 'users', label: 'Accounts', sub: 'Loading...', as: 'button' }) }
    };
    Object.keys(stats).forEach(function (key) {
      var entry = stats[key];
      entry.card.node.addEventListener('click', function () {
        if (!tabs) return;
        tabs.select(entry.target);
        tabsRoot.scrollIntoView({ behavior: LF.reduceMotion ? 'auto' : 'smooth', block: 'start' });
      });
      statsBox.appendChild(entry.card.node);
    });
  }

  // chart rows are created once; only their length changes (so the bars glide to the new value)
  var barsBox = document.getElementById('adminBars');
  var bars = [];
  if (barsBox) {
    [
      { key: 'matched', label: 'Awaiting Approval', tone: 'warn' },
      { key: 'verified', label: 'Ready to Review', tone: 'ok' },
      { key: 'lost', label: 'Lost, Unmatched', tone: 'lost' },
      { key: 'found', label: 'Found, Unmatched', tone: 'found' }
    ].forEach(function (entry) {
      var fill = LF.el('span', { class: 'bar-fill tone-' + entry.tone });
      var value = LF.el('span', { class: 'bar-value', text: '0' });
      barsBox.appendChild(LF.el('div', { class: 'bar-row' }, [
        LF.el('span', { class: 'bar-label', text: entry.label }),
        LF.el('span', { class: 'bar-track' }, [fill]),
        value
      ]));
      bars.push({ key: entry.key, fill: fill, value: value });
    });
  }

  var activityBox = document.getElementById('adminActivity');
  var activitySignature = '';

  function activityRow(entry) {
    var dot = LF.el('span', { class: 'activity-dot' + (entry.tone && entry.tone !== 'primary' ? ' tone-' + entry.tone : '') });
    dot.appendChild(LF.icon(entry.icon, 16));
    return LF.el('li', { class: 'activity-item' }, [
      dot,
      LF.el('div', { class: 'activity-text' }, [
        LF.el('strong', { text: entry.title }),
        document.createTextNode(entry.detail ? ' · ' + entry.detail : ''),
        LF.el('span', { class: 'activity-time', text: LF.timeAgo(entry.at) })
      ])
    ]);
  }

  function renderActivity() {
    if (!activityBox) return;
    var list = sessionLog.map(function (entry) {
      return { title: entry.text, detail: 'just now', tone: entry.tone, icon: entry.icon, at: entry.at };
    });

    (matchData || []).forEach(function (found) {
      var student = (found.matchedWith && found.matchedWith.user) || {};
      list.push({
        title: 'Match awaiting approval',
        detail: student.name || found.referenceId || '',
        tone: 'warn', icon: 'link', at: found.createdAt
      });
    });
    if (unmatchedData) {
      unmatchedData.lost.forEach(function (item) {
        list.push({ title: 'Lost report', detail: LF.stripLabel(item.itemName) || item.referenceId || '', tone: 'lost', icon: 'search', at: item.createdAt });
      });
      unmatchedData.found.forEach(function (item) {
        list.push({ title: 'Found report', detail: LF.categoryLabel(item.category), tone: 'found', icon: 'box', at: item.createdAt });
      });
    }
    users.filter(function (person) { return person.role !== 'admin'; }).forEach(function (person) {
      list.push({ title: 'New account', detail: person.name, tone: 'primary', icon: 'user', at: person.createdAt });
    });

    list.sort(function (a, b) { return new Date(b.at) - new Date(a.at); });
    list = list.slice(0, 5);

    var signature = JSON.stringify(list.map(function (entry) { return [entry.title, entry.detail, entry.at]; }));
    if (signature === activitySignature) return; // nothing new: don't replay the entrance
    activitySignature = signature;

    if (!list.length) {
      activityBox.replaceChildren(LF.el('li', { class: 'empty-note', text: matchData === null && !usersLoaded ? 'Loading...' : 'No activity yet.' }));
      return;
    }
    activityBox.replaceChildren.apply(activityBox, list.map(activityRow));
  }

  function renderDashboard() {
    var total = matchData ? matchData.length : null;
    var ready = matchData ? matchData.filter(function (m) { return canApprove(m.verification); }).length : null;
    var lostCount = unmatchedData ? unmatchedData.lost.length : null;
    var foundCount = unmatchedData ? unmatchedData.found.length : null;
    var unmatchedTotal = unmatchedData ? lostCount + foundCount : null;

    if (stats.matched && total !== null) {
      var waiting = total - ready;
      stats.matched.card.set(total, waiting ? waiting + ' waiting for the finder' : 'Nothing waiting on finders');
      stats.verified.card.set(ready, 'Verified or manual request');
    }
    if (stats.unmatched && unmatchedTotal !== null) {
      stats.unmatched.card.set(unmatchedTotal, lostCount + ' lost, ' + foundCount + ' found');
    }
    if (stats.users && usersLoaded) {
      var admins = users.filter(function (u) { return u.role === 'admin'; }).length;
      stats.users.card.set(users.length, (users.length - admins) + ' students and staff');
    }

    setCount('matchedCount', total, ready > 0);
    setCount('unmatchedCount', unmatchedTotal);
    setCount('usersCount', usersLoaded ? users.length : null);

    var values = { matched: total, verified: ready, lost: lostCount, found: foundCount };
    var max = Math.max(1, total || 0, lostCount || 0, foundCount || 0);
    bars.forEach(function (bar) {
      var number = values[bar.key];
      if (number === null || number === undefined) return;
      bar.value.textContent = String(number);
      bar.fill.style.setProperty('--v', String(number / max));
    });

    renderActivity();
  }

  // ---------- Overview can be collapsed ----------
  var overview = document.getElementById('overview');
  var overviewToggle = document.getElementById('overviewToggle');
  function setOverview(open) {
    if (!overview || !overviewToggle) return;
    overview.classList.toggle('is-collapsed', !open);
    overview.firstElementChild.inert = !open;
    overviewToggle.setAttribute('aria-expanded', String(open));
    overviewToggle.firstElementChild.textContent = open ? 'Hide' : 'Show';
  }
  if (overviewToggle) {
    overviewToggle.addEventListener('click', function () {
      setOverview(overview.classList.contains('is-collapsed'));
    });
    if (window.matchMedia && window.matchMedia('(max-width: 640px)').matches) setOverview(false);
  }


  loadMatches();
  loadUnmatched();
  loadUsers();
});
