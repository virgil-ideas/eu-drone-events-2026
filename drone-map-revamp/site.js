'use strict';
// The shell of a page of its own (updates/, black-sea/): the register's data, the
// visitor's language, the static texts and the language menu.
(() => {
  const loadScript = src => new Promise(resolve => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve(true);
    script.onerror = () => { script.remove(); resolve(false); };
    document.head.append(script);
  });
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  async function open() {
    await window.DRONE_ASSETS.loadData();
    const wanted = window.DRONE_LANG;
    if (wanted !== 'en') {
      await Promise.all([loadScript(window.DRONE_ASSETS.url(`i18n/${wanted}.js`)), loadScript(window.DRONE_ASSETS.url(`i18n/pages/${wanted}.js`))]);
    }
    const translations = window.DRONE_I18N;
    const site = window.DRONE_LOCALE.create(translations, translations[wanted] ? wanted : 'en');
    const {t, code} = site;
    document.documentElement.lang = code;
    document.querySelectorAll('[data-i18n]').forEach(element => { element.textContent = t(element.dataset.i18n); });
    document.querySelectorAll('[data-i18n-aria]').forEach(element => { element.setAttribute('aria-label', t(element.dataset.i18nAria)); });
    const heading = document.querySelector('h1');
    if (heading) document.title = `${heading.textContent} · droneincidents.eu`;

    const menu = document.getElementById('language');
    if (menu) {
      menu.innerHTML = Object.entries(window.DRONE_LOCALE.LANGUAGES).map(([key, name]) => `<option value="${key}"${key === code ? ' selected' : ''}>${escape(name)}</option>`).join('');
      menu.addEventListener('change', () => {
        try {
          localStorage.setItem('drone-events-lang', menu.value);
          sessionStorage.removeItem('drone-events-lang');
        } catch { /* The address below still carries the choice. */ }
        const url = new URL(location.href);
        url.searchParams.set('lang', menu.value);
        location.replace(url);
      });
    }
    document.documentElement.removeAttribute('data-i18n-pending');

    const data = window.DRONE_DATA;
    const copyOf = event => {
      const translated = code !== 'en' && window.DRONE_PAGES_I18N?.[code]?.[event.id];
      if (translated) return {...translated, lang: code};
      if (window.DRONE_PAGES[event.id]) return {...window.DRONE_PAGES[event.id], lang: 'en'};
      return {headline: event.title, description: event.exclusionReason || event.circumstances || '', lang: 'en'};
    };
    // English readers get the record's own page; others the map, which has their language.
    const recordHref = event => code === 'en' || !window.DRONE_PAGES[event.id] ? `../${event.page}` : `../?lang=${code}#${event.page.split('/')[1]}`;
    const countriesOf = event => event.countries.replace(/\([^()]*\)/g, '').split(';').map(name => name.trim()).filter(Boolean);
    return {...site, data, escape, copyOf, recordHref, countriesOf};
  }

  function fail(error) {
    console.error('The page could not be loaded', error);
    document.documentElement.removeAttribute('data-i18n-pending');
    const message = document.createElement('p');
    message.className = 'site-error';
    message.setAttribute('role', 'alert');
    message.innerHTML = 'Could not load the latest records. Please check your connection and reload the page, or <a href="../events/">browse all records</a>.';
    document.querySelector('main').prepend(message);
  }

  window.DRONE_SITE = {open, fail};
})();
