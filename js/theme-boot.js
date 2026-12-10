/**
 * FBP Hub - theme boot
 * --------------------
 * Loaded in <head>, before the page paints. js/main.js sits at the end of
 * <body>, so without this a manager wearing a throwback (or Pennant Dark on
 * a light-mode phone) would see the season default flash by on every page.
 *
 * This replays exactly what applyTheme() last set for the saved theme: the
 * CSS custom properties, the data- attributes and the theme's web fonts.
 * It knows nothing about the themes themselves; js/main.js writes the
 * record (rememberTheme) and re-applies the real thing moments later.
 */
(function () {
    try {
        var saved = localStorage.getItem('fbp_site_theme');
        var raw = localStorage.getItem('fbp_site_theme_boot');
        if (!saved || !raw) return;
        var boot = JSON.parse(raw);
        if (!boot || boot.id !== saved || !boot.vars) return;
        var root = document.documentElement, k;
        for (k in boot.vars) {
            if (k.indexOf('--') === 0) root.style.setProperty(k, String(boot.vars[k]));
        }
        for (k in (boot.attrs || {})) {
            if (k.indexOf('data-') === 0 && boot.attrs[k] != null) root.setAttribute(k, String(boot.attrs[k]));
        }
        if (boot.fontHref && String(boot.fontHref).indexOf('https://fonts.googleapis.com/css2?') === 0) {
            var link = document.createElement('link');
            link.id = 'fbpThemeFonts';
            link.rel = 'stylesheet';
            link.href = boot.fontHref;
            document.head.appendChild(link);
        }
    } catch (e) { /* no storage, or a stale record: main.js applies the theme as before */ }
})();
