/**
 * FITA site router (History API / BrowserRouter-style).
 * Routes: /, /space, /privacy, /consent, /terms, /delete-account, /delete-data — everything else → 404 view.
 *
 * Сборка (scripts/build.mjs) кладёт каждую страницу в свой HTML, и в нём есть
 * только её собственный view. Если нужного view на странице нет, переходим
 * обычной загрузкой, а не подменой view.
 */
(function () {
  var ROUTES = {
    '/': 'view-home',
    '/index.html': 'view-home',
    '/space': 'view-space',
    '/space.html': 'view-space',
    '/privacy': 'view-privacy',
    '/privacy.html': 'view-privacy',
    '/consent': 'view-consent',
    '/consent.html': 'view-consent',
    '/terms': 'view-terms',
    '/terms.html': 'view-terms',
    '/delete-account': 'view-delete-account',
    '/delete-account.html': 'view-delete-account',
    '/delete-data': 'view-delete-data',
    '/delete-data.html': 'view-delete-data'
  };

  var CANONICAL = {
    '/index.html': '/',
    '/space.html': '/space',
    '/privacy.html': '/privacy',
    '/consent.html': '/consent',
    '/terms.html': '/terms',
    '/delete-account.html': '/delete-account',
    '/delete-data.html': '/delete-data'
  };

  function normalizePath(pathname) {
    if (!pathname) return '/';
    // Query и hash отрезаем: render() зовётся с location.pathname + search +
    // hash, и без этого «/?utm_source=telegram» не совпадал ни с одним
    // маршрутом и открывал страницу «не найдено». То есть любая ссылка с
    // меткой из рассылки вела в 404.
    var p = pathname.split('#')[0].split('?')[0].replace(/\/+$/, '') || '/';
    return p;
  }

  function resolve(pathname) {
    var path = normalizePath(pathname);
    if (CANONICAL[path]) {
      path = CANONICAL[path];
    }
    // Только по нормализованному пути: сырой pathname тут снова притащил бы
    // query и hash, ради которых нормализация и делается.
    var id = ROUTES[path];
    return { path: path, viewId: id || 'view-404', known: !!id };
  }

  function render(pathname, opts) {
    opts = opts || {};
    var resolved = resolve(pathname);
    var path = resolved.path;

    // /space.html → /space и /space/ → /space: в адресной строке остаётся
    // канонический адрес. На GitHub Pages /space/ отдаёт 404.html, и тот сам
    // уводит на адрес без слэша; здесь — для остальных хостингов и превью.
    if (opts.replaceCanonical && resolved.known) {
      var raw = location.pathname;
      if (CANONICAL[normalizePath(raw)] || (raw !== path && raw.replace(/\/+$/, '') === path)) {
        history.replaceState(null, '', path + location.search + location.hash);
      }
    }

    var views = document.querySelectorAll('.view');
    for (var i = 0; i < views.length; i++) {
      views[i].classList.toggle('is-active', views[i].id === resolved.viewId);
    }

    var active = document.getElementById(resolved.viewId);
    document.title = (active && active.getAttribute('data-title')) || 'FITA';
    document.body.classList.toggle('route-home', resolved.viewId === 'view-home');
    document.body.classList.toggle('route-space', resolved.viewId === 'view-space');
    document.body.classList.toggle('route-doc', resolved.viewId !== 'view-home' && resolved.viewId !== 'view-space');

    if (opts.scroll !== false) {
      window.scrollTo(0, 0);
    }
  }

  function hasView(pathname) {
    return !!document.getElementById(resolve(pathname).viewId);
  }

  function navigate(path, replace) {
    if (!hasView(path)) {
      if (replace) location.replace(path);
      else location.assign(path);
      return;
    }
    var url = path;
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    render(url);
  }

  function isInternalLink(a) {
    if (!a || a.target === '_blank' || a.hasAttribute('download')) return false;
    var href = a.getAttribute('href');
    if (!href || href.charAt(0) === '#' || href.indexOf('mailto:') === 0 || href.indexOf('tel:') === 0) {
      return false;
    }
    try {
      var url = new URL(a.href, location.origin);
      if (url.origin !== location.origin) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a || !isInternalLink(a)) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!hasView(a.pathname)) return;
    e.preventDefault();
    navigate(a.pathname + a.search + a.hash);
  });

  window.addEventListener('popstate', function () {
    if (!hasView(location.pathname)) {
      location.reload();
      return;
    }
    render(location.pathname + location.search + location.hash, { scroll: true });
  });

  // Initial route (after possible 404.html sessionStorage restore in index.html)
  render(location.pathname + location.search + location.hash, { replaceCanonical: true });

  window.FITA_NAVIGATE = navigate;
})();
