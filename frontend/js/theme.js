// js/theme.js  |  Dark mode: applies the saved theme and adds the light/dark switch to the page.
//
// Load it in the <head> of every page, WITHOUT "defer", so the right colours are set
// before anything is drawn (no flash of white).
(function () {
  'use strict';

  var KEY = 'lf_theme'; // saved in this browser: "dark" or "light"
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function saved() {
    try {
      var value = localStorage.getItem(KEY);
      return value === 'dark' || value === 'light' ? value : null;
    } catch (e) {
      return null;
    }
  }

  var chosen = saved(); // what you picked (stays correct even if the browser can't store it)

  // Nothing picked yet: follow the computer's own setting.
  function current() {
    return chosen || (media && media.matches ? 'dark' : 'light');
  }

  var switches = [];

  function paintSwitches(theme) {
    var dark = theme === 'dark';
    switches.forEach(function (button) {
      button.setAttribute('aria-checked', String(dark));
      button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    });
  }

  function apply(theme, animate) {
    if (animate && !reduceMotion) {
      root.classList.add('theme-fade'); // a short, smooth colour change
      setTimeout(function () { root.classList.remove('theme-fade'); }, 400);
    }
    root.setAttribute('data-theme', theme);
    paintSwitches(theme);
  }

  apply(current(), false); // right now, before the page is drawn

  // ---------- the switch ----------
  var SUN =
    '<svg class="ts-icon ts-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON =
    '<svg class="ts-icon ts-moon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function buildSwitch() {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme-switch';
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-label', 'Dark mode');
    button.innerHTML = SUN + MOON + '<span class="ts-knob"></span>';

    button.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      chosen = next;
      try { localStorage.setItem(KEY, next); } catch (e) { /* private mode: still works for this visit */ }
      apply(next, true);
    });

    switches.push(button);
    return button;
  }

  function addSwitch() {
    var button = buildSwitch();
    var user = document.querySelector('.navbar-user');
    var bar = document.querySelector('.navbar');

    if (user) {
      user.insertBefore(button, user.firstChild);      // app pages: next to the name and Logout
    } else if (bar) {
      button.classList.add('theme-switch-bar');        // home page: at the right end of the blue bar
      bar.appendChild(button);
    } else {
      button.classList.add('theme-switch-floating');   // login / register: top right corner
      document.body.appendChild(button);
    }
    paintSwitches(current());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addSwitch);
  else addSwitch();

  // ---------- smooth page transitions (animation only) ----------
  // The page fades out a moment before a link opens the next page; the next page fades in (CSS).
  // window.lfNavigate(url) does the same for redirects made by the scripts.
  var LEAVE_MS = 170;

  function leaveTo(url) {
    if (reduceMotion) {
      location.href = url;
      return;
    }
    root.classList.add('page-leaving');
    setTimeout(function () { location.href = url; }, LEAVE_MS);
  }
  window.lfNavigate = leaveTo;

  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    var link = event.target.closest ? event.target.closest('a[href]') : null;
    if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;

    var url;
    try { url = new URL(link.href, location.href); } catch (e) { return; }
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.search === location.search) return; // same page or "#"
    if (!/\.html$/.test(url.pathname) && !/\/$/.test(url.pathname)) return;

    event.preventDefault();
    leaveTo(link.href);
  });

  // Coming back with the browser's Back button: show the page again, not a faded one.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) root.classList.remove('page-leaving');
  });

  // The computer's setting changed, and you never chose: follow it.
  if (media && media.addEventListener) {
    media.addEventListener('change', function () {
      if (!chosen) apply(current(), true);
    });
  }

  // You switched in another tab: follow along.
  window.addEventListener('storage', function (event) {
    if (event.key === KEY) {
      chosen = saved();
      apply(current(), false);
    }
  });
})();
