// js/api.js  |  shared helpers: talking to the backend, login session, page guard
// Loaded first on every page that needs the backend.
(function () {
  'use strict';

  // ---------- Where is the backend? ----------
  // Opened through the backend itself (http://localhost:5000/...)  -> same address.
  // Opened with Live Server or from a file                          -> http://localhost:5000
  // To use a different address, set window.LF_API_ORIGIN before this file loads.
  var host = location.hostname;
  var isLocal = host === 'localhost' || host === '127.0.0.1' || location.protocol === 'file:';
  var API_ORIGIN =
    window.LF_API_ORIGIN ||
    (isLocal && location.port !== '5000' ? 'http://localhost:5000' : '');

  var TOKEN_KEY = 'lf_token';
  var USER_KEY = 'lf_user';

  // ---------- Login session (kept in the browser) ----------
  function getToken() {
    return localStorage.getItem(TOKEN_KEY);
  }

  function getUser() {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY));
    } catch (e) {
      return null;
    }
  }

  function saveSession(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  }

  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  // ---------- Motion helpers (animations only) ----------
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // A thin progress bar at the top of the screen while the server is working.
  // It only appears if a request takes longer than a blink (so quick requests never flash it).
  var progress = (function () {
    var bar = null;
    var active = 0;
    var showTimer = null;
    var hideTimer = null;

    function build() {
      if (bar) return bar;
      bar = document.createElement('div');
      bar.id = 'lf-progress';
      bar.setAttribute('aria-hidden', 'true');
      document.body.appendChild(bar);
      return bar;
    }

    function start() {
      active += 1;
      if (active > 1 || !document.body) return;
      clearTimeout(hideTimer);
      showTimer = setTimeout(function () {
        var node = build();
        node.classList.remove('is-done');
        void node.offsetWidth; // restart the animation
        node.classList.add('is-active');
      }, 140);
    }

    function done() {
      active = Math.max(0, active - 1);
      if (active > 0) return;
      clearTimeout(showTimer);
      if (!bar || !bar.classList.contains('is-active')) return;
      bar.classList.add('is-done');
      hideTimer = setTimeout(function () {
        bar.classList.remove('is-active', 'is-done');
      }, 450);
    }

    return { start: start, done: done };
  })();

  // ---------- Talking to the API ----------
  // request('/lost/my')                                  -> GET
  // request('/auth/login', { method: 'POST', body: {...} })   -> JSON
  // request('/lost', { method: 'POST', body: formData })      -> file upload
  async function request(path, options) {
    options = options || {};
    var headers = Object.assign({}, options.headers);
    var token = getToken();
    if (token) headers.Authorization = 'Bearer ' + token;

    var body = options.body;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }

    var response;
    progress.start();
    try {
      response = await fetch(API_ORIGIN + '/api' + path, {
        method: options.method || 'GET',
        headers: headers,
        body: body
      });
    } catch (e) {
      progress.done();
      throw new Error('Cannot reach the server. Please make sure the backend is running.');
    }
    progress.done();

    var data = null;
    try {
      data = await response.json();
    } catch (e) {
      /* the reply had no JSON */
    }

    // A saved login that the server no longer accepts -> back to the login page.
    if (response.status === 401 && token && !options.noRedirect) {
      clearSession();
      location.href = 'login.html';
      throw new Error((data && data.message) || 'Please log in again.');
    }

    if (!response.ok) {
      var failure = new Error((data && data.message) || 'Something went wrong. Please try again.');
      failure.status = response.status;
      failure.data = data; // e.g. attemptsLeft for a wrong verification answer
      throw failure;
    }
    return data;
  }

  // ---------- Small helpers ----------
  var CATEGORY_LABELS = {
    electronics: 'Electronics',
    books: 'Books & School Supplies',
    clothing: 'Clothing',
    accessories: 'Bags & Accessories',
    documents: 'ID & Documents',
    others: 'Others'
  };

  function categoryLabel(value) {
    return CATEGORY_LABELS[value] || value || '—';
  }

  function formatDate(value) {
    if (!value) return '—';
    var date = new Date(value);
    return isNaN(date.getTime()) ? '—' : date.toISOString().slice(0, 10);
  }

  // Builds an element safely (text is never treated as HTML).
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (key) {
      if (key === 'text') node.textContent = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  // A label that was pasted in front of the text ("Text: ESSENTIAL LIP BALM") is not shown.
  // Same rule as the server uses when a report is saved; this also cleans reports saved earlier.
  var LABEL = /^\s*(?:text|description|desc|details?)\s*[:\-\u2013\u2014]\s*/i;
  function stripLabel(value) {
    if (typeof value !== 'string') return '';
    return value
      .split(/\r?\n/)
      .map(function (line) { return line.replace(LABEL, ''); })
      .join('\n')
      .trim();
  }

  // Address of an uploaded photo (or null when there is none)
  function fileUrl(filename) {
    return filename ? API_ORIGIN + '/uploads/' + encodeURIComponent(filename) : null;
  }

  // "View" link for an uploaded photo, or a dash when there is none.
  function photoLink(filename) {
    if (!filename) return document.createTextNode('—');
    return el('a', {
      href: fileUrl(filename),
      target: '_blank',
      rel: 'noopener',
      text: 'View'
    });
  }

  // Message above the form's submit button (type: 'error' | 'success')
  function showMessage(form, text, type) {
    var box = form.querySelector('.form-message');
    if (!box) {
      box = el('p', { class: 'form-message', role: 'alert' });
      var submit = form.querySelector('[type="submit"]');
      form.insertBefore(box, submit);
    }
    clearTimeout(box._leaveTimer);
    box.classList.remove('is-leaving');

    // Clearing a visible message fades it out first instead of snapping away.
    if (!text && !box.hidden && !reduceMotion) {
      box.classList.add('is-leaving');
      box._leaveTimer = setTimeout(function () {
        box.hidden = true;
        box.classList.remove('is-leaving');
      }, 200);
      return;
    }

    box.className = 'form-message form-message-' + (type || 'error');
    box.textContent = text;
    box.hidden = !text;
  }

  function setBusy(button, busy, busyText) {
    if (!button) return;
    if (busy) {
      button.dataset.label = button.textContent;
      button.textContent = busyText || 'Please wait...';
    } else if (button.dataset.label) {
      button.textContent = button.dataset.label;
    }
    button.disabled = busy;
    if (busy) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
  }

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }


  // ---------- Icons (small inline SVGs, no image files) ----------
  var ICONS = {
    check: '<polyline points="20 6 9 17 4 12"/>',
    x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><polyline points="3.3 7 12 12 20.7 7"/><line x1="12" y1="22" x2="12" y2="12"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    chevron: '<polyline points="6 9 12 15 18 9"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'
  };

  // icon('check', 18) -> a small <svg> element (the strings above are fixed, never user text)
  function icon(name, size, extraClass) {
    var holder = document.createElement('span');
    holder.innerHTML =
      '<svg width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' +
      (extraClass ? ' class="' + extraClass + '"' : '') + '>' + (ICONS[name] || '') + '</svg>';
    return holder.firstChild;
  }

  // ---------- Toasts: short messages that slide in and fade away ----------
  function toast(text, type, options) {
    if (!text) return null;
    options = options || {};
    type = type || 'info';

    var stack = document.getElementById('lf-toasts');
    if (!stack) {
      stack = el('div', { id: 'lf-toasts', class: 'toast-stack', role: 'region', 'aria-label': 'Notifications' });
      document.body.appendChild(stack);
    }
    while (stack.children.length >= 4) stack.firstChild.remove(); // never a tall pile

    var close = el('button', { type: 'button', class: 'toast-close', 'aria-label': 'Dismiss' });
    close.appendChild(icon('x', 14));
    var node = el('div', { class: 'toast toast-' + type, role: type === 'error' ? 'alert' : 'status' }, [
      el('span', { class: 'toast-icon' }),
      el('div', { class: 'toast-text', text: text }),
      close
    ]);
    node.firstChild.appendChild(icon(type === 'success' ? 'check' : type === 'error' ? 'alert' : type === 'warn' ? 'alert' : 'info', 18));
    stack.appendChild(node);

    var timer = null;
    var leaving = false;
    function dismiss() {
      if (leaving) return;
      leaving = true;
      clearTimeout(timer);
      if (reduceMotion) return node.remove();
      node.classList.add('is-leaving');
      setTimeout(function () { node.remove(); }, 230);
    }
    function arm() {
      clearTimeout(timer);
      timer = setTimeout(dismiss, options.duration || (type === 'error' ? 7000 : 4500));
    }
    close.addEventListener('click', dismiss);
    node.addEventListener('mouseenter', function () { clearTimeout(timer); });
    node.addEventListener('mouseleave', arm);
    arm();
    return { dismiss: dismiss };
  }

  // ---------- Confirm dialog (replaces the browser's plain confirm box) ----------
  // LF.confirm({ title, message, confirmText, cancelText, tone: 'danger' | 'primary' | 'ok', icon, trigger })
  //   .then(function (yes) { ... })
  function confirmDialog(options) {
    options = options || {};
    return new Promise(function (resolve) {
      var settled = false;
      function settle(value) {
        if (settled) return;
        settled = true;
        resolve(value);
      }

      var tone = options.tone || 'primary';
      var cancel = el('button', { type: 'button', class: 'btn-cancel', text: options.cancelText || 'Cancel' });
      var yes = el('button', {
        type: 'button',
        class: tone === 'danger' ? 'btn-danger' : tone === 'ok' ? 'btn-approve' : 'btn-save',
        text: options.confirmText || 'Confirm'
      });

      var iconBox = el('div', { class: 'confirm-icon' + (tone === 'primary' ? '' : ' tone-' + tone) });
      iconBox.appendChild(icon(options.icon || (tone === 'danger' ? 'trash' : tone === 'ok' ? 'check' : 'info'), 24));

      var message = options.message || '';
      var box = el('div', { class: 'modal modal-confirm', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'confirmTitle', 'aria-describedby': 'confirmText' }, [
        el('div', { class: 'confirm-body' }, [
          iconBox,
          el('h3', { id: 'confirmTitle', class: 'confirm-title', text: options.title || 'Are you sure?' }),
          el('p', { id: 'confirmText', class: 'confirm-text' + (message.length < 90 && message.indexOf('\n') === -1 ? ' is-short' : ''), text: message })
        ]),
        el('div', { class: 'modal-actions' }, [cancel, yes])
      ]);

      openDialog(box, options.trigger, cancel, function () { settle(false); });
      yes.addEventListener('click', function () {
        settle(true);
        cancel.click(); // closes the box (with its closing animation)
      });
    });
  }

  // ---------- Animated number ----------
  function countUp(node, to, duration) {
    to = Number(to) || 0;
    if (!node) return;
    if (node._countFrame) cancelAnimationFrame(node._countFrame);
    var from = Number(node.textContent) || 0;
    if (reduceMotion || from === to) {
      node.textContent = String(to);
      return;
    }
    var length = duration || 700;
    var begin = performance.now();
    function frame(now) {
      var progress = Math.min(1, (now - begin) / length);
      var eased = 1 - Math.pow(1 - progress, 3);
      node.textContent = String(Math.round(from + (to - from) * eased));
      node._countFrame = progress < 1 ? requestAnimationFrame(frame) : 0;
    }
    node._countFrame = requestAnimationFrame(frame);
  }

  // ---------- Stat card ----------
  // var card = LF.stat({ icon: 'box', tone: 'ok', label: 'Returned', sub: 'Items back with owners', as: 'button' });
  // card.set(12, 'optional new sub text')  ->  the number counts up
  function stat(options) {
    var tag = options.as || (options.href ? 'a' : 'div');
    var attrs = { class: 'stat-card is-loading' };
    if (tag === 'button') attrs.type = 'button';
    if (options.href) attrs.href = options.href;

    var iconBox = el('span', { class: 'stat-icon' + (options.tone ? ' tone-' + options.tone : '') });
    iconBox.appendChild(icon(options.icon || 'info', 20));
    var value = el('span', { class: 'stat-value', text: '0' });
    var sub = el('span', { class: 'stat-sub', text: options.sub || '' });
    var node = el(tag, attrs, [iconBox, value, el('span', { class: 'stat-label', text: options.label }), sub]);

    return {
      node: node,
      set: function (number, subText) {
        node.classList.remove('is-loading');
        countUp(value, number);
        if (subText !== undefined) sub.textContent = subText;
      }
    };
  }

  // ---------- Tabs (segmented control) ----------
  // <div class="tabs"><span class="tab-indicator"></span><button class="tab" data-tab="a" aria-controls="panelA">..</button>...</div>
  function tabs(root, onChange) {
    var buttons = Array.prototype.slice.call(root.querySelectorAll('.tab'));
    var current = null;
    root.style.setProperty('--n', String(buttons.length));
    if (!root.querySelector('.tab-indicator')) root.insertBefore(el('span', { class: 'tab-indicator', 'aria-hidden': 'true' }), root.firstChild);

    function select(name, focus) {
      if (!buttons.some(function (b) { return b.dataset.tab === name; })) name = buttons[0].dataset.tab;
      buttons.forEach(function (button, i) {
        var on = button.dataset.tab === name;
        button.setAttribute('aria-selected', String(on));
        button.tabIndex = on ? 0 : -1;
        var panel = document.getElementById(button.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
        if (on) {
          root.style.setProperty('--i', String(i));
          if (focus) button.focus();
        }
      });
      if (name !== current) {
        current = name;
        if (onChange) onChange(name);
      }
    }

    buttons.forEach(function (button, i) {
      button.setAttribute('role', 'tab');
      button.addEventListener('click', function () { select(button.dataset.tab); });
      button.addEventListener('keydown', function (event) {
        var step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        select(buttons[(i + step + buttons.length) % buttons.length].dataset.tab, true);
      });
    });
    root.setAttribute('role', 'tablist');

    return { select: select, current: function () { return current; } };
  }

  // "3 days ago"
  function timeAgo(value) {
    var time = new Date(value).getTime();
    if (!value || isNaN(time)) return '';
    var seconds = Math.max(0, (Date.now() - time) / 1000);
    if (seconds < 60) return 'just now';
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + ' min ago';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    var days = Math.floor(hours / 24);
    if (days < 30) return days + (days === 1 ? ' day ago' : ' days ago');
    return formatDate(value);
  }

  // Shows (or clears) a message under one form field.
  function fieldError(input, message) {
    var group = input.closest('.form-group') || input.parentNode;
    var note = group.querySelector('.field-error');
    if (!note) {
      note = el('p', { class: 'field-error', id: (input.id || input.name || 'f') + 'Error' });
      group.appendChild(note);
    }
    if (message) {
      note.textContent = message;
      note.classList.add('is-shown');
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', note.id);
    } else {
      note.textContent = '';
      note.classList.remove('is-shown');
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }

  // A smaller copy of a big photo before it is uploaded (phone photos are often 4-8 MB).
  // Falls back to the original file if anything goes wrong.
  async function shrinkImage(file, maxSide, quality) {
    maxSide = maxSide || 1600;
    quality = quality || 0.82;
    try {
      if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
      if (typeof createImageBitmap !== 'function') return file;
      var bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      var scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      if (scale === 1 && file.size < 900 * 1024) {
        bitmap.close();
        return file;
      }
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      var context = canvas.getContext('2d');
      context.fillStyle = '#ffffff'; // transparent PNGs become white, not black
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', quality); });
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: Date.now() });
    } catch (e) {
      return file;
    }
  }

  // A photo that loads only when it is near the screen, and fades in when ready.
  function lazyImage(src, alt, className) {
    var image = el('img', { src: src, alt: alt || '', loading: 'lazy', decoding: 'async' });
    if (className) image.className = className;
    image.addEventListener('load', function () { image.classList.add('is-loaded'); });
    return image;
  }

  // ---------- Page guard + navbar ----------
  var PROTECTED = ['main-page', 'report-page', 'history-page', 'admin-page'];


  // Links in the top bar (tablet / desktop) and a bar at the bottom (phones). Not used on the admin page.
  var NAV = [
    { href: 'main.html', label: 'Home', icon: 'home' },
    { href: 'report-lost.html', label: 'Report Lost', icon: 'search' },
    { href: 'report-found.html', label: 'Report Found', icon: 'box' },
    { href: 'reports.html', label: 'My Reports', icon: 'file' }
  ];

  function addNavigation(classes) {
    if (classes.contains('admin-page') || document.querySelector('.nav-links')) return;
    var bar = document.querySelector('.navbar');
    var brand = bar && bar.querySelector('.navbar-brand');
    if (!bar || !brand) return;

    var here = location.pathname.split('/').pop();
    var top = el('nav', { class: 'nav-links', 'aria-label': 'Main' });
    var bottom = el('nav', { class: 'bottom-nav', 'aria-label': 'Main' });

    NAV.forEach(function (item) {
      var current = item.href === here;
      var a = el('a', { href: item.href, class: 'nav-link' + (current ? ' is-current' : '') }, [el('span', { text: item.label })]);
      a.insertBefore(icon(item.icon, 18), a.firstChild);
      if (current) a.setAttribute('aria-current', 'page');
      top.appendChild(a);

      var b = el('a', { href: item.href, class: 'bottom-link' + (current ? ' is-current' : '') }, [el('span', { text: item.label })]);
      b.insertBefore(icon(item.icon, 22), b.firstChild);
      if (current) b.setAttribute('aria-current', 'page');
      bottom.appendChild(b);
    });

    brand.after(top);
    document.body.appendChild(bottom);
    document.body.classList.add('has-bottom-nav');
  }

  function guardPage() {
    var classes = document.body.classList;
    var needsLogin = PROTECTED.some(function (name) {
      return classes.contains(name);
    });
    if (!needsLogin) return;

    var user = getUser();
    if (!getToken() || !user) {
      location.replace('login.html');
      return;
    }
    if (classes.contains('admin-page') && user.role !== 'admin') {
      location.replace('main.html');
      return;
    }

    addNavigation(classes);

    // Name + first letter in the top bar
    var name = user.name || 'User';
    document.querySelectorAll('.user-name').forEach(function (node) {
      node.textContent = name;
    });
    document.querySelectorAll('.user-avatar').forEach(function (node) {
      node.textContent = name.charAt(0);
    });
  }

  ready(function () {
    guardPage();
    document.querySelectorAll('.btn-logout').forEach(function (link) {
      link.setAttribute('aria-label', 'Logout');
      link.addEventListener('click', clearSession); // then the link goes to login.html
    });
  });

  // Copies the column names from the table header onto each cell of the given rows (data-label)
  function labelRow(table, ...rowList) {
    if (!table) return;
    var heads = Array.prototype.map.call(table.querySelectorAll('thead th'), function (th) {
      return th.textContent.trim();
    });
    rowList.forEach(function (row) {
      if (!row || row.classList.contains('table-empty')) return;
      Array.prototype.forEach.call(row.children, function (cell, i) {
        if (heads[i]) cell.setAttribute('data-label', heads[i]);
      });
    });
  }

  // ---------- Empty + loading states ----------
  // emptyState('No items yet.')  or  emptyState({ icon: 'box', tone: 'gray', title: '...', text: '...', action: { label: '...', href: '...' } })
  function emptyState(options) {
    if (typeof options === 'string') options = { title: options };
    options = options || {};
    var parts = [
      el('span', { class: 'empty-icon' + (options.tone ? ' tone-' + options.tone : ''), 'aria-hidden': 'true' }, [icon(options.icon || 'inbox', 30)]),
      el('p', { class: 'empty-title', text: options.title || 'Nothing to show' })
    ];
    if (options.text) parts.push(el('p', { class: 'empty-text', text: options.text }));
    if (options.action) parts.push(el('a', { href: options.action.href, class: 'btn btn-save empty-action', text: options.action.label }));
    return el('div', { class: 'empty-state' }, parts);
  }

  // what a list shows when it could not be loaded
  function loadError(error) {
    return { icon: 'alert', tone: 'danger', title: 'Could not load this list', text: (error && error.message) || 'Please try again.' };
  }

  // grey placeholder rows (thumbnail, two lines, a pill) that pulse while data loads
  function skeletonList(count) {
    var items = [];
    for (var i = 0; i < count; i++) {
      items.push(el('div', { class: 'skeleton-item' }, [
        el('span', { class: 'skeleton skeleton-thumb' }),
        el('span', { class: 'skeleton-lines' }, [
          el('span', { class: 'skeleton', style: 'width:' + (58 + ((i * 17) % 28)) + '%' }),
          el('span', { class: 'skeleton', style: 'width:' + (30 + ((i * 11) % 14)) + '%' })
        ]),
        el('span', { class: 'skeleton skeleton-pill' })
      ]));
    }
    return el('div', { class: 'skeleton-list', 'aria-hidden': 'true' }, items);
  }

  // ---------- Paging: a few rows at a time, with Previous / Next Page buttons ----------
  // var pager = LF.pager(tbodyElement, { columns: 5, pageSize: 5 });
  // pager.show(arrayOfRows, 'text when empty', true);   // keeps the current page unless the 3rd value is true
  // pager.message('Loading...');
  function createPager(body, options) {
    options = options || {};
    var pageSize = options.pageSize || 5;
    var columns = options.columns || 1;
    var wrap = body.closest('.table-wrap') || body.closest('table');

    var prev = el('button', { type: 'button', class: 'pager-btn', text: '\u2039 Previous' });
    var info = el('span', { class: 'pager-info' });
    var next = el('button', { type: 'button', class: 'pager-btn', text: 'Next Page \u203a' });
    var nav = el('nav', { class: 'pager', 'aria-label': 'Pages' }, [prev, info, next]);
    nav.hidden = true;
    wrap.after(nav);

    var rows = [];
    var page = 1;
    var table = body.closest('table');

    // On phones the table turns into cards, and each cell shows its column name (CSS reads data-label).
    function labelCells(list) {
      labelRow.apply(null, [table].concat(list));
    }

    function pageCount() {
      return Math.max(1, Math.ceil(rows.length / pageSize));
    }

    function draw() {
      page = Math.min(Math.max(page, 1), pageCount());
      var start = (page - 1) * pageSize;
      var visible = rows.slice(start, start + pageSize);
      labelCells(visible);
      body.replaceChildren.apply(body, visible);

      nav.hidden = rows.length <= pageSize;
      info.textContent = 'Page ' + page + ' of ' + pageCount() + ' \u00b7 ' + rows.length + ' total';
      prev.disabled = page <= 1;
      next.disabled = page >= pageCount();
    }

    function go(step) {
      page += step;
      draw();
      wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    prev.addEventListener('click', function () { go(-1); });
    next.addEventListener('click', function () { go(1); });

    // message('Loading...') shows grey placeholder rows; anything else is an empty state:
    // a plain sentence, or { icon, tone, title, text, action: { label, href } }
    function message(text) {
      rows = [];
      page = 1;
      nav.hidden = true;
      var loading = text === 'Loading...';
      var cell = el('td', { colspan: String(columns) });
      if (loading) {
        cell.appendChild(skeletonList(3));
        cell.appendChild(el('span', { class: 'sr-only', role: 'status', text: 'Loading...' }));
      } else {
        cell.appendChild(emptyState(text));
      }
      body.replaceChildren(el('tr', { class: 'table-empty' + (loading ? ' is-loading' : ''), 'aria-busy': loading ? 'true' : 'false' }, [cell]));
    }

    // firstPage = true goes back to page 1 (used when a search changes the list)
    function show(newRows, emptyText, firstPage) {
      if (!newRows.length) return message(emptyText || 'Nothing to show.');
      rows = newRows;
      if (firstPage) page = 1;
      draw();
    }

    return { show: show, message: message };
  }

  // ---------- Report details pop-up (used by My Reports and by the Admin Panel) ----------

  // "View Image" button for one report. Nothing is loaded until it is pressed.
  function photoViewer(item, isLost) {
    var photoUrl = fileUrl(item.image);
    var photoBox = el('div', { class: 'details-photo' });
    var imageButton = el('button', { type: 'button', class: 'btn-view', text: 'View Image' });
    photoBox.appendChild(imageButton);

    if (!photoUrl) {
      imageButton.disabled = true;
      photoBox.appendChild(el('span', { class: 'details-note', text: 'No photo was uploaded.' }));
      return photoBox;
    }

    var shown = null;
    imageButton.addEventListener('click', function () {
      if (shown) {
        var leaving = shown;
        shown = null;
        imageButton.textContent = 'View Image';
        if (reduceMotion) {
          leaving.remove();
        } else {
          leaving.classList.add('is-leaving');
          setTimeout(function () { leaving.remove(); }, 200);
        }
        return;
      }
      var picture = el('img', { src: photoUrl, alt: 'Uploaded photo of the ' + (isLost ? 'lost' : 'found') + ' item', loading: 'lazy', decoding: 'async' });
      var holder = el('div', { class: 'details-picture' }, [
        picture,
        el('a', { href: photoUrl, target: '_blank', rel: 'noopener', class: 'details-open', text: 'Open full size' })
      ]);
      picture.addEventListener('error', function () {
        holder.replaceChildren(el('p', { class: 'details-note', text: 'The photo could not be loaded.' }));
      });
      photoBox.appendChild(holder);
      shown = holder;
      imageButton.textContent = 'Hide Image';
    });

    return photoBox;
  }

  // The details of ONE report, as small cards, plus the "View Image" button.
  // options.ownView = true adds the Status and "Submitted" cards (used on My Reports).
  function itemDetails(item, isLost, options) {
    options = options || {};
    var person = item.user; // only the admin screens have this

    function field(label, content, wide) {
      var value = typeof content === 'string' ? document.createTextNode(content) : content;
      return el('div', { class: 'detail' + (wide ? ' detail-wide' : '') }, [
        el('dt', { text: label }),
        el('dd', {}, [value])
      ]);
    }

    var keywords = item.keywords || [];
    var keywordNode = keywords.length
      ? el('span', {}, keywords.map(function (word) { return el('span', { class: 'chip', text: word }); }))
      : 'None';

    var fields = [field('Reference ID', el('span', { class: 'ref-id', text: item.referenceId || '\u2014' }), true)];
    if (isLost) fields.push(field('Item name', stripLabel(item.itemName) || '\u2014', true));
    fields.push(
      field('Category', categoryLabel(item.category)),
      field(isLost ? 'Date lost' : 'Date found', formatDate(isLost ? item.dateLost : item.dateFound)),
      field(isLost ? 'Where it was lost' : 'Where it was found', item.location || '\u2014', true),
      field('Description', stripLabel(item.description) || 'No description given', true),
      field('Keywords', keywordNode, true)
    );
    // Claim Verification Question (lost reports). The question may be shown; the answer is never available.
    if (isLost && item.verificationQuestion) {
      fields.push(field('Verification question', item.verificationQuestion, true));
      if (options.ownView) {
        fields.push(field('Your answer', 'Saved privately. Nobody can see it, not even the admin.', true));
      }
    }
    if (options.ownView) {
      var status = item.status || 'pending';
      fields.push(
        field('Status', el('span', { class: 'status-badge status-' + status, text: status })),
        field('Submitted', formatDate(item.createdAt))
      );
    }
    if (person) {
      fields.push(
        field('Reported by', (person.name || '\u2014') + (person.email ? ' (' + person.email + ')' : ''), true)
      );
    }

    return el('div', { class: 'details-block' }, [
      el('dl', { class: 'details-list' }, fields),
      photoViewer(item, isLost)
    ]);
  }

  // Shows a box in the middle of the screen. Esc, the Close button or a click outside closes it.
  function openDialog(box, trigger, closeButton, onClose) {
    var backdrop = el('div', { class: 'modal-backdrop' }, [box]);
    document.body.appendChild(backdrop);
    document.body.classList.add('modal-open');
    closeButton.focus();

    var closing = false;

    function closeDialog() {
      if (closing) return;
      closing = true;
      if (onClose) onClose();
      document.removeEventListener('keydown', onKey);
      if (trigger && trigger.isConnected) trigger.focus();

      function finish() {
        backdrop.remove();
        document.body.classList.remove('modal-open');
      }

      // Fade and shrink out first, then remove (no animation when reduced motion is on).
      if (reduceMotion) return finish();
      backdrop.classList.add('is-closing');
      setTimeout(finish, 220);
    }

    // Tab stays inside the pop-up
    function onKey(event) {
      if (event.key === 'Escape') return closeDialog();
      if (event.key !== 'Tab') return;
      var items = box.querySelectorAll('button:not([disabled]), a[href]');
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

    closeButton.addEventListener('click', closeDialog);
    backdrop.addEventListener('mousedown', function (event) {
      if (event.target === backdrop) closeDialog();
    });
  }

  window.LF = {
    request: request,
    getUser: getUser,
    getToken: getToken,
    saveSession: saveSession,
    clearSession: clearSession,
    categoryLabel: categoryLabel,
    formatDate: formatDate,
    el: el,
    photoLink: photoLink,
    fileUrl: fileUrl,
    stripLabel: stripLabel,
    itemDetails: itemDetails,
    photoViewer: photoViewer,
    openDialog: openDialog,
    showMessage: showMessage,
    setBusy: setBusy,
    pager: createPager,
    labelRow: labelRow,
    ready: ready,
    reduceMotion: reduceMotion,
    icon: icon,
    toast: toast,
    confirm: confirmDialog,
    countUp: countUp,
    stat: stat,
    tabs: tabs,
    timeAgo: timeAgo,
    emptyState: emptyState,
    loadError: loadError,
    skeletonList: skeletonList,
    fieldError: fieldError,
    shrinkImage: shrinkImage,
    lazyImage: lazyImage
  };
})();
