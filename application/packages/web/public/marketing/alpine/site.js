// PrivacyNotes site behavior. Every page renders complete without this file;
// it only adds the live demos, filters and copy buttons.
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  var $ = function (s, el) { return (el || doc).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || doc).querySelectorAll(s)); };

  // ---- medication doses ------------------------------------------------------
  $$('[data-doses]').forEach(function (box) {
    var out = $('[data-taken]', box);
    $$('.dose button', box).forEach(function (btn) {
      btn.disabled = false;
      btn.addEventListener('click', function () {
        var row = btn.closest('.dose');
        var on = !row.classList.contains('taken');
        row.classList.toggle('taken', on);
        btn.setAttribute('aria-pressed', String(on));
        btn.textContent = on ? box.dataset.takenLabel : box.dataset.takeLabel;
        out.textContent = String($$('.dose.taken', box).length);
      });
    });
  });

  // ---- color mode -------------------------------------------------------------
  var modeBtns = $$('button[data-mode]');
  var appearance = $('[data-appearance]');
  var system = window.matchMedia('(prefers-color-scheme: dark)');
  function updateAppearance() {
    var mode = root.getAttribute('data-theme');
    var dark = mode ? mode === 'dark' : system.matches;
    appearance.setAttribute('aria-pressed', String(dark));
    appearance.title = dark ? appearance.dataset.light : appearance.dataset.dark;
  }
  appearance.hidden = false;
  appearance.addEventListener('click', function () {
    setMode(appearance.getAttribute('aria-pressed') === 'true' ? 'light' : 'dark');
  });
  system.addEventListener('change', updateAppearance);
  updateAppearance();
  function setMode(m) {
    if (m === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', m);
    updateAppearance();
    try {
      if (m === 'auto') localStorage.removeItem('privacynotes.theme');
      else localStorage.setItem('privacynotes.theme', m);
    } catch {}
    modeBtns.forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === m)); });
  }
  var stored = root.getAttribute('data-theme') || 'auto';
  modeBtns.forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === stored));
    b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
  });

  // ---- the menu closes on Escape and on a click outside -----------------------
  $$('[data-menu]').forEach(function (d) {
    doc.addEventListener('click', function (e) { if (d.open && (!d.contains(e.target) || e.target.closest('a'))) d.open = false; });
    doc.addEventListener('focusin', function (e) { if (d.open && !d.contains(e.target)) d.open = false; });
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && d.open) { d.open = false; d.querySelector('summary').focus(); } });
  });
})();
