// Runs before first paint: legacy redirects, first-visit locale routing, color mode, and flags.
(function () {
  var path = location.pathname;
  if (path === '/') {
    // Old apex paper QR codes (#phrase=): drop the fragment and move to the app host.
    if (/^#phrase=/.test(location.hash)) {
      try { history.replaceState(null, '', '/'); } catch (e) {}
      location.replace('https://use.privacynotes.app/');
      return;
    }
    if (location.hash === '#downloads') {
      location.replace('/downloads' + location.search);
      return;
    }
    // Legacy signed-in apex stragglers still need MoveScreen from the SPA shell.
    try {
      if (['privacynotes.phrase', 'privacynotes.pin.wrapped', 'privacynotes.bio.wrapped', 'privacynotes.localOnly'].some(function (k) { return localStorage.getItem(k); })) {
        location.replace('/?legacy=1');
        return;
      }
    } catch (e) {}
  }

  // First-visit language routing on x-default entry points (/ and /help).
  // Matches src/i18n.ts normalizeLocale(). Runs once per session so explicit
  // choices and shared links never loop or bounce.
  if ((path === '/' || path === '/help') && !/[?&](?:demo|code|legacy)=/.test(location.search)) {
    var SLUGS = {
      en: '/en', de: '/de', fr: '/fr', it: '/it', es: '/es', nl: '/nl', pl: '/pl',
      'pt-PT': '/pt', 'pt-BR': '/br', ja: '/ja', ko: '/ko', 'zh-CN': '/cn', 'zh-TW': '/tw',
      ca: '/ca', cs: '/cs', sk: '/sk', tr: '/tr', sv: '/sv', ar: '/ar', uk: '/uk', ru: '/ru', th: '/th'
    };
    var matchTag = function (raw) {
      var lower = (raw || '').trim().toLowerCase();
      if (!lower) return null;
      var keys = Object.keys(SLUGS);
      for (var i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === lower) return keys[i];
      if (lower.indexOf('zh-hant') === 0 || lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo') return 'zh-TW';
      if (lower === 'zh' || lower.indexOf('zh-') === 0) return 'zh-CN';
      if (lower === 'pt' || lower.indexOf('pt-') === 0) return 'pt-PT';
      if (lower === 'kk' || lower.indexOf('kk-') === 0) return 'ru';
      var two = lower.slice(0, 2);
      return SLUGS[two] && two.indexOf('-') === -1 ? two : null;
    };
    try {
      var routedKey = path === '/help' ? 'pn:static-lang-routed' : 'pn:site-lang-routed';
      if (!sessionStorage.getItem(routedKey)) {
        sessionStorage.setItem(routedKey, '1');
        var target = null;
        if (localStorage.getItem('privacynotes.langExplicit') === '1') {
          var saved = localStorage.getItem('privacynotes.language');
          if (saved && Object.prototype.hasOwnProperty.call(SLUGS, saved)) target = saved;
        }
        if (!target) {
          var list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
          for (var j = 0; j < list.length && !target; j++) target = matchTag(list[j]);
        }
        if (target && target !== 'en' && SLUGS[target]) {
          location.replace(SLUGS[target] + (path === '/help' ? '/help' : '') + location.search + location.hash);
          return;
        }
      }
    } catch (e) {}
  }

  var d = document.documentElement;
  d.classList.add('js');
  try {
    const t = localStorage.getItem("privacynotes.theme");
    if (t === 'light' || t === 'dark') d.setAttribute('data-theme', t);
  } catch (e) {}
  if (!window.matchMedia || !window.matchMedia('(prefers-reduced-motion: reduce)').matches) d.classList.add('motion');
})();
