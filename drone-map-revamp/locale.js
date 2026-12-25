'use strict';
// Dates, numbers, plurals and interface texts for one language. Shared by the map,
// the standalone pages (updates/, black-sea/) and the feeds built when the site deploys.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DRONE_LOCALE = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const LANGUAGES = {bg:'Български', cs:'Čeština', da:'Dansk', de:'Deutsch', el:'Ελληνικά', en:'English', es:'Español', et:'Eesti', fi:'Suomi', fr:'Français', ga:'Gaeilge', hr:'Hrvatski', hu:'Magyar', it:'Italiano', lt:'Lietuvių', lv:'Latviešu', mt:'Malti', nl:'Nederlands', pl:'Polski', pt:'Português', ro:'Română', sk:'Slovenčina', sl:'Slovenščina', sv:'Svenska'};
  const COUNTRY_CODES = {Bulgaria:'BG', Estonia:'EE', Finland:'FI', Germany:'DE', Greece:'GR', Latvia:'LV', Lithuania:'LT', Poland:'PL', Romania:'RO', Sweden:'SE'};

  function formats(code) {
    const requested = code === 'en' ? 'en-GB' : code;
    const locale = Intl.DateTimeFormat.supportedLocalesOf([requested]).length ? requested : 'en-GB';
    const date = options => {
      const formatter = new Intl.DateTimeFormat(locale, {timeZone:'UTC', ...options});
      if (code !== 'fr' || !options.day) return formatter;
      // French writes the first of the month "1er".
      const ordinal = text => text.replace(/\b1(?=[\s–-])/g, '1er');
      return {format: value => ordinal(formatter.format(value)), formatRange: (from, to) => ordinal(formatter.formatRange(from, to))};
    };
    let regions = null;
    // The Portuguese here is European; plain "pt" names countries as in Brazil.
    try { regions = new Intl.DisplayNames([code === 'pt' ? 'pt-PT' : locale], {type:'region'}); } catch { /* Keep English names. */ }
    return {locale, format: {
      // European Portuguese counts zero as plural: "0 registos".
      plural: new Intl.PluralRules(code === 'pt' ? 'pt-PT' : code),
      number: new Intl.NumberFormat(locale),
      dailyAverage: new Intl.NumberFormat(locale, {minimumFractionDigits:2, maximumFractionDigits:2}),
      km: new Intl.NumberFormat(locale, {style:'unit', unit:'kilometer', unitDisplay:'short'}),
      days: new Intl.NumberFormat(locale, {style:'unit', unit:'day', unitDisplay:'long'}),
      percent: new Intl.NumberFormat(locale, {style:'percent', maximumFractionDigits:0}),
      percentFine: new Intl.NumberFormat(locale, {style:'percent', maximumSignificantDigits:1}),
      signed: new Intl.NumberFormat(locale, {signDisplay:'exceptZero'}),
      delta: new Intl.NumberFormat(locale, {style:'percent', maximumFractionDigits:0, signDisplay:'exceptZero'}),
      list: new Intl.ListFormat(locale, {style:'narrow', type:'unit'}),
      and: new Intl.ListFormat(locale, {style:'long', type:'conjunction'}),
      short: date({day:'numeric', month:'short'}),
      shortYear: date({day:'numeric', month:'short', year:'numeric'}),
      long: date({day:'numeric', month:'long', year:'numeric'}),
      month: date({month:'short'}),
      monthNarrow: date({month:'narrow'}),
      monthLong: date({month:'long'}),
      monthYear: date({month:'long', year:'numeric'}),
      dayMonth: date({day:'numeric', month:'long'}),
      regions
    }};
  }

  // A text with its values filled in, in the plural form that {n} (or {total}) needs.
  function fill(text, vars, {code, format}) {
    if (typeof text === 'object') text = text[format.plural.select(vars.n ?? vars.total ?? 0)] ?? text.other;
    text = text.replace(/\{(\w+)\}/g, (match, name) => {
      if (!Object.hasOwn(vars, name)) return match;
      return typeof vars[name] === 'number' ? format.number.format(vars[name]) : vars[name];
    });
    // Italian joins the article to 8 and 11: "dall’8 dicembre", "all’11 dicembre".
    return code === 'it' ? text.replace(/\b([ad]al|[dn]el|sul|al) (?=(?:8|11)\b)/gi, '$1l’') : text;
  }

  // The visitor's language for a page of its own: texts, dates and country names.
  function create(translations, code) {
    const {locale, format} = formats(code);
    const day = value => new Date(`${value}T00:00:00Z`);
    // Names stand alone here, as labels: Irish ones begin with a lower-case article.
    const label = name => name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
    return {
      code, locale, format,
      t: (key, vars = {}) => fill(translations[code]?.[key] ?? translations.en[key] ?? key, vars, {code, format}),
      country: name => label((COUNTRY_CODES[name] && format.regions?.of(COUNTRY_CODES[name])) || name),
      long: value => format.long.format(day(value)),
      short: value => format.short.format(day(value))
    };
  }

  return {LANGUAGES, COUNTRY_CODES, formats, fill, create};
});
