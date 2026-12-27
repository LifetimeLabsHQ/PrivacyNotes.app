// Pre-CSS theme bootstrap for index.html (GitHub #893).
//
// Runs synchronously from <head> before index.css paints, so reloads (such as
// the app lock reload in src/lockReload.ts) never flash the :root light default
// (#F1F6FE) while the deferred module entry graph is still loading.
//
// CSP allows script-src 'self' with no 'unsafe-inline', so this lives in
// public/ like theme-toggle.js. Mirrors src/theme.ts.
(function () {
  // A first website visit can leave before the app paints. Any stored state
  // or unfamiliar URL needs the app's session, language and deep-link routing.
  if (document.currentScript?.hasAttribute('data-website') &&
      !window.__TAURI_INTERNALS__ && !window.__TAURI__ &&
      location.pathname === '/' && !location.search &&
      /^(privacynotes\.app|beta\.privacynotes\.app|localhost|127\.0\.0\.1)$/.test(location.hostname) &&
      /^(?:#(?:security|under-the-hood|pricing|imports|features))?$/.test(location.hash) &&
      /^en(?:-|$)/i.test(navigator.language)) {
    try {
      if (!localStorage.length && !sessionStorage.length) {
        location.replace('/en' + location.hash);
        return;
      }
    } catch (e) { /* Storage blocked. Let the app decide. */ }
  }

  var root = document.documentElement;
  var read = function (key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  };

  var rawSpace = read('privacynotes.theme.space');
  var space = /^(personal|work|s[1-4])$/.test(rawSpace || '') ? rawSpace : null;
  var spaceMode = space ? read('privacynotes.theme.' + space) : null;
  var mode =
    spaceMode === 'light' || spaceMode === 'dark' || spaceMode === 'auto'
      ? spaceMode
      : read('privacynotes.theme');
  var theme =
    mode === 'light' || mode === 'dark'
      ? mode
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  if (theme === 'dark') root.classList.add('dark');

  var DEFAULT_BG = { light: '#F1F6FE', dark: '#171514' };
  var head = document.head;
  if (head) {
    var mediaMetas = head.querySelectorAll('meta[name="theme-color"][media]');
    for (var i = 0; i < mediaMetas.length; i++) mediaMetas[i].remove();
    var meta = head.querySelector('meta[name="theme-color"]:not([media])');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      head.appendChild(meta);
    }
    meta.content = DEFAULT_BG[theme];
  }

  var BUILTIN = {
    light: { 'warm-cream': '#E1D8C4', slate: '#DDE1E8', sage: '#E1E7DE' },
    dark: { 'soft-dark': '#1C1F26', 'navy-depths': '#0D1321', oled: '#000000' },
  };
  var TOKENS = [
    'surface-0', 'surface-1', 'surface-2', 'track', 'divider',
    'text', 'text-soft', 'text-muted',
    'accent', 'accent-hover', 'accent-fill', 'accent-fill-hover',
    'danger', 'warning', 'success',
  ];
  var HEX = /^#[0-9A-F]{6}$/;
  var ID = /^[a-z0-9]{12}$/;
  var channels = function (hex) {
    return parseInt(hex.slice(1, 3), 16) + ' ' + parseInt(hex.slice(3, 5), 16) + ' ' + parseInt(hex.slice(5, 7), 16);
  };

  var readSnap = function (keySuffix) {
    try {
      var modeName = keySuffix.slice(keySuffix.lastIndexOf('.') + 1);
      var r = JSON.parse(read('privacynotes.customTheme.' + keySuffix) || 'null');
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !ID.test(r.id)) return null;
      if (typeof r.code !== 'string' || r.code.length > 512 || r.mode !== modeName) return null;
      var c = r.colors;
      if (!c || typeof c !== 'object') return null;
      for (var k = 0; k < TOKENS.length; k++) {
        if (typeof c[TOKENS[k]] !== 'string' || !HEX.test(c[TOKENS[k]])) return null;
      }
      if (c.label !== undefined && (typeof c.label !== 'string' || !HEX.test(c.label))) return null;
      if (c.paper !== undefined && (typeof c.paper !== 'string' || !HEX.test(c.paper))) return null;
      if (r.logo !== undefined && r.logo !== 'original') return null;
      return r;
    } catch (e) {
      return null;
    }
  };

  var legacy = read('privacynotes.colorTheme');
  if (legacy === 'cool-white') legacy = 'slate';
  var rules = [];
  var bg = DEFAULT_BG[theme];

  var paintSlot = function (slot, stored, snapSuffix) {
    if (stored && stored.indexOf('custom:') === 0) {
      var snap = readSnap(snapSuffix);
      if (snap && stored === 'custom:' + snap.id) {
        root.classList.add('theme-custom-' + slot);
        if (snap.logo) root.classList.add('logo-' + slot + '-' + snap.logo);
        var decls = [];
        for (var t = 0; t < TOKENS.length; t++) {
          decls.push('--pn-' + TOKENS[t] + ':' + channels(snap.colors[TOKENS[t]]));
        }
        if (snap.colors.label) decls.push('--pn-label:' + channels(snap.colors.label));
        decls.push('--pn-paper:' + channels(snap.colors.paper || snap.colors['surface-2']));
        var sel = slot === 'dark' ? ':root.dark.theme-custom-dark' : ':root:not(.dark).theme-custom-light';
        rules.push(sel + '{' + decls.join(';') + '}');
        if (slot === theme) bg = snap.colors['surface-0'];
        return true;
      }
      return false;
    }
    if (stored === 'default') return true;
    if (stored && BUILTIN[slot][stored]) {
      root.classList.add('theme-' + stored);
      if (slot === theme) bg = BUILTIN[slot][stored];
      return true;
    }
    return false;
  };

  var slots = ['light', 'dark'];
  for (var s = 0; s < slots.length; s++) {
    var slot = slots[s];
    if (space) {
      var spaceStored = read('privacynotes.colorTheme.' + space + '.' + slot);
      if (spaceStored && paintSlot(slot, spaceStored, space + '.' + slot)) continue;
    }
    var stored = read('privacynotes.colorTheme.' + slot);
    if (paintSlot(slot, stored, slot)) continue;
    if (legacy && BUILTIN[slot][legacy]) {
      root.classList.add('theme-' + legacy);
      if (slot === theme) bg = BUILTIN[slot][legacy];
    }
  }

  if (rules.length && head) {
    var style = document.getElementById('pn-custom-themes');
    if (!style) {
      style = document.createElement('style');
      style.id = 'pn-custom-themes';
      head.appendChild(style);
    }
    style.textContent = rules.join('\n');
  }

  // Paint the resolved surface-0 immediately, even before index.css finishes
  // parsing (or in Vite dev where index.css arrives with main.tsx).
  // paintTheme() in src/theme.ts clears this inline property once CSS is live.
  root.style.backgroundColor = bg;
})();
