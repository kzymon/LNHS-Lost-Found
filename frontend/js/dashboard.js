// js/dashboard.js  |  Home page (main.html): your numbers, recent activity and a status chart.
// Uses the same two requests as My Reports (/lost/my and /found/my). Nothing is stored or changed.
LF.ready(function () {
  var statsBox = document.getElementById('userStats');
  var activityBox = document.getElementById('activityList');
  var barsBox = document.getElementById('statusBars');
  if (!statsBox) return;

  var user = LF.getUser();
  var firstName = user && user.name ? user.name.trim().split(/\s+/)[0] : '';
  var title = document.getElementById('mainTitle');
  var today = document.getElementById('today');
  var hour = new Date().getHours();
  var part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  if (title) title.textContent = firstName ? part + ', ' + firstName : part;
  if (today) {
    try {
      today.textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    } catch (e) { today.hidden = true; }
  }

  // ----- stat cards (they count up when the numbers arrive) -----
  var cards = {
    lost: LF.stat({ icon: 'search', tone: 'lost', label: 'Lost Reports', sub: 'Loading...', href: 'reports.html' }),
    found: LF.stat({ icon: 'box', tone: 'found', label: 'Found Reports', sub: 'Loading...', href: 'reports.html#found' }),
    matched: LF.stat({ icon: 'link', tone: 'warn', label: 'Possible Matches', sub: 'Loading...', href: 'reports.html' }),
    returned: LF.stat({ icon: 'check', tone: 'ok', label: 'Returned', sub: 'Loading...', href: 'reports.html' })
  };
  Object.keys(cards).forEach(function (key) { statsBox.appendChild(cards[key].node); });

  function countBy(list, status) {
    return list.filter(function (item) { return (item.status || 'pending') === status; }).length;
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  function activityItem(tone, iconName, title, detail, when) {
    var dot = LF.el('span', { class: 'activity-dot tone-' + tone });
    dot.appendChild(LF.icon(iconName, 16));
    return LF.el('li', { class: 'activity-item' }, [
      dot,
      LF.el('div', { class: 'activity-text' }, [
        LF.el('strong', { text: title }),
        document.createTextNode(detail ? ' · ' + detail : ''),
        LF.el('span', { class: 'activity-time', text: when })
      ])
    ]);
  }

  function renderActivity(lost, found, needClaim) {
    if (!activityBox) return;
    var rows = [];

    if (needClaim) {
      rows.push(activityItem(
        'warn', 'shield',
        'Action needed',
        plural(needClaim, 'found item needs', 'found items need') + ' your answer to the owner’s question',
        'Open My Reports › Found and press Claim'
      ));
    }

    lost.map(function (item) { return { isLost: true, item: item }; })
      .concat(found.map(function (item) { return { isLost: false, item: item }; }))
      .sort(function (a, b) { return new Date(b.item.createdAt) - new Date(a.item.createdAt); })
      .slice(0, 5)
      .forEach(function (entry) {
        var item = entry.item;
        var status = item.status || 'pending';
        var name = entry.isLost ? LF.stripLabel(item.itemName) || 'item' : LF.categoryLabel(item.category);
        rows.push(activityItem(
          entry.isLost ? 'lost' : 'found',
          entry.isLost ? 'search' : 'box',
          (entry.isLost ? 'Lost: ' : 'Found: ') + name,
          status,
          [item.referenceId, LF.timeAgo(item.createdAt)].filter(Boolean).join(' · ')
        ));
      });

    if (!rows.length) {
      activityBox.replaceChildren(
        LF.el('li', { class: 'empty-note', text: 'Nothing here yet. Report a lost or found item to get started.' })
      );
      return;
    }
    activityBox.replaceChildren.apply(activityBox, rows);
  }

  function renderBars(lost, found) {
    if (!barsBox) return;
    var all = lost.concat(found);
    var data = [
      { label: 'Waiting for a Match', value: countBy(all, 'pending'), tone: 'warn' },
      { label: 'Possible Match', value: countBy(all, 'matched'), tone: '' },
      { label: 'Returned', value: countBy(all, 'returned'), tone: 'ok' }
    ];
    if (!all.length) {
      barsBox.replaceChildren(LF.el('p', { class: 'empty-note', text: 'Your reports will be counted here.' }));
      return;
    }
    var total = all.length;
    var fills = [];
    barsBox.replaceChildren.apply(barsBox, data.map(function (entry) {
      var fill = LF.el('span', { class: 'bar-fill' + (entry.tone ? ' tone-' + entry.tone : '') });
      fills.push({ node: fill, value: entry.value / total });
      return LF.el('div', { class: 'bar-row' }, [
        LF.el('span', { class: 'bar-label', text: entry.label }),
        LF.el('span', { class: 'bar-track' }, [fill]),
        LF.el('span', { class: 'bar-value', text: String(entry.value) })
      ]);
    }));
    // grow the bars on the next frame (a transform animation, so it stays smooth)
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        fills.forEach(function (fill) { fill.node.style.setProperty('--v', String(fill.value)); });
      });
    });
  }

  function failed(error) {
    Object.keys(cards).forEach(function (key) { cards[key].set(0, 'Could not load'); });
    if (activityBox) activityBox.replaceChildren(LF.el('li', { class: 'empty-note', text: error.message }));
    if (barsBox) barsBox.replaceChildren(LF.el('p', { class: 'empty-note', text: error.message }));
    LF.toast(error.message, 'error');
  }

  Promise.all([LF.request('/lost/my'), LF.request('/found/my')])
    .then(function (lists) {
      var lost = lists[0];
      var found = lists[1];
      var needClaim = found.filter(function (item) {
        return item.status === 'matched' && item.claimRequired && !item.claimVerified && !item.manualRequested;
      }).length;

      cards.lost.set(lost.length, countBy(lost, 'pending') + ' waiting for a match');
      cards.found.set(found.length, countBy(found, 'pending') + ' waiting for a match');
      cards.matched.set(
        countBy(lost, 'matched') + countBy(found, 'matched'),
        needClaim ? plural(needClaim, 'needs', 'need') + ' your answer' : 'Pending administrator review'
      );
      cards.returned.set(countBy(lost, 'returned') + countBy(found, 'returned'), 'Back with their owners');

      renderActivity(lost, found, needClaim);
      renderBars(lost, found);
    })
    .catch(failed);
});
