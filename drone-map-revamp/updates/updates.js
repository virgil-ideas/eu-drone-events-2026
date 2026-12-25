'use strict';
window.DRONE_SITE.open().then(async site => {
  const {t, data, escape, copyOf, recordHref, countriesOf, country, format} = site;
  const CHANGES = window.DRONE_CHANGES;
  const CODES = window.DRONE_LOCALE.COUNTRY_CODES;
  const $ = id => document.getElementById(id);
  const records = new Map([...data.events, ...data.excluded].map(event => [event.id, event]));
  const ships = new Set(window.DRONE_REPLAY.maritimeEscalation(data.events, data.cutoff).ships.map(event => event.id));

  const topics = [['', t('charts.scopeAll')], ['ships', t('charts.tile.ships')],
    ...[...new Set(data.events.flatMap(countriesOf))].map(name => [CODES[name] || name, country(name), name]).sort((a, b) => a[1].localeCompare(b[1], site.locale))];
  const wanted = (new URLSearchParams(location.search).get('topic') || '').toLowerCase();
  let topic = topics.find(([value]) => value.toLowerCase() === wanted) || topics[0];
  $('scope').innerHTML = topics.map(([value, label]) => `<option value="${escape(value)}"${value === topic[0] ? ' selected' : ''}>${escape(label)}</option>`).join('');
  const inTopic = event => !topic[0] || (topic[0] === 'ships' ? ships.has(event.id) : countriesOf(event).includes(topic[2]));

  const changes = await fetch('../changes.json', {cache: 'no-cache'}).then(response => response.ok ? response.json() : null).catch(() => null);
  const KEY = 'drone-events-updates';
  let after = '';
  if (CHANGES.valid(changes)) {
    let stored = null;
    try { stored = localStorage.getItem(KEY); } catch { /* Private window: every visit is the first. */ }
    const visit = CHANGES.visit(stored, changes.updates[0].at, Date.now());
    after = visit.after;
    try { localStorage.setItem(KEY, visit.store); } catch { /* As above. */ }
  }

  const PAGE = 14;
  let shownDays = PAGE;
  function row({id, kind, aspects}) {
    const event = records.get(id);
    const copy = copyOf(event);
    const what = kind === 'changed' ? t('updates.fields', {list: aspects.map(aspect => t(`updates.field.${aspect}`)).join(', ')})
      : kind === 'withdrawn' ? event.exclusionReason : '';
    return `<li class="change ${kind}"><span class="kind">${escape(t(`updates.${kind}`))}</span>
      <div><a href="${escape(recordHref(event))}" lang="${copy.lang}">${escape(copy.headline)}</a>
      <small>${escape(countriesOf(event).map(country).join(', '))} · ${escape(id)}</small>
      ${what ? `<p${kind === 'withdrawn' ? ' lang="en"' : ''}>${escape(what)}</p>` : ''}</div></li>`;
  }

  function renderChanges() {
    if (!CHANGES.valid(changes)) {
      $('changes').innerHTML = `<p>${escape(t('updates.unavailable'))}</p>`;
      return;
    }
    const days = CHANGES.byDay(changes.updates)
      .map(({day, rows}) => ({day, rows: rows.filter(({id}) => records.has(id) && inTopic(records.get(id)))})).filter(({rows}) => rows.length);
    // The line between what is new to this reader and what they have already seen.
    const newest = day => changes.updates.find(update => update.day === day).at;
    const seen = after && days.length && newest(days[0].day) > after ? days.findIndex(({day}) => newest(day) <= after) : -1;
    $('changes').innerHTML = days.length ? days.slice(0, shownDays).map(({day, rows}, i) =>
      `${i === seen ? `<p class="last-visit"><span>${escape(t('updates.lastVisit'))}</span></p>` : ''}<h3>${escape(site.long(day))}</h3><ul>${rows.map(row).join('')}</ul>`).join('')
      : `<p>${escape(t('updates.none'))}</p>`;
    $('more').hidden = days.length <= shownDays;
    $('since').textContent = t('updates.since', {date: site.long(changes.since)});
  }

  function renderTopic() {
    const file = !topic[0] ? 'all' : topic[0] === 'ships' ? 'ships' : topic[2].toLowerCase().replace(/[^a-z]+/g, '-');
    $('feed-url').textContent = `https://droneincidents.eu/feeds/${site.code}/${file}.xml`;
    const withdrawn = data.excluded.filter(event => !topic[0] || countriesOf(event).includes(topic[2]));
    $('withdrawn').hidden = !withdrawn.length;
    $('withdrawn-list').innerHTML = withdrawn.map(event => `<li><a href="../${escape(event.page)}" lang="en">${escape(event.title)}</a>
      <small>${escape(event.id)} · ${escape(site.long(event.reviewedOn))}</small><p lang="en">${escape(event.exclusionReason)}</p></li>`).join('');
    renderChanges();
  }

  $('scope').addEventListener('change', event => {
    topic = topics.find(([value]) => value === event.target.value);
    shownDays = PAGE;
    const url = new URL(location.href);
    if (topic[0]) url.searchParams.set('topic', topic[0].toLowerCase()); else url.searchParams.delete('topic');
    history.replaceState(null, '', url);
    renderTopic();
  });
  $('more').addEventListener('click', () => {
    const next = $('changes').querySelectorAll('h3').length;
    shownDays += PAGE;
    renderChanges();
    const heading = $('changes').querySelectorAll('h3')[next];
    if (heading) { heading.tabIndex = -1; heading.focus({preventScroll: true}); }
  });
  $('copy-feed').addEventListener('click', async event => {
    const button = event.currentTarget, label = t('updates.copyFeed');
    try {
      await navigator.clipboard.writeText($('feed-url').textContent);
      button.textContent = t('press.copied');
    } catch {
      getSelection().selectAllChildren($('feed-url'));
      button.textContent = t('press.copyManual');
    }
    setTimeout(() => { button.textContent = label; }, 2000);
  });
  renderTopic();
}).catch(window.DRONE_SITE.fail);
