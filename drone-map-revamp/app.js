'use strict';
(async () => {
  try {
    await window.DRONE_ASSETS.loadData();
  } catch (error) {
    console.error('Register data could not be loaded', error);
    document.documentElement.removeAttribute('data-i18n-pending');
    const message = document.createElement('section');
    message.className = 'data-load-error';
    message.lang = 'en';
    message.setAttribute('role', 'alert');
    message.innerHTML = '<h1>Could not load the latest records</h1><p>Please check your connection and try again.</p><button type="button">Try again</button> <p><a href="events/">Browse all records</a> without the map.</p>';
    message.querySelector('button').addEventListener('click', () => location.reload());
    document.body.replaceChildren(message);
    return;
  }
  const {events, contexts, sources, cutoff, excluded = []} = window.DRONE_DATA;
  const pagesData = window.DRONE_PAGES || {};
  const media = window.DRONE_MEDIA || {};
  const sourceMedia = media.sources || {};
  const extraMedia = media.extra || {};
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  // Interface language. Record fields, source titles and notes stay in the
  // register's original English; everything else goes through t().
  const {LANGUAGES, COUNTRY_CODES} = window.DRONE_LOCALE;
  const LANGUAGE_KEY = 'drone-events-lang';
  const translations = window.DRONE_I18N;
  let lang = 'en';
  let locale = 'en-GB';
  let format = {};

  // Black Sea Maritime Escalation ("When Things Took a Dark Turn" — Oct 2026)
  const maritimeEscalation = window.DRONE_REPLAY.maritimeEscalation(events, cutoff);
  const MARITIME_SHIP_IDS = new Set(maritimeEscalation.ships.map(event => event.id));
  const DARK_TURN_DATE = maritimeEscalation.startDate;
  const isMaritimeVessel = event => MARITIME_SHIP_IDS.has(event.id);
  // The database flags records whose sources report deaths, injuries or missing people.
  const hasCasualties = event => event.casualties === true;

  const loadScript = src => new Promise(resolve => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve(true);
    script.onerror = () => { script.remove(); resolve(false); };
    document.head.append(script);
  });

  // Interface strings are required; translated record copy is optional and
  // falls back to English record by record.
  async function loadLanguage(code) {
    const pages = code === 'en' || window.DRONE_PAGES_I18N?.[code] ? null : loadScript(window.DRONE_ASSETS.url(`i18n/pages/${code}.js`));
    if (!translations[code]) await loadScript(window.DRONE_ASSETS.url(`i18n/${code}.js`));
    await pages;
    return Boolean(translations[code]);
  }

  function configureLanguage(code) {
    lang = code;
    ({locale, format} = window.DRONE_LOCALE.formats(code));
  }

  function t(key, vars = {}) {
    const text = translations[lang]?.[key] ?? translations.en[key] ?? key;
    return window.DRONE_LOCALE.fill(text, {years: coverageYears, coverageStart: format.long.format(new Date(firstTime)), ...vars}, {code: lang, format});
  }

  const countryName = name => (COUNTRY_CODES[name] && format.regions?.of(COUNTRY_CODES[name])) || name;
  const allCountriesOf = event => event.countries.replace(/\([^()]*\)/g, '').split(';').map(c => c.trim()).filter(Boolean);
  const primaryCountry = event => allCountriesOf(event)[0];

  // Editorial headline, TL;DR description, and summary paragraphs for each event
  // in the visitor's language when a current translation exists, otherwise English.
  function pageCopyFor(event) {
    const translated = lang !== 'en' && window.DRONE_PAGES_I18N?.[lang]?.[event.id];
    if (translated) return {...translated, lang};
    if (pagesData[event.id]) return {...pagesData[event.id], lang: 'en'};
    const place = allCountriesOf(event).join(', ');
    return {
      headline: `${event.title}, ${place}: ${event.status}`,
      description: `${event.circumstances} ${event.impact || ''}`.trim(),
      summary: [event.circumstances, [event.status, event.attribution, event.uncertainty].filter(Boolean).join(' ')].filter(Boolean),
      lang: 'en'
    };
  }

  const colors = {flight:'#3278c5', shotdown:'#7b4ab5', engaged:'#7b4ab5', crash:'#f0700f', strike:'#d3201c', explosion:'#d3201c', disposal:'#3a6a72', recovery:'#e8c400', alert:'#7c8697'};
  const categoryLabel = category => t(`cat.${category}`);
  const recordClassLabel = recordClass => t(`class.${recordClass}`);
  const DAY = 86400000;
  const REPLAY_DAYS_PER_SECOND = 8;
  const dateValue = date => Date.parse(date + 'T00:00:00Z');
  const utcDate = date => new Date(dateValue(date));
  const firstDateStr = window.DRONE_TREND.REGISTER_START;
  const coverageYears = firstDateStr.slice(0, 4) === cutoff.slice(0, 4) ? cutoff.slice(0, 4) : `${firstDateStr.slice(0, 4)}–${cutoff.slice(0, 4)}`;
  const firstTime = dateValue(firstDateStr);
  const lastTime = dateValue(cutoff);
  const totalDays = Math.round((lastTime - firstTime) / DAY);
  const shortDate = date => format.short.format(utcDate(date));
  const shortDateYear = date => format.shortYear.format(utcDate(date));
  // A period as the reader would write it: the year appears once when both ends
  // share it and twice when they do not, so no range is ambiguous after New Year.
  const dateRange = (from, to) => from === to ? shortDateYear(from)
    : format.shortYear.formatRange ? format.shortYear.formatRange(utcDate(from), utcDate(to)) : `${shortDateYear(from)} – ${shortDateYear(to)}`;
  const longDate = date => format.long.format(utcDate(date));
  const dayToDate = day => new Date(firstTime + Math.max(0, Math.min(totalDays, Math.round(day))) * DAY).toISOString().slice(0, 10);
  const dayOf = date => Math.max(0, Math.min(totalDays, Math.round((dateValue(date) - firstTime) / DAY)));


  // State: Time Interval [intervalStartDay, intervalEndDay], Playhead, Filters, Feed Mode
  let intervalStartDay = 0;
  let intervalEndDay = totalDays;
  let currentDay = totalDays;
  let playbackDay = totalDays;
  let allMode = true;
  let playing = false;
  let studioOpen = false;
  let studioReturnFocus = null;
  let feedMode = 'incidents'; // 'incidents' | 'news'
  let searchQuery = '';
  // Empty sets mean no filter. Several chips can be on at once.
  let selectedCountries = new Set();
  let selectedCategories = new Set();
  // Narrower questions than the chips ask, set by links, figures and charts.
  let selectedFacets = new Set();
  let animationFrame = null;
  let lastFrameTime = null;
  let renderedRecordKey = '';
  let renderedNewsKey = '';
  let selectedId = null;
  let openAreaId = null;
  let visibleEvents = events;
  let returnFocus = null;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // WebAudio pentatonic + textured metallic bell synthesis (synced with origin/main + recording gain)
  let soundEnabled = true;
  let audioContext = null;
  let audioOutput = null;
  let recordingGain = null;
  let recordingAudioDest = null;
  const categoryNotes = {alert:72, recovery:74, flight:76, disposal:79, engaged:81, shotdown:84, crash:86, strike:76, explosion:76};
  const bellCategories = new Set(['engaged', 'shotdown', 'strike', 'explosion']);
  const bellBuffers = new Map();
  const REPLAY_VOLUME = 0.05;
  const RECORDING_VOLUME = 0.35;
  const activeVoices = new Set();

  function prepareAudio(evenMuted = false) {
    if (!soundEnabled && !evenMuted) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!audioContext) {
        audioContext = new Audio();
        audioOutput = audioContext.createGain();
        audioOutput.gain.value = soundEnabled ? REPLAY_VOLUME : 0;
        audioOutput.connect(audioContext.destination);
        if (audioContext.createMediaStreamDestination) {
          recordingGain = audioContext.createGain();
          recordingGain.gain.value = RECORDING_VOLUME / REPLAY_VOLUME;
          recordingAudioDest = audioContext.createMediaStreamDestination();
          audioOutput.connect(recordingGain);
          recordingGain.connect(recordingAudioDest);
        }
      }
      return audioContext.resume().catch(() => {});
    } catch { /* Replay still works when audio is unavailable. */ }
  }

  function createBellBuffer(note) {
    const sampleRate = 44100;
    const duration = 0.9;
    const buffer = audioContext.createBuffer(1,Math.round(duration * sampleRate),sampleRate);
    const samples = buffer.getChannelData(0);
    const fundamental = 440 * 2 ** ((note - 69) / 12);
    // Inharmonic overtones add a rougher edge around the category's own note.
    const partials = [[1,0.46,0.32],[2,0.22,0.22],[2.76,0.12,0.15],[4.08,0.075,0.105],[5.43,0.04,0.07]];
    let seed = 23;
    let low = 0;
    let slow = 0;
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const time = i / sampleRate;
      const attack = 1 - Math.exp(-time / 0.0017);
      const fade = Math.min(1,Math.max(0,(duration - time) / 0.13));
      const phaseTime = time + 0.008 * 0.012 * (1 - Math.exp(-time / 0.012));
      const ring = partials.reduce((sum,[ratio,weight,decay]) =>
        sum + weight * Math.exp(-time / decay) * Math.sin(2 * Math.PI * fundamental * ratio * phaseTime),0);
      seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
      const noise = seed / 4294967296 * 2 - 1;
      low += 0.40 * (noise - low);
      slow += 0.045 * (low - slow);
      const contact = 0.13 * (low - slow) * Math.exp(-time / 0.026);
      const texture = 1 - 0.16 * (1 - Math.cos(2 * Math.PI * 29 * time)) * Math.exp(-time / 0.3);
      samples[i] = attack * fade * Math.tanh(1.4 * (texture * ring + contact));
      peak = Math.max(peak,Math.abs(samples[i]));
    }
    // Keep its peak below a regular ping, while allowing a more audible tail.
    const scale = 0.92 / peak;
    for (let i = 0; i < samples.length; i++) samples[i] *= scale;
    samples[samples.length - 1] = 0;
    return buffer;
  }

  function stopVoices() {
    if (!audioContext) return;
    const now = audioContext.currentTime;
    activeVoices.forEach(voice => {
      const {tone,envelope} = voice;
      const level = envelope.gain.value;
      if (envelope.gain.cancelAndHoldAtTime) envelope.gain.cancelAndHoldAtTime(now);
      else {
        envelope.gain.cancelScheduledValues(now);
        envelope.gain.setValueAtTime(level,now);
      }
      envelope.gain.linearRampToValueAtTime(0,now + 0.014);
      tone.stop(now + 0.018);
      activeVoices.delete(voice);
    });
  }
  function playArrivalSound(arrivals) {
    if (!soundEnabled || audioContext?.state !== 'running' || !arrivals.length) return;
    // Start immediately without changing any voices already playing.
    // Each voice finishes naturally, including overlapping bells.
    const now = audioContext.currentTime;
    const counts = new Map();
    arrivals.forEach(event => counts.set(event.category,(counts.get(event.category) || 0) + 1));
    // Types form a chord. Repeated types affect its balance, not the volume cap.
    const totalWeight = [...counts.values()].reduce((sum,count) => sum + Math.sqrt(count),0);
    counts.forEach((count,category) => {
      const useBell = bellCategories.has(category);
      const tone = useBell ? audioContext.createBufferSource() : audioContext.createOscillator();
      const envelope = audioContext.createGain();
      const level = Math.sqrt(count) / totalWeight;
      if (useBell) {
        // The cached textured bell includes its own attack and decay.
        const note = categoryNotes[category];
        if (!bellBuffers.has(note)) bellBuffers.set(note,createBellBuffer(note));
        tone.buffer = bellBuffers.get(note);
        envelope.gain.setValueAtTime(level,now);
      } else {
        tone.type = 'sine';
        tone.frequency.setValueAtTime(440 * 2 ** ((categoryNotes[category] - 69) / 12),now);
        envelope.gain.setValueAtTime(0,now);
        envelope.gain.linearRampToValueAtTime(level,now + 0.014);
        envelope.gain.exponentialRampToValueAtTime(0.0001,now + 0.22);
        envelope.gain.linearRampToValueAtTime(0,now + 0.24);
      }
      tone.connect(envelope).connect(audioOutput);
      const voice = {tone,envelope};
      activeVoices.add(voice);
      tone.onended = () => { tone.disconnect(); envelope.disconnect(); activeVoices.delete(voice); };
      tone.start(now);
      tone.stop(now + (useBell ? tone.buffer.duration : 0.24));
    });
  }
  // Recording ripple tracking for video export canvas
  const recentRipples = [];
  function revealEvents(arrivals) {
    if (!arrivals.length) return;
    const nowPerf = performance.now();
    arrivals.forEach(event => {
      event.positions.forEach(pos => {
        recentRipples.push({lat: pos.lat, lng: pos.lng, color: colors[event.category], start: nowPerf, title: event.title, headline: pageCopyFor(event).headline, date: event.startDate, country: primaryCountry(event)});
      });
    });
    if (!reducedMotion) {
      arrivals.forEach(event => markers.get(event.id)?.forEach(marker => {
        const point = marker.getElement()?.querySelector('.marker-point');
        if (!point) return;
        const ripple = document.createElement('span');
        ripple.className = 'marker-ripple';
        ripple.setAttribute('aria-hidden', 'true');
        ripple.addEventListener('animationend', () => ripple.remove(), {once: true});
        point.append(ripple);
      }));
    }
    playArrivalSound(arrivals);
  }

  if (window.matchMedia('(max-width: 860px)').matches && (!location.hash || location.hash === '#top')) {
    $('top').dataset.mobileView = mobileHomeView();
    syncMobileTabs();
  }

  const startLanguage = Object.hasOwn(LANGUAGES, window.DRONE_LANG) && await loadLanguage(window.DRONE_LANG) ? window.DRONE_LANG : 'en';
  configureLanguage(startLanguage);

  // Initialize Leaflet Map
  // Short mobile viewports need a wider overview when the studio is open.
  const map = L.map('map', {zoomControl:false, minZoom:1, maxZoom:16, scrollWheelZoom:true, zoomSnap:0.25, worldCopyJump:true});
  let mapPlaced = false;
  map.whenReady(() => { mapPlaced = true; });
  const zoomControl = L.control.zoom({position:'topright'}).addTo(map);
  L.control.scale({position:'bottomright', imperial:false}).addTo(map);
  let tileFailures = 0;
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    crossOrigin: 'anonymous',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
  }).addTo(map);
  tiles.on('tileerror', () => { if (++tileFailures >= 3) $('map-error').hidden = false; });
  tiles.on('tileload', () => { tileFailures = 0; $('map-error').hidden = true; });

  const eventLayer = L.layerGroup().addTo(map);
  const markers = new Map();
  // Vessel names on the three illustrative Sulina anchors; these are not impact points.
  const individualShipMarkers = new Set(['N267', 'N268']);
  function markerIcon(event, position) {
    return L.divIcon({
      className: `record-marker ${position.precision === 'region' ? 'regional' : ''} ${selectedId === event.id ? 'selected' : ''} ${!allMode && event.startDate === dayToDate(currentDay) ? 'today' : ''}`,
      html: `<span class="marker-point" style="--category:${colors[event.category]}"></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });
  }

  events.forEach(event => {
    markers.set(event.id, event.positions.map(position => {
      const marker = L.marker([position.lat, position.lng], {
        icon: markerIcon(event, position),
        alt: `${event.id}, ${individualShipMarkers.has(event.id) ? position.label : event.title}`,
        recordId: event.id,
        recordDate: event.startDate,
        // Every record opens from the feed, which keyboards and screen readers use;
        // hundreds of extra tab stops here would only stand in the way.
        keyboard: false,
        riseOnHover: true
      });
      marker.bindTooltip('', {direction:'top', offset:[0, -10]});
      marker.on('click', () => openMarker(event.id, marker));
      marker.on('tooltipopen', ({tooltip}) => {
        const others = playing ? 0 : (stackOf.get(marker)?.length || 1) - 1;
        if (others > 0) tooltip.getElement()?.querySelector('small:last-child')?.insertAdjacentHTML('afterend', `<small class="tooltip-more">${escape(t('stack.more', {n: others}))}</small>`);
      });
      return marker;
    }));
  });

  // Areas of interest (Neptun Deep)
  const AREAS = [{id:'neptun-deep', name:'Neptun Deep', lat:44.044, lng:30.58, text:'area.neptunDeep', match:/Neptun Deep/}];
  const areasPane = map.createPane('areas');
  areasPane.style.zIndex = 450;
  // Keep the landmark at three times the 20px event dot at every zoom level.
  const areaSize = () => 60;
  const areaMarkers = AREAS.map(area => {
    const marker = L.marker([area.lat, area.lng], {
      pane: 'areas',
      keyboard: true,
      icon: L.divIcon({
        className: 'area-marker',
        iconSize: [0, 0],
        html: `<span class="area-halo" aria-hidden="true"></span><canvas class="area-model" aria-hidden="true"></canvas><span class="area-label">${escape(area.name)}</span>`
      })
    }).addTo(map);
    marker.on('click', () => { if (pickingPlace) choosePlace(marker.getLatLng()); else openArea(area); });
    marker.on('keydown', event => {
      if (!['Enter', ' '].includes(event.originalEvent.key)) return;
      event.originalEvent.preventDefault();
      openArea(area);
    });
    let model = null;
    const entry = {
      area,
      marker,
      resize() {
        const element = marker.getElement();
        if (!element) return;
        const overview = map.getZoom() < 6;
        // Keep the landmark visible over dense event dots in the wide overview.
        areasPane.style.zIndex = overview ? '625' : '450';
        areasPane.style.opacity = overview ? '0.85' : '1';
        element.style.setProperty('--area-size', `${areaSize()}px`);
        element.classList.toggle('compact', overview);
        model?.resize(areaSize());
      }
    };
    marker.on('add', () => {
      const element = marker.getElement();
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', t('area.open', {name: area.name}));
      model?.destroy();
      try { model = window.createPlatformModel?.(element.querySelector('canvas'), {still: reducedMotion}) || null; } catch { model = null; }
      if (!model) element.classList.add('no-model');
      entry.resize();
    });
    return entry;
  });
  map.on('zoomend', () => areaMarkers.forEach(entry => entry.resize()));

  function labelAreas() {
    areaMarkers.forEach(({area, marker}) => marker.getElement()?.setAttribute('aria-label', t('area.open', {name: area.name})));
  }

  function labelMarkers() {
    events.forEach(event => markers.get(event.id).forEach((marker, index) => {
      const position = event.positions[index];
      const copy = pageCopyFor(event);
      const classNote = event.recordClass === 'candidate' ? ` · ${recordClassLabel(event.recordClass)}` : '';
      const namedShip = individualShipMarkers.has(event.id);
      const markerTitle = namedShip ? position.label : copy.headline;
      const title = `${event.id} · ${markerTitle} · ${categoryLabel(event.category)}${classNote}`;
      const precision = position.precision === 'locality' ? 'tooltip.locality' : position.precision === 'offshore' ? 'tooltip.offshore' : 'tooltip.region';
      marker.options.title = title;
      marker.getElement()?.setAttribute('title', title);
      marker.setTooltipContent(
        `<strong lang="${namedShip ? 'en' : copy.lang}">${escape(markerTitle)}</strong>` +
        `<small>${escape(event.id)} · ${escape(shortDateYear(event.startDate))} · ${escape(categoryLabel(event.category))}${escape(classNote)}</small>` +
        (copy.lang === 'en' ? `<small lang="en">${escape(event.status)}</small>` : '') +
        `<small>${escape(t(precision))}</small>`
      );
    }));
  }

  function mapPadding() {
    const mobile = innerWidth <= 860;
    const padding = {paddingTopLeft: mobile ? [24, 50] : [50, 65], paddingBottomRight: mobile ? [24, 90] : [50, 100]};
    if (studioOpen) {
      const mapRect = $('map').getBoundingClientRect();
      const panelRect = $('timeline-drawer').getBoundingClientRect();
      if (panelRect.height && mapRect.height) {
        padding.paddingBottomRight[1] = Math.max(padding.paddingBottomRight[1], mapRect.bottom - panelRect.top + 16);
      }
    }
    return padding;
  }

  let pendingMapFit = false;

  function fitEvents(pool = intervalEvents(), animate = !reducedMotion) {
    // Leaflet cannot calculate bounds while the mobile feed hides its container.
    if (!$('map').clientWidth || !$('map').clientHeight) {
      pendingMapFit = true;
      return;
    }
    pendingMapFit = false;
    map.invalidateSize({animate: false});
    // An empty selection leaves the map where it is. A page that opens with one has no
    // such place yet, so it shows the whole register.
    const points = (pool.length || mapPlaced ? pool : events).flatMap(e => e.positions.map(p => [p.lat, p.lng]));
    if (points.length) map.fitBounds(points, {...mapPadding(), maxZoom: 8, animate});
  }

  // Media helpers
  const brokenMedia = new Set();
  function mediaFor(event) {
    const cited = event.sources.filter(id => sourceMedia[id] && sources[id]).map(id => ({...sourceMedia[id], url:sources[id].url, publisher:sources[id].publisher}));
    const citedUrls = new Set(event.sources.map(id => sources[id]?.url));
    const extra = (extraMedia[event.id] || []).map(item => ({...item, extra:!citedUrls.has(item.url)}));
    const seen = new Set();
    const playable = item => Boolean(playableVideo(item.video));
    const linked = item => Boolean(externalVideo(item.video));
    const still = item => !playable(item) && !linked(item);
    return [...cited.filter(playable), ...extra.filter(playable), ...cited.filter(linked), ...extra.filter(linked), ...cited.filter(still), ...extra.filter(still)].filter(item => {
      const key = item.image || item.url;
      if (!/^https:\/\//.test(item.url || '') || brokenMedia.has(key) || seen.has(key) || !(item.image || playableVideo(item.video))) return false;
      seen.add(key);
      return true;
    });
  }

  function externalVideo(video) {
    return video?.kind === 'youtube' && video.embeddable === false && /^[\w-]{11}$/.test(video.id) ? `https://www.youtube.com/watch?v=${video.id}` : null;
  }

  function playableVideo(video) {
    if (!video || video.embeddable === false) return null;
    if (video.kind === 'youtube' && /^[\w-]{11}$/.test(video.id)) return {src:`https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&rel=0`, host:'youtube.com'};
    if (video.kind === 'vimeo' && /^\d+$/.test(video.id)) return {src:`https://player.vimeo.com/video/${video.id}?autoplay=1`, host:'vimeo.com'};
    if ((video.kind === 'file' || video.kind === 'embed') && /^https:\/\//.test(video.url || '')) {
      const url = new URL(video.url);
      const width = Number(video.width || url.searchParams.get('width')) || 16;
      const height = Number(video.height || url.searchParams.get('height')) || 9;
      return {src:video.url, host:url.hostname.replace(/^www\./,''), file:video.kind === 'file', aspect:width / height};
    }
    return null;
  }

  const mediaImage = (item, className = '') => item.image ? `<img class="${className}" src="${escape(item.image)}" data-media-src="${escape(item.image)}" alt="${escape(item.alt || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '';

  function mediaHTML(items, index) {
    const item = items[index];
    if (!item) return '';
    const video = playableVideo(item.video);
    const external = externalVideo(item.video);
    const playIcon = `<span class="media-play-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m9 6 10 6-10 6Z"/></svg></span>`;
    const stage = video
      ? `<button class="media-stage media-play" type="button" data-media-play="${index}" aria-label="${escape(t('media.playFrom',{publisher:item.publisher}))}">${mediaImage(item)}${playIcon}</button>`
      : `<a class="media-stage${external ? ' media-play media-external' : ''}" href="${escape(external || item.url)}" target="_blank" rel="noopener noreferrer"${external ? ` aria-label="${escape(t('media.playFrom',{publisher:item.publisher}))} ↗"` : ''}>${mediaImage(item)}${external ? playIcon : ''}</a>`;
    const notes = [item.extra ? t('media.extra') : '', video ? t('media.loadsFrom',{host:video.host}) : ''].filter(Boolean);
    const isVideo = Boolean(video || external);
    const thumbs = items.length > 1 ? `<div class="media-thumbs">${items.map((thumb,i) => `<button class="media-thumb" type="button" data-media-index="${i}" aria-pressed="${i === index}" aria-label="${escape(t('media.show',{n:i + 1,total:items.length}))}">${mediaImage(thumb)}${playableVideo(thumb.video) || externalVideo(thumb.video) ? '<span class="media-thumb-play" aria-hidden="true"></span>' : ''}</button>`).join('')}</div>` : '';
    return `<figure class="media">${stage}<figcaption><span class="media-credit">${escape(t(isVideo ? 'media.video' : 'media.image',{publisher:item.publisher}))}</span><a href="${escape(item.url)}" target="_blank" rel="noopener noreferrer">${escape(t('media.openReport'))} ↗</a>${notes.map(note => `<small>${escape(note)}</small>`).join('')}</figcaption></figure>${thumbs}`;
  }

  function renderMedia(event, index = 0) {
    const container = $('detail').querySelector('.detail-media');
    if (!container) return;
    const items = mediaFor(event);
    const current = Math.min(index, Math.max(0, items.length - 1));
    container.innerHTML = mediaHTML(items, current);
    container.hidden = !items.length;
    container.querySelectorAll('img[data-media-src]').forEach(image => image.addEventListener('error', () => {
      brokenMedia.add(image.dataset.mediaSrc);
      if (container.querySelector('.media-player')) image.closest('.media-thumb')?.remove();
      else renderMedia(event, current);
    }, {once:true}));
    container.querySelectorAll('[data-media-index]').forEach(button => button.addEventListener('click', () => renderMedia(event, Number(button.dataset.mediaIndex))));
    container.querySelector('[data-media-play]')?.addEventListener('click', click => {
      const item = items[current];
      const video = playableVideo(item.video);
      const player = document.createElement(video.file ? 'video' : 'iframe');
      if (video.file) Object.assign(player, {controls:true, autoplay:true, playsInline:true, poster:item.image || ''});
      else {
        player.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        player.allowFullscreen = true;
        player.referrerPolicy = 'strict-origin-when-cross-origin';
        player.title = t('media.video', {publisher:item.publisher});
      }
      player.src = video.src;
      player.className = 'media-stage media-player';
      const figure = click.currentTarget.closest('.media');
      if (!video.file && video.aspect < 1) {
        player.style.aspectRatio = String(video.aspect);
        figure.classList.add('portrait');
      }
      click.currentTarget.replaceWith(player);
      player.focus?.({preventScroll:true});
    });
  }

  // Filtering logic (Time interval + Search query + Country + Outcome category / Maritime group)
  function matchesCategoryGroup(event, group) {
    if (!group) return true;
    if (group === 'maritime') return isMaritimeVessel(event);
    const category = event.category;
    if (group === 'strike_explosion') return category === 'strike' || category === 'explosion';
    if (group === 'shotdown_engaged') return category === 'shotdown' || category === 'engaged';
    return category === group;
  }

  // Everything a search can find in a record, in the reader's language and in the
  // register's English, with accents and case removed. Built once per language.
  const searchTexts = new Map();
  function searchText(event) {
    const key = `${lang}|${event.id}`;
    if (!searchTexts.has(key)) {
      const copy = pageCopyFor(event);
      searchTexts.set(key, window.DRONE_VIEW.fold([
        event.id, event.title, event.countries, event.location, event.status, event.circumstances,
        event.attribution, event.vehicle, copy.headline, copy.description,
        ...allCountriesOf(event).map(countryName), ...event.stages.map(categoryLabel),
        ...event.sources.flatMap(id => sources[id] ? [id, sources[id].publisher, sources[id].title, sources[id].audit] : [])
      ].filter(Boolean).join('\n')));
    }
    return searchTexts.get(key);
  }

  function matchesSearch(event, query) {
    return !query || window.DRONE_VIEW.matcher(query)(searchText(event));
  }

  const matchesCountries = event => !selectedCountries.size || allCountriesOf(event).some(country => selectedCountries.has(country));
  const matchesCategories = event => !selectedCategories.size || [...selectedCategories].some(group => matchesCategoryGroup(event, group));

  // A facet is one yes-or-no question about a record. Figures link to the records they
  // count through these, so the list always matches the number.
  const FACETS = {
    casualties: {label: () => t('charts.tile.casualties'), test: hasCasualties},
    unconfirmed: {label: () => t('facet.unconfirmed'), test: event => window.DRONE_STATS.droneUnconfirmed(event)},
    daily: {label: () => t('facet.daily'), test: event => window.DRONE_STATS.isDailyReport(event)},
    alerts: {label: () => t('facet.alerts'), test: event => window.DRONE_STATS.isCivilAlert(event)},
    'no-daily': {label: () => t('facet.noDaily'), test: event => !window.DRONE_STATS.isDailyReport(event)},
    rest: {label: () => t('facet.rest'), test: event => !window.DRONE_STATS.isDailyReport(event) && !window.DRONE_STATS.isCivilAlert(event) && !isMaritimeVessel(event)},
    ...Object.fromEntries(window.DRONE_STATS.STAGES.map(([stage]) => [`with-${stage}`, {
      label: () => t(`charts.stage.${stage}`), test: event => window.DRONE_STATS.includesStage(event, stage)
    }]))
  };
  const matchesFacets = event => [...selectedFacets].every(facet => FACETS[facet].test(event));

  // Chip counts leave out their own row, so each count says what clicking it would show.
  function filteredBy({countries = true, categories = true} = {}) {
    return events.filter(event =>
      (!countries || matchesCountries(event)) &&
      (!categories || matchesCategories(event)) &&
      matchesFacets(event) &&
      (!searchQuery || matchesSearch(event, searchQuery)));
  }

  function matchingEvents() {
    return filteredBy();
  }

  function clearFilters() {
    selectedCountries = new Set();
    selectedCategories = new Set();
    selectedFacets = new Set();
    searchQuery = '';
    $('feed-search').value = '';
    $('clear-search').hidden = true;
  }

  function intervalEvents() {
    return window.DRONE_REPLAY.intervalEvents(matchingEvents(), dayToDate(intervalStartDay), dayToDate(intervalEndDay));
  }

  function computeVisibleEvents() {
    const endCapDate = dayToDate(allMode ? intervalEndDay : Math.min(intervalEndDay, currentDay));
    return intervalEvents().filter(event => event.startDate <= endCapDate);
  }

  // Outcome and country chips. The two outcome presets split the register into
  // records where something hit, crashed or was shot down, and the rest.
  const CATEGORY_GROUPS = ['strike_explosion', 'shotdown_engaged', 'crash', 'flight', 'alert', 'recovery', 'disposal', 'maritime'];
  const OUTCOME_PRESETS = {
    impact: ['strike_explosion', 'shotdown_engaged', 'crash'],
    quiet: ['flight', 'alert', 'recovery', 'disposal']
  };
  const groupColor = group => ({strike_explosion: colors.strike, shotdown_engaged: colors.shotdown, maritime: '#b92517'})[group] || colors[group];
  const groupLabel = group => ({
    strike_explosion: t('legend.strikeExplosion'),
    shotdown_engaged: t('legend.shotdownEngaged'),
    maritime: t('revamp.chipShips')
  })[group] || categoryLabel(group);
  const sameSet = (set, list) => set.size === list.length && list.every(item => set.has(item));
  const flagOf = country => (COUNTRY_CODES[country] || '').replace(/./g, letter => String.fromCodePoint(127397 + letter.charCodeAt(0)));
  let countryOrder = [];

  function populateFilterDropdowns() {
    const countryTotals = new Map();
    events.forEach(event => {
      allCountriesOf(event).forEach(c => countryTotals.set(c, (countryTotals.get(c) || 0) + 1));
    });
    countryOrder = [...countryTotals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([country]) => country);
    const chip = (attrs, dot, label) => `<button type="button" class="filter-chip" ${attrs} aria-pressed="false">${dot}<span class="chip-label">${escape(label)}</span> <span class="chip-count"></span></button>`;
    $('outcome-presets').innerHTML = [
      ['all', t('revamp.outcomeAll')],
      ['impact', t('revamp.outcomeImpact')],
      ['quiet', t('revamp.outcomeQuiet')]
    ].map(([preset, label]) => `<button type="button" class="outcome-option" data-outcome="${preset}" aria-pressed="false"><span class="chip-label">${escape(label)}</span> <span class="chip-count"></span></button>`).join('');
    $('category-chips').innerHTML = CATEGORY_GROUPS.map(group =>
      chip(`data-category="${group}" style="--category:${groupColor(group)}"`, '<i aria-hidden="true"></i>', groupLabel(group))).join('');
    $('country-chips').innerHTML = chip('data-country=""', '', t('revamp.allCountriesChip')) +
      countryOrder.map(country => chip(`data-country="${escape(country)}"`, `<span class="chip-flag" aria-hidden="true">${flagOf(country)}</span>`, countryName(country))).join('');
    $('outcome-presets').title = t('revamp.outcomeImpactHint');
    if (isRecordingVideo) setIntervalControlsDisabled(true);
    updateFilterChips();
  }

  function updateFilterChips() {
    const start = dayToDate(intervalStartDay), end = dayToDate(intervalEndDay);
    const inInterval = list => window.DRONE_REPLAY.intervalEvents(list, start, end);
    const byCategory = inInterval(filteredBy({categories: false}));
    const byCountry = inInterval(filteredBy({countries: false}));
    const count = (element, n) => { element.querySelector('.chip-count').textContent = format.number.format(n); };
    document.querySelectorAll('#outcome-presets .outcome-option').forEach(option => {
      const preset = option.dataset.outcome;
      const groups = OUTCOME_PRESETS[preset];
      count(option, groups ? byCategory.filter(event => groups.some(group => matchesCategoryGroup(event, group))).length : byCategory.length);
      option.setAttribute('aria-pressed', String(groups ? sameSet(selectedCategories, groups) : !selectedCategories.size));
    });
    document.querySelectorAll('#category-chips .filter-chip').forEach(chip => {
      const group = chip.dataset.category;
      count(chip, byCategory.filter(event => matchesCategoryGroup(event, group)).length);
      chip.setAttribute('aria-pressed', String(selectedCategories.has(group)));
    });
    document.querySelectorAll('#country-chips .filter-chip').forEach(chip => {
      const country = chip.dataset.country;
      count(chip, country ? byCountry.filter(event => allCountriesOf(event).includes(country)).length : byCountry.length);
      chip.setAttribute('aria-pressed', String(country ? selectedCountries.has(country) : !selectedCountries.size));
    });
  }

  function toggleIn(set, value) {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  }

  // Render Rich Incident Cards with Headlines, Visible TL;DRs & Clickable News Chips
  function renderList() {
    // Note: currentDay is intentionally omitted from filterKey so same-day playback frames do not rebuild DOM
    const filterKey = [
      visibleEvents.map(e => e.id).join(','),
      lang
    ].join('|');

    if (renderedRecordKey !== filterKey) {
      if (!visibleEvents.length) {
        $('event-list').innerHTML = `<div class="empty-feed-state">${escape(t('revamp.emptyIncidents'))}</div>`;
      } else {
        let previousMonth = '';
        $('event-list').innerHTML = [...visibleEvents].reverse().map((event, idx) => {
          const month = event.startDate.slice(0, 7);
          let heading = '';
          if (month !== previousMonth) {
            previousMonth = month;
            heading = `<h2 class="event-month">${escape((`${format.monthLong.format(utcDate(event.startDate))} '${month.slice(2, 4)}`).toLocaleUpperCase(locale))}</h2>`;
          }
          const copy = pageCopyFor(event);
          const dayLabel = shortDate(event.startDate) + (window.DRONE_STATS.hasDateNote(event) ? ` · ${t('card.dateNotes')}` : '');
          const countryLabel = allCountriesOf(event).map(countryName).join(', ');
          const items = mediaFor(event);
          const hasVideo = items.some(item => playableVideo(item.video) || externalVideo(item.video));
          const badge = items.length ? `<span class="media-badge${hasVideo ? ' video' : ''}" title="${escape(t(hasVideo ? 'card.video' : 'card.photo'))}"><span class="sr-only">${escape(t(hasVideo ? 'card.video' : 'card.photo'))}</span></span>` : '';

          const candidatePill = event.recordClass === 'candidate'
            ? `<span class="candidate-pill">${escape(recordClassLabel(event.recordClass))}</span>`
            : '';
          const maritimePill = isMaritimeVessel(event)
            ? `<span class="maritime-badge">${escape(t('revamp.maritimeBadge'))}</span>`
            : '';
          const casualtyPill = hasCasualties(event)
            ? `<span class="casualty-badge">${escape(t('revamp.casualtyBadge'))}</span>`
            : '';

          // Cited news source chips directly on the card (compact publisher names)
          const sourceChips = event.sources.slice(0, 2).map(srcId => {
            const s = sources[srcId];
            if (!s || !/^https?:\/\//.test(s.url)) return '';
            const shortPub = s.publisher.split('/')[0].replace(/\s+via\s+.+/i, '').trim();
            return `<a class="source-chip" href="${escape(s.url)}" target="_blank" rel="noopener noreferrer" title="${escape(s.publisher + ': ' + s.title)}">📰 ${escape(shortPub)} ↗</a>`;
          }).filter(Boolean).join('');
          const extraSourcesCount = event.sources.length > 2 ? `<button type="button" class="source-more-chip" tabindex="-1" data-select-id="${event.id}" data-section="sources" title="${escape(t('detail.sources', {n: event.sources.length}))}">+${event.sources.length - 2}</button>` : '';
          const locality = event.normalizedLocality || event.title.split(/[·;,(]/)[0].trim();
          // Labels such as "Costinești beach" are English register text; a translated
          // headline already names the place, so only plain place names stay.
          const shortPlace = copy.lang === 'en' || !/(^|[\s/—–-])[a-z]{2,}/.test(locality) ? locality : '';

          // Apply content-visibility: auto only to below-the-fold cards (idx >= 8)
          const deferredClass = idx >= 8 ? ' deferred-card' : '';
          const isCurrent = !allMode && event.startDate === dayToDate(currentDay);
          const isSelected = selectedId === event.id;

          return `${heading}<article class="event-card${isCurrent ? ' current' : ''}${isSelected ? ' selected' : ''}${deferredClass}" id="card-${event.id}" data-id="${event.id}" data-date="${event.startDate}" style="--category:${colors[event.category]}">
            <button type="button" class="card-select-btn" data-select-id="${event.id}" aria-pressed="${isSelected}">
              <div class="card-top-row">
                <div class="card-badges">
                  <span class="cat-pill"><i aria-hidden="true"></i>${escape(categoryLabel(event.category))}</span>
                  ${maritimePill}${casualtyPill}${candidatePill}
                  <span class="card-date-place">${escape(dayLabel)} · ${escape(countryLabel)}${shortPlace ? ` · ${escape(shortPlace)}` : ''}</span>
                </div>
                <span class="card-id-group">${badge}${escape(event.id)}</span>
              </div>
              <h3 class="event-headline" lang="${copy.lang}">${escape(copy.headline)}</h3>
              <p class="card-tldr" lang="${copy.lang}"><span class="card-tldr-label">${escape(t('revamp.tldrBadge'))}</span>${escape(copy.description)}</p>
            </button>
            <div class="card-sources-row">
              <span class="card-sources-label">${escape(t('revamp.newsLabel', {n: event.sources.length}))}</span>
              ${sourceChips}${extraSourcesCount}
              <button type="button" class="card-open-briefing" tabindex="-1" data-select-id="${event.id}">${escape(t('revamp.briefingCta'))}</button>
            </div>
          </article>`;
        }).join('');
      }
      renderedRecordKey = filterKey;
    }

    $('visible-count').textContent = format.number.format(visibleEvents.length);
    $('mob-feed-count').textContent = format.number.format(visibleEvents.length);
  }

  // Render Dedicated News Articles & Sources Stream
  function renderNewsList() {
    // Collect unique cited sources across visibleEvents, ordered by most recent linked event
    const sourceEntries = [];
    const seenSources = new Map();
    [...visibleEvents].reverse().forEach(event => {
      event.sources.forEach(srcId => {
        const s = sources[srcId];
        if (!s || !/^https?:\/\//.test(s.url)) return;
        if (!seenSources.has(srcId)) {
          const entry = {source: s, events: [event], latestDate: event.startDate};
          seenSources.set(srcId, entry);
          sourceEntries.push(entry);
        } else {
          const entry = seenSources.get(srcId);
          if (!entry.events.some(e => e.id === event.id)) entry.events.push(event);
        }
      });
    });

    const formattedNewsCount = format.number.format(sourceEntries.length);
    $('news-count').textContent = formattedNewsCount;
    $('mob-news-count').textContent = formattedNewsCount;

    // Skip rebuilding hidden news cards until the News tab is active
    if (feedMode !== 'news') return;

    const newsKey = visibleEvents.map(e => e.id).join(',') + '|' + searchQuery + '|' + lang;
    if (renderedNewsKey === newsKey) return;
    renderedNewsKey = newsKey;

    if (!sourceEntries.length) {
      $('news-list').innerHTML = `<div class="empty-feed-state">${escape(t('revamp.emptyNews'))}</div>`;
      return;
    }

    $('news-list').innerHTML = sourceEntries.map(({source, events: linkedEvents}, idx) => {
      const auditText = (source.audit || '').replace(/\[([^\]]+)\]\[[^\]]+\]/g, '$1');
      const deferredClass = idx >= 8 ? ' deferred-card' : '';
      const eventPills = linkedEvents.map(ev => {
        const copy = pageCopyFor(ev);
        return `<button type="button" class="news-event-btn" data-jump-event="${ev.id}" style="--category:${colors[ev.category]}" title="${escape(copy.headline)}">
          <i aria-hidden="true"></i>
          <span>${escape(ev.id)} · ${escape(shortDate(ev.startDate))} · <span lang="en">${escape(ev.title)}</span></span>
        </button>`;
      }).join('');

      return `<article class="news-card${deferredClass}">
        <div class="news-card-head">
          <span class="news-publisher" lang="en">📰 ${escape(source.publisher)}</span>
          <span class="news-date">${[source.dateLabel, source.id].filter(Boolean).map(escape).join(' · ')}</span>
        </div>
        <a class="news-title-link" lang="en" href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${escape(source.title)} ↗</a>
        ${auditText ? `<p class="news-audit-tldr"><span class="card-tldr-label">${escape(t('revamp.auditBadge'))}</span><span lang="en">${escape(auditText)}</span></p>` : ''}
        <div class="news-linked-events">
          <span class="card-sources-label">${escape(t('revamp.mappedIncident'))}</span>
          ${eventPills}
        </div>
      </article>`;
    }).join('');
  }

  function renderMarkers() {
    const visibleIds = new Set(visibleEvents.map(event => event.id));
    const arrivals = new Set();
    events.forEach(event => markers.get(event.id).forEach(marker => {
      if (visibleIds.has(event.id)) {
        if (!eventLayer.hasLayer(marker)) {
          eventLayer.addLayer(marker);
          arrivals.add(event);
        }
      } else if (eventLayer.hasLayer(marker)) {
        eventLayer.removeLayer(marker);
      }
    }));
    refreshSelection();
    if (playing) revealEvents([...arrivals]);
    else numberStacks();
  }

  // Records whose dots cover each other form one group: the top dot carries their
  // number, and a click on any of them lists them all. Replay shows the plain dots.
  const STACK_PIXELS = 11;
  const stackOf = new Map();
  function numberStacks() {
    if (playing) return;
    const points = [];
    visibleEvents.forEach(event => markers.get(event.id).forEach(marker => {
      const element = marker.getElement()?.querySelector('.marker-point');
      if (!element) return;
      delete element.dataset.stack;
      const {x, y} = map.latLngToLayerPoint(marker.getLatLng());
      points.push({x, y, id: event.id, marker, element});
    }));
    // Leaflet draws the markers further south on top.
    points.sort((a, b) => a.y - b.y);
    stackOf.clear();
    for (const {top, points: members, ids} of window.DRONE_VIEW.clusters(points, STACK_PIXELS)) {
      if (ids.length > 1) top.element.dataset.stack = format.number.format(ids.length);
      members.forEach(point => stackOf.set(point.marker, ids));
    }
  }
  map.on('zoomend', numberStacks);

  function openMarker(id, marker) {
    if (pickingPlace) { choosePlace(marker.getLatLng()); return; }
    const ids = playing ? [id] : stackOf.get(marker) || [id];
    if (ids.length > 1) openStack(ids);
    else selectEvent(id, false);
  }

  function refreshSelection() {
    const activeDate = dayToDate(currentDay);
    document.querySelectorAll('.event-card').forEach(card => {
      const isSelected = card.dataset.id === selectedId;
      const isCurrent = !allMode && card.dataset.date === activeDate;
      card.classList.toggle('selected', isSelected);
      card.classList.toggle('current', isCurrent);
      card.querySelector('.card-select-btn')?.setAttribute('aria-pressed', String(isSelected));
    });
    visibleEvents.forEach(event => markers.get(event.id).forEach(marker => {
      const element = marker.getElement();
      element?.classList.toggle('selected', event.id === selectedId);
      element?.classList.toggle('today', !allMode && event.startDate === activeDate);
      marker.setZIndexOffset(event.id === selectedId ? 1000 : 0);
    }));
  }

  // Sources that repeat one official statement stand together, so thirteen links do
  // not read as thirteen confirmations. The groups are curated (source-groups.json).
  function groupedSources(event) {
    const groups = window.DRONE_DATA.sourceGroups?.[event.id] || [];
    if (!groups.length) return sourceLinks(event.sources);
    const grouped = new Set(groups.flatMap(group => group.sources));
    const rest = event.sources.filter(id => !grouped.has(id));
    return groups.map(group => `<div class="source-group">
        <p><strong>${escape(t('groups.title', {n: group.sources.length}))}</strong> <span lang="en">${escape(group.statement)}</span></p>
        ${sourceLinks(group.original ? [group.original, ...group.sources.filter(id => id !== group.original)] : group.sources)}
      </div>`).join('') + `<p class="source-group-note">${escape(t('groups.note'))}</p>${rest.length ? `<h4 class="source-group-rest">${escape(t('groups.others'))}</h4>${sourceLinks(rest)}` : ''}`;
  }

  function sourceLinks(ids) {
    return ids.map(id => {
      const s = sources[id];
      if (!s || !/^https?:\/\//.test(s.url)) return '';
      const cleanAudit = (s.audit || '').replace(/\[([^\]]+)\]\[[^\]]+\]/g, '$1');
      return `<a class="source-link" href="${escape(s.url)}" target="_blank" rel="noopener noreferrer">
        <strong><span lang="en">📰 ${escape(s.publisher)} (${escape(id)})</span><span>${escape(t('revamp.openArticle'))}</span></strong>
        <span lang="en">${escape(s.title)}</span>
        <small><strong>${escape(t('revamp.sourceAuditLabel'))}</strong> <span lang="en">${s.dateLabel ? escape(s.dateLabel) + ' — ' : ''}${escape(cleanAudit)}</span></small>
      </a>`;
    }).join('');
  }

  const DETAIL_FIELDS = ['dateLabel','recordType','endDate','dateBasis','location','categories','circumstances','vehicle','attribution','impact','response','uncertainty','route','payload','deduplication','provenance'];
  function fieldsHTML(event) {
    return DETAIL_FIELDS.filter(key => event[key]).map(key => `<dt>${escape(t(`field.${key}`))}</dt><dd lang="en">${escape(event[key])}</dd>`).join('');
  }

  function outcomeTags(event) {
    return `<div class="outcome-tags" aria-label="${escape(t('detail.stagesAria'))}">${event.stages.map((stage, index) => `<span style="--category:${colors[stage]}"${index === 0 ? ` title="${escape(t('detail.mapColorTitle'))}"` : ''}><i aria-hidden="true"></i>${escape(categoryLabel(stage))}${index === 0 ? ` · ${escape(t('detail.mapColor'))}` : ''}</span>`).join('')}</div>${event.classificationNote ? `<p class="classification-note" lang="en">${escape(event.classificationNote)}</p>` : ''}`;
  }

  // Payload wording that only says nothing is known, which needs no line of its own.
  const EMPTY_PAYLOAD = /^(not (reported|established|specified|stated)|unknown|unspecified|none reported)\.?$/i;

  // Redesigned Incident Briefing Panel: TL;DR Executive Summary & News Brought Forth!
  function renderDetail(event) {
    const copy = pageCopyFor(event);
    const isRegional = event.positions.some(p => p.precision === 'region');
    const geoNote = [t(isRegional ? 'detail.geoRegion' : 'detail.geoLocal'), event.positions.length > 1 ? t('detail.geoTwoAnchors') : '', event.id === 'E058' ? t('detail.geoE058') : ''].filter(Boolean).join(' ');
    const summaryParagraphs = copy.summary.map(p => `<p lang="${copy.lang}">${escape(p)}</p>`).join('');
    const candidateBadge = event.recordClass === 'candidate'
      ? `<span class="candidate-pill">${escape(recordClassLabel(event.recordClass))}</span>`
      : '';
    const maritimeBadge = isMaritimeVessel(event)
      ? `<span class="maritime-badge">${escape(t('revamp.maritimeBadge'))}</span>`
      : '';
    const casualtyBadge = hasCasualties(event)
      ? `<span class="casualty-badge">${escape(t('revamp.casualtyBadge'))}</span>`
      : '';

    $('detail').innerHTML = `
      <div class="detail-head" style="--category:${colors[event.category]}">
        ${listPanel ? `<button type="button" class="back-to-list" data-back-to-list>← ${escape(t('stack.back'))}</button>` : ''}
        <p class="eyebrow">
          <span class="cat-pill" style="--category:${colors[event.category]}"><i aria-hidden="true"></i>${escape(categoryLabel(event.category))}</span>
          ${maritimeBadge}${casualtyBadge}${candidateBadge}
          <span>${escape(event.id)} · ${escape(shortDateYear(event.startDate))} · <span lang="en">${escape(event.countries)}</span></span>
        </p>
        <button class="close-detail" type="button" aria-label="${escape(t('detail.close'))}">×</button>
        <h2 lang="${copy.lang}">${escape(copy.headline)}</h2>
        <div class="detail-head-actions">
          <div class="detail-status" lang="en">${escape(event.status)}</div>
          <button class="detail-jump detail-share" type="button">${escape(t('record.share'))}</button>
          <button class="detail-jump" type="button" data-section="sources">${escape(t('detail.sources', {n: event.sources.length}))} ↓</button>
          ${event.page ? `<a class="detail-page" href="${escape(event.page)}">${escape(t('detail.page'))} →</a>` : ''}
        </div>
      </div>
      <div class="detail-scroll">
        <!-- 1. Prominent Executive TL;DR Summary -->
        <section class="tldr-briefing-box" aria-label="${escape(t('revamp.detailTldrAria'))}">
          <div class="tldr-briefing-head">
            <span class="tldr-badge">${escape(t('revamp.detailTldrBadge'))}</span>
            <span style="font-size:0.72rem;color:var(--muted)" lang="en">${escape(event.title)}</span>
          </div>
          <div class="tldr-paragraphs">${summaryParagraphs}</div>
        </section>

        ${lang !== 'en' ? `<p class="language-note">${escape(t('detail.originalLanguage'))}</p>` : ''}

        <!-- 2. Structured 2x2 Key Facts At-A-Glance -->
        <section class="key-facts-grid" aria-label="${escape(t('detail.record'))}">
          <div class="key-fact-card">
            <strong>${escape(t('field.circumstances'))}</strong>
            <span lang="en">${escape(event.circumstances)}</span>
          </div>
          <div class="key-fact-card">
            <strong>${escape(t('field.vehicle'))}</strong>
            <span lang="en">${escape(event.vehicle)}</span>
            ${event.payload && !EMPTY_PAYLOAD.test(event.payload.trim()) ? `<small>${escape(t('field.payload'))}: <span lang="en">${escape(event.payload)}</span></small>` : ''}
          </div>
          <div class="key-fact-card">
            <strong>${escape(t('field.impact'))}</strong>
            <span lang="en">${escape(event.impact || t('revamp.noneReported'))}</span>
          </div>
          <div class="key-fact-card">
            <strong>${escape(t('field.response'))}</strong>
            <span lang="en">${escape(event.response || t('revamp.notSpecified'))}</span>
          </div>
        </section>

        <!-- 3. Attribution & Uncertainty Shown Up Front (Never Footnoted) -->
        <section class="uncertainty-callout" aria-label="${escape(t('field.uncertainty'))}">
          <div><strong>${escape(t('field.attribution'))}</strong> ${event.attribution ? `<span lang="en">${escape(event.attribution)}</span>` : escape(t('revamp.unresolved'))}</div>
          ${event.uncertainty ? `<div><strong>${escape(t('field.uncertainty'))}</strong> <span lang="en">${escape(event.uncertainty)}</span></div>` : ''}
        </section>

        <!-- 4. Media & Cited News Articles -->
        <div class="detail-media"></div>
        <section class="detail-sources">
          <h3 tabindex="-1">📰 ${escape(t('detail.sources', {n: event.sources.length}))}</h3>
          ${groupedSources(event)}
        </section>

        <p class="record-history" hidden></p>

        <!-- 5. Native <details> Disclosure for Full Register Audit Fields (Searchable via Find-in-Page) -->
        <section class="detail-record">
          ${outcomeTags(event)}
          <details class="raw-record-details">
            <summary>${escape(t('detail.record'))} · ${escape(t('about.positionsTitle'))} (${escape(event.id)})</summary>
            <p class="position-note">${escape(geoNote)}${event.positionNote ? ` <span lang="en">${escape(event.positionNote)}</span>` : ''}</p>
            <dl>${fieldsHTML(event)}</dl>
          </details>
        </section>
      </div>`;

    $('detail').querySelector('.close-detail').addEventListener('click', dismissDetail);
    $('detail').querySelector('.detail-share').addEventListener('click', () => openRecordCard(event));
    $('detail').querySelector('.detail-jump').addEventListener('click', showDetailSources);
    renderMedia(event);
    renderRecordHistory();
  }

  // ---- What changed ------------------------------------------------------------------
  // changes.json is written from the git history when the site deploys. Without it (a
  // local copy, an offline reader) the notes below simply do not appear.
  let changes = null, changesAfter = '';
  async function loadChanges() {
    try {
      const response = await fetch('changes.json', {cache: 'no-cache'});
      const data = response.ok ? await response.json() : null;
      if (!window.DRONE_CHANGES.valid(data)) return;
      let stored = null;
      try { stored = localStorage.getItem('drone-events-updates'); } catch { /* Private window. */ }
      const visit = window.DRONE_CHANGES.visit(stored, data.updates[0].at, Date.now());
      try { localStorage.setItem('drone-events-updates', visit.store); } catch { /* Private window. */ }
      changes = data;
      changesAfter = visit.after;
      renderUpdatesStrip();
      renderRecordHistory();
    } catch { /* No list of changes, no notes about them. */ }
  }

  function renderUpdatesStrip() {
    if (!changes) return;
    const {count, byDay} = window.DRONE_CHANGES;
    const list = ({added, changed, withdrawn}) => [added && t('updates.nAdded', {n: added}), changed && t('updates.nChanged', {n: changed}),
      withdrawn && t('updates.nWithdrawn', {n: withdrawn})].filter(Boolean).join(' · ');
    const since = changesAfter ? list(count(changes.updates, changesAfter)) : '';
    // Everything published on the last day, for a first visit and when nothing is new.
    const day = changes.updates[0].day, rows = byDay(changes.updates)[0].rows;
    const last = {added: rows.filter(row => row.kind === 'new').length, changed: rows.filter(row => row.kind === 'changed').length, withdrawn: rows.filter(row => row.kind === 'withdrawn').length};
    const strip = $('updates-strip');
    strip.textContent = since ? t('updates.sinceVisit', {list: since}) : t('updates.latest', {date: shortDate(day), list: list(last)});
    strip.classList.toggle('fresh', Boolean(since));
    strip.hidden = false;
  }

  function renderRecordHistory() {
    const line = $('detail').querySelector('.record-history');
    if (!line || !changes || !selectedId) return;
    const {added, changed} = window.DRONE_CHANGES.ofRecord(changes.updates, selectedId);
    const parts = [added ? t('updates.recordAdded', {date: shortDateYear(added)}) : '',
      changed.length ? t('updates.recordChanged', {list: changed.slice(0, 5).map(({day}) => day.slice(0, 4) === cutoff.slice(0, 4) ? shortDate(day) : shortDateYear(day)).join(', ') + (changed.length > 5 ? ', …' : '')}) : ''].filter(Boolean);
    line.textContent = parts.join(' · ');
    line.hidden = !parts.length;
  }

  function showDetailSources() {
    const heading = $('detail').querySelector('.detail-sources h3');
    heading?.scrollIntoView({block: 'start', behavior: reducedMotion ? 'auto' : 'smooth'});
    heading?.focus({preventScroll: true});
  }

  const slugOf = event => event.page?.split('/')[1] || '';
  function setRecordHash(event) { setHash(event ? slugOf(event) : ''); }
  // Opening a record or the charts adds one step to the browser's history, so Back
  // closes it instead of leaving the site. Moving from one record to the next reuses
  // that step; closing without Back clears it.
  function setHash(slug) {
    const hash = slug ? `#${slug}` : '';
    if (location.hash === hash) return;
    const url = `${location.pathname}${location.search}${hash}`;
    if (!hash) history.replaceState(null, '', url);
    else if (history.state?.panel || !startupDone) history.replaceState(history.state, '', url);
    else history.pushState({panel: true}, '', url);
  }
  let startupDone = false;
  // A record that was later excluded keeps its page, with the reason and sources.
  const excludedFromHash = () => excluded.find(record => record.page.split('/')[1] === location.hash.slice(1));
  const areaFromHash = () => AREAS.find(area => area.id === location.hash.slice(1));
  function eventFromHash() {
    let slug = '';
    try {
      slug = decodeURIComponent(location.hash.slice(1));
    } catch {
      slug = location.hash.slice(1);
    }
    return slug ? events.find(event => slugOf(event) === slug) : null;
  }

  function mobileHomeView() {
    const key = 'drone-events-mobile-map-seen';
    try {
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, '1');
        return 'map';
      }
    } catch { /* Use Incidents when the browser cannot remember a visit. */ }
    return 'feed';
  }

  function syncMobileTabs() {
    const workspace = document.querySelector('.workspace');
    const view = workspace.dataset.mobileView;
    const isIncidents = view === 'feed' && feedMode === 'incidents';
    const isNews = view === 'feed' && feedMode === 'news';
    const isMap = view === 'map';
    $('mob-tab-feed').classList.toggle('active', isIncidents);
    $('mob-tab-feed').setAttribute('aria-pressed', String(isIncidents));
    $('mob-tab-news').classList.toggle('active', isNews);
    $('mob-tab-news').setAttribute('aria-pressed', String(isNews));
    $('mob-tab-map').classList.toggle('active', isMap);
    $('mob-tab-map').setAttribute('aria-pressed', String(isMap));
  }

  function setMobileView(view, targetFeedMode) {
    const workspace = document.querySelector('.workspace');
    workspace.dataset.mobileView = view;
    if (targetFeedMode) setFeedMode(targetFeedMode);
    syncMobileTabs();
    if (view === 'map') {
      map.invalidateSize({animate: false});
      if (pendingMapFit && !selectedId && !openAreaId) fitEvents();
      requestAnimationFrame(() => {
        map.invalidateSize({animate: false});
      });
    }
  }

  // On phones the map and the feed share the screen. Opening a record shows the map
  // and moves the studio out of its way; closing it returns to where it was opened.
  let panelReturn = null;
  function makeRoomForPanel() {
    if (window.innerWidth > 860) {
      // The briefing sits above the open studio; on a short screen nothing would be left of it.
      if (studioOpen && $('map').clientHeight - $('timeline-drawer').offsetHeight < 360) setStudioOpen(false);
      return;
    }
    const workspace = document.querySelector('.workspace');
    if ($('detail').hidden) panelReturn = workspace.dataset.mobileView === 'feed' ? feedMode : null;
    if (studioOpen) setStudioOpen(false);
    setMobileView('map');
  }

  function selectEvent(id, focusMap = true, section = '', fromList = false) {
    const event = events.find(e => e.id === id);
    if (!event) return;
    pause();
    if (!fromList) leaveListPanel();
    // Ensure event is within visible interval/filters if user explicitly selected it
    if (!visibleEvents.some(e => e.id === id)) {
      // A record hidden only by the dates or the playhead keeps the reader's filters.
      const list = listPanel;
      if (!matchingEvents().some(e => e.id === id)) clearFilters();
      const evDay = dayOf(event.startDate);
      if (evDay < intervalStartDay) intervalStartDay = evDay;
      if (evDay > intervalEndDay) intervalEndDay = evDay;
      if (allMode) currentDay = playbackDay = intervalEndDay;
      else if (currentDay < evDay) currentDay = playbackDay = evDay;
      syncIntervalInputs();
      render();
      listPanel = list;
    }
    selectedId = id;
    openAreaId = null;
    setRecordHash(event);
    returnFocus = document.activeElement;
    makeRoomForPanel();
    showDetailPanel();
    renderDetail(event);
    refreshSelection();
    const card = $(`card-${id}`);
    if (card) scrollListTo(card, reducedMotion ? 'auto' : 'smooth');
    if (focusMap) {
      const position = event.positions[0];
      focusBesidePanel([position.lat, position.lng], position.precision === 'region' ? 6.5 : 9);
    }
    if (section === 'sources') showDetailSources();
    else $('detail').querySelector('.close-detail').focus({preventScroll:true});
    const openedCopy = pageCopyFor(event);
    $('announcer').textContent = t('detail.opened', {id:event.id, title:openedCopy.headline, status:openedCopy.lang === 'en' ? event.status : openedCopy.description});
  }

  function focusBesidePanel(point, zoom) {
    // Centre the place in the part of the map the briefing leaves free.
    const offset = window.innerWidth > 860 ? $('detail').offsetWidth / 2 : 0;
    map.setView(map.unproject(map.project(point, zoom).add([offset, 0]), zoom), zoom, {animate: !reducedMotion});
  }

  function showDetailPanel() {
    $('detail').hidden = false;
    document.querySelector('.map-stage').classList.add('detail-open');
  }

  function openArea(area, focusMap = true) {
    pause();
    selectedId = null;
    refreshSelection();
    returnFocus = document.activeElement;
    makeRoomForPanel();
    showDetailPanel();
    renderArea(area);
    setHash(area.id);
    if (focusMap) focusBesidePanel([area.lat, area.lng], 7);
    $('detail').querySelector('.close-detail').focus({preventScroll:true});
    $('announcer').textContent = `${t('area.eyebrow')}: ${area.name}`;
  }

  function renderArea(area) {
    openAreaId = area.id;
    const records = events.filter(event => area.match.test(event.location));
    const where = location => { const [first, ...rest] = location.split(';'); return `<strong>${escape(first)}</strong>${rest.length ? escape(';' + rest.join(';')) : ''}`; };
    $('detail').innerHTML = `<div class="detail-head area-head"><p class="eyebrow">${escape(t('area.eyebrow'))}</p><button class="close-detail" type="button" aria-label="${escape(t('detail.close'))}">×</button><h2>${escape(area.name)}</h2><p class="area-intro" style="margin-top:6px">${escape(t(area.text))}</p></div><div class="detail-scroll"><h3 class="area-records-title">${escape(t('area.records',{n:records.length}))}</h3>${records.map(event => `<button class="area-record" type="button" data-id="${event.id}" style="--category:${colors[event.category]}"><div class="card-top-row"><span class="card-date-place">${escape(shortDateYear(event.startDate))} · ${escape(categoryLabel(event.category))}</span><span class="card-id-group">${event.id}</span></div><div class="event-headline" lang="${pageCopyFor(event).lang}" style="margin:4px 0">${escape(pageCopyFor(event).headline)}</div><span class="area-where" lang="en">${where(event.location)}</span></button>`).join('')}<p class="position-note">${escape(t('area.note'))}</p></div>`;
    $('detail').querySelector('.close-detail').addEventListener('click', dismissDetail);
    $('detail').querySelectorAll('.area-record').forEach(button => button.addEventListener('click', () => selectEvent(button.dataset.id)));
  }

  const recordRow = event => {
    const copy = pageCopyFor(event);
    return `<button class="area-record" type="button" data-id="${event.id}" style="--category:${colors[event.category]}"><div class="card-top-row"><span class="card-date-place">${escape(shortDateYear(event.startDate))} · ${escape(categoryLabel(event.category))}${event.recordClass === 'candidate' ? ` · ${escape(recordClassLabel(event.recordClass))}` : ''}</span><span class="card-id-group">${event.id}</span></div><div class="event-headline" lang="${copy.lang}">${escape(copy.headline)}</div></button>`;
  };
  // "12 flights · 3 crashes", in the order of the map key.
  function outcomeCounts(list) {
    const groups = CATEGORY_GROUPS.filter(group => group !== 'maritime')
      .map(group => [group, list.filter(event => matchesCategoryGroup(event, group)).length]).filter(([, n]) => n);
    return `<ul class="outcome-counts">${groups.map(([group, n]) => `<li style="--category:${groupColor(group)}"><i aria-hidden="true"></i>${escape(groupLabel(group))} <strong>${format.number.format(n)}</strong></li>`).join('')}</ul>`;
  }

  // The list a record was opened from, so its briefing can lead back to it.
  let listPanel = null;
  function leaveListPanel() {
    listPanel = null;
    clearNearCircle();
  }

  function openListPanel(panel) {
    pause();
    selectedId = null;
    openAreaId = null;
    listPanel = panel;
    // One history step for whatever the panel shows, so Back closes it.
    const url = `${location.pathname}${location.search}`;
    if (history.state?.panel) history.replaceState(history.state, '', url);
    else history.pushState({panel: true}, '', url);
    refreshSelection();
    if ($('detail').hidden) returnFocus = document.activeElement;
    makeRoomForPanel();
    showDetailPanel();
    renderListPanel();
    $('detail').querySelector('.close-detail').focus({preventScroll: true});
  }

  function renderListPanel() {
    const {title, body} = listPanel.render();
    $('detail').innerHTML = `<div class="detail-head area-head"><p class="eyebrow">${escape(t(listPanel.eyebrow))}</p><button class="close-detail" type="button" aria-label="${escape(t('detail.close'))}">×</button><h2>${escape(title)}</h2></div><div class="detail-scroll">${body}</div>`;
    $('detail').querySelector('.close-detail').addEventListener('click', dismissDetail);
    $('detail').querySelectorAll('.area-record').forEach(button => button.addEventListener('click', () => selectEvent(button.dataset.id, false, '', true)));
    $('announcer').textContent = title;
  }

  function openStack(ids) {
    const list = ids.map(id => events.find(event => event.id === id)).sort((x, y) => y.startDate.localeCompare(x.startDate) || y.id.localeCompare(x.id));
    openListPanel({eyebrow: 'stack.eyebrow', render: () => ({
      title: t('stack.title', {n: list.length}),
      body: `<p class="area-intro">${escape(t('stack.note'))}</p>${outcomeCounts(list)}<div class="area-list">${list.map(recordRow).join('')}</div>`
    })});
  }

  // ---- Near a place ---------------------------------------------------------------
  // What the register holds around the reader, or around a point they tap. The
  // position is not stored, put in the address or sent anywhere; only the map tiles
  // around it are requested, as for any other view.
  const NEAR_RADII = [25, 50, 100];
  let near = {place: null, km: 50};
  let positionRequest = 0;
  let nearCircle = null;
  let pickingPlace = false;
  function clearNearCircle() { nearCircle?.remove(); nearCircle = null; }

  function openNear() {
    clearNearCircle();
    near.place = null;
    openListPanel({eyebrow: 'near.eyebrow', render: renderNear});
  }

  function renderNear(message = '') {
    const chooser = `<div class="near-choose">
        <button type="button" class="near-btn primary" data-near="locate">${escape(t('near.locate'))}</button>
        <button type="button" class="near-btn" data-near="pick">${escape(t('near.pick'))}</button>
      </div>`;
    const privacy = `<p class="near-privacy">${escape(t('near.privacy'))}</p>`;
    const notice = `<p class="near-notice"><strong>${escape(t('charts.dataTo', {date: longDate(cutoff)}))}</strong> ${escape(t('near.notice'))}</p>`;
    if (!near.place) return {title: t('near.title'), body: `${notice}${message ? `<p class="near-message" role="alert">${escape(message)}</p>` : ''}<p class="area-intro">${escape(t('near.intro'))}</p>${chooser}${privacy}`};
    const list = window.DRONE_VIEW.nearby(events, near.place, near.km);
    const regional = list.filter(event => event.positions.every(position => position.precision === 'region')).length;
    const radii = `<div class="near-radii" role="group" aria-label="${escape(t('near.radius'))}">${NEAR_RADII.map(km => `<button type="button" class="filter-chip" data-km="${km}" aria-pressed="${km === near.km}">${escape(format.km.format(km))}</button>`).join('')}</div>`;
    return {title: t('near.result', {n: list.length, km: format.km.format(near.km)}), body: `${notice}${radii}
      ${list.length ? `${outcomeCounts(list)}<p class="area-intro">${escape(t('near.latest', {date: longDate(list[0].startDate)}))} ${regional ? escape(t('near.regional', {n: regional})) : ''}</p><div class="area-list">${list.map(recordRow).join('')}</div>` : `<p class="area-intro">${escape(t('near.none'))}</p>`}
      ${chooser}${privacy}`};
  }

  function showNear(place) {
    near.place = place;
    clearNearCircle();
    // The list covers the whole register, so the map has to show all of it too.
    if (filterLabels().length || !isFullInterval() || !allMode) showAll();
    nearCircle = L.circle([place.lat, place.lng], {radius: near.km * 1000, color: '#112228', weight: 1.5, dashArray: '5 6', fillColor: '#1e827b', fillOpacity: 0.08, interactive: false}).addTo(map);
    openListPanel({eyebrow: 'near.eyebrow', render: renderNear});
    const wide = window.innerWidth > 860;
    map.fitBounds(nearCircle.getBounds(), {paddingTopLeft: [30, 60], paddingBottomRight: [wide ? $('detail').offsetWidth + 40 : 30, 40], maxZoom: 11, animate: !reducedMotion});
  }

  function nearMessage(key) {
    $('detail').querySelector('.detail-scroll').innerHTML = renderNear(t(key)).body;
  }

  function locateReader() {
    if (!navigator.geolocation) { nearMessage('near.unavailable'); return; }
    // The position can take a while. By then the reader may have closed the panel,
    // opened a record from it or started again.
    const request = ++positionRequest, panel = listPanel;
    const waiting = () => request === positionRequest && listPanel === panel && !selectedId;
    const button = $('detail').querySelector('[data-near="locate"]');
    button.disabled = true;
    button.textContent = t('near.locating');
    navigator.geolocation.getCurrentPosition(
      ({coords}) => { if (waiting()) showNear({lat: coords.latitude, lng: coords.longitude}); },
      () => { if (waiting()) { near.place = null; renderListPanel(); nearMessage('near.unavailable'); } },
      {timeout: 15000, maximumAge: 300000}
    );
  }

  function pickPlace(on) {
    pickingPlace = on;
    document.querySelector('.map-stage').classList.toggle('picking', on);
    $('pick-hint').hidden = !on;
    if (!on) return;
    dismissDetail();
    if (window.innerWidth <= 860) setMobileView('map');
    $('pick-cancel').focus({preventScroll: true});
  }

  $('detail').addEventListener('click', event => {
    const action = event.target.closest('[data-near]')?.dataset.near;
    if (action === 'locate') locateReader();
    else if (action === 'pick') pickPlace(true);
    const km = Number(event.target.closest('[data-km]')?.dataset.km);
    if (km) { near.km = km; showNear(near.place); }
    if (event.target.closest('[data-back-to-list]') && listPanel) openListPanel(listPanel);
  });
  function choosePlace({lat, lng}) {
    pickPlace(false);
    showNear({lat, lng});
  }
  map.on('click', event => { if (pickingPlace) choosePlace(event.latlng); });

  function closeDetail(restoreFocus = false) {
    const closedId = selectedId;
    leaveListPanel();
    // Only this panel's own address goes; "#stats" may be open above it.
    const own = selectedId ? slugOf(events.find(event => event.id === selectedId)) : openAreaId;
    $('detail').hidden = true;
    document.querySelector('.map-stage').classList.remove('detail-open');
    $('detail').replaceChildren();
    selectedId = null;
    openAreaId = null;
    if (own && location.hash === `#${own}`) setRecordHash(null);
    refreshSelection();
    if (!restoreFocus) { panelReturn = null; return; }
    if (panelReturn) {
      setMobileView('feed', panelReturn);
      panelReturn = null;
      if ($(`card-${closedId}`)) scrollListTo($(`card-${closedId}`), 'auto');
    }
    if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
  }

  // The reader closed the panel: take back the history step that opening it added,
  // so the next Back leaves the page as expected.
  function dismissDetail() {
    const added = history.state?.panel;
    const url = `${location.pathname}${location.search}`;
    if (added) history.replaceState({panel: true}, '', url);
    closeDetail(true);
    if (added) stepBack();
  }

  // Go back over a step the interface added itself. Filters changed since then are the
  // reader's, so they carry over to the earlier entry instead of being undone.
  let keepView = false;
  function stepBack() {
    keepView = true;
    history.back();
  }

  function scrollListTo(card, behavior) {
    const scroller = $('feed-scroll');
    const top = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 36;
    scroller.scrollTo({top, behavior});
  }

  // Monthly bars & rolling 90-day trend comparison
    const breakdown = window.DRONE_TREND.ninetyDayBreakdown(events, cutoff);
  const months = breakdown.months.map(item => item.month);
  const monthTotals = breakdown.months.map(item => item.total);
  const maxMonthTotal = Math.max(1, ...monthTotals);
  const comparison = window.DRONE_TREND.rollingComparison(events, cutoff);
  const {recentTotal, previousTotal, change, hasComparison} = comparison;
  const trendGroup = date => window.DRONE_TREND.windowForDate(date, comparison);
  const monthStart = index => utcDate(`${months[index]}-01`);
  const monthEnd = index => new Date(Date.UTC(monthStart(index).getUTCFullYear(), monthStart(index).getUTCMonth() + 1, 0));
  const formatRange = (from, to) => {
    const formatter = from.getUTCFullYear() === to.getUTCFullYear() ? format.short : format.shortYear;
    return formatter.formatRange ? formatter.formatRange(from, to) : `${formatter.format(from)} – ${formatter.format(to)}`;
  };

  function renderTrend() {
    document.querySelector('.trend-figure').hidden = !hasComparison;
    $('trend-compare').hidden = !hasComparison;
    const formattedDelta = change === null ? '—' : format.delta.format(change);
    $('trend-delta').textContent = formattedDelta;
    $('trend-delta').classList.toggle('up', change > 0);
    $('trend-delta').classList.toggle('down', change < 0);
    $('trend-pill-delta').textContent = `${change > 0 ? '▲ ' : change < 0 ? '▼ ' : ''}${formattedDelta}`;
    $('mobile-trend-delta').textContent = `${change > 0 ? '▲' : change < 0 ? '▼' : ''}${formattedDelta}`;

    // Render miniature monthly spark-bars in the topbar pill
    $('mini-spark').innerHTML = monthTotals.map((total, i) => {
      const m = months[i];
      const isRecent = events.some(e => e.startDate.startsWith(m) && trendGroup(e.startDate) === 'recent');
      const h = Math.max(2, Math.round((total / maxMonthTotal) * 14));
      return `<i class="${isRecent ? 'recent' : ''}" style="height:${h}px"></i>`;
    }).join('');

    $('trend-compare').textContent = t('trend.compare', {
      recent: recentTotal,
      previous: previousTotal,
      recentRange: formatRange(utcDate(comparison.recentStart), utcDate(comparison.recentEnd)),
      previousRange: formatRange(utcDate(comparison.previousStart), utcDate(comparison.previousEnd))
    });
    renderTrendParts();
    const partialMonth = cutoff !== monthEnd(months.length - 1).toISOString().slice(0, 10);
    const monthLabel = index => format.monthYear.format(monthStart(index));
    const partialNote = t('trend.partialNote', {month: monthLabel(months.length - 1), date: shortDate(cutoff)});
    $('trend-partial').hidden = !partialMonth;
    $('trend-partial').textContent = partialNote;
    const columnMonths = months.map(month => shortMonth(month));
    $('trend-chart').style.setProperty('--months', months.length);
    const blockRange = block => formatRange(utcDate(block.start), utcDate(block.end));
    const monthDescription = i => {
      const total = t('trend.column', {month: monthLabel(i), n: monthTotals[i]});
      const segments = breakdown.blocks.map((block, j) => `${blockRange(block)}: ${format.number.format(breakdown.months[i].counts[j])}`);
      return `${total} (${segments.join('; ')})`;
    };
    $('trend-chart').setAttribute('aria-label', t('trend.chartLabel', {list: months.map((_, i) => monthDescription(i)).join('. ')}) + (partialMonth ? `. ${partialNote}` : ''));
    $('trend-chart').innerHTML = `<div class="trend-columns" aria-hidden="true">${months.map((month, i) => {
      const partial = partialMonth && i === months.length - 1;
      const title = monthDescription(i) + (partial ? ` (${t('trend.partial', {date: shortDate(cutoff)})})` : '');
      const recent = breakdown.months[i].counts.at(-1) > 0;
      const fills = breakdown.blocks.map((block, j) => {
        const n = breakdown.months[i].counts[j];
        return n ? `<span class="trend-fill" data-age="${block.age}" style="height:${n / monthTotals[i] * 100}%"></span>` : '';
      }).join('');
      return `<div class="trend-column${recent ? ' recent' : ''}${partial ? ' partial' : ''}" title="${escape(title)}"><span class="trend-value">${format.number.format(monthTotals[i])}</span><span class="trend-bar" style="--h:${monthTotals[i] / maxMonthTotal}">${fills}</span><span class="trend-month">${escape(columnMonths[i])}</span></div>`;
    }).join('')}</div>`;
    $('trend-blocks').innerHTML = breakdown.blocks.map(block => {
      const flags = [block.partial ? t('trend.partialBlock') : '', block.age === 0 ? t('trend.latest') : ''].filter(Boolean);
      return `<li class="trend-block" data-age="${block.age}">
        <span class="trend-block-range">${escape(blockRange(block))}</span>
        <span class="trend-block-days">${escape([format.days.format(block.days), ...flags].join(' · '))}</span>
        <div class="trend-block-total"><strong>${format.number.format(block.total)}</strong> <span>${escape(t('trend.records', {n:block.total}))}</span></div>
        <span class="trend-block-rate">${escape(t('trend.dailyAverage', {rate:format.dailyAverage.format(block.dailyAverage)}))}</span>
      </li>`;
    }).join('');
  }

  // The change by record series: which ones moved the total, and by how much.
  function renderTrendParts() {
    $('trend-parts').hidden = !hasComparison;
    if (!hasComparison) return;
    const parts = window.DRONE_STATS.trendParts(events, comparison, isMaritimeVessel);
    const most = Math.max(...parts.flatMap(part => [part.recent, part.previous]), 1);
    const signed = n => format.signed.format(n);
    const views = {daily: {only: ['daily']}, ships: {categories: ['maritime']}, alerts: {only: ['alerts']}, rest: {only: ['rest']}};
    const names = {daily: 'facet.daily', ships: 'charts.tile.ships', alerts: 'facet.alerts', rest: 'facet.rest'};
    $('trend-parts-sum').textContent = [t('trend.partsSum', {delta: signed(recentTotal - previousTotal)}), dailyReportsNote(events, '')].filter(Boolean).join(' ');
    $('trend-parts-list').innerHTML = parts.map(part => `<li>
        <button type="button" data-view="${escape(JSON.stringify({...views[part.key], from: comparison.recentStart, to: comparison.recentEnd}))}">
          <span class="part-name">${escape(t(names[part.key]))}</span>
          <span class="part-bars" aria-hidden="true"><i class="previous" style="--w:${part.previous / most}"></i><i class="recent" style="--w:${part.recent / most}"></i></span>
          <span class="part-counts">${format.number.format(part.previous)} → ${format.number.format(part.recent)}</span>
          <strong class="part-delta">${signed(part.recent - part.previous)}</strong>
        </button>
      </li>`).join('');
  }

  // Cumulative curve above timeline scrubber (with Oct 5 maritime turning-point marker)
  let cumulativeKey = '';
  const CHART_WIDTH = 1000;
  const CHART_HEIGHT = 100;
  const chartX = day => day / totalDays * CHART_WIDTH;
  const darkTurnDay = dayOf(DARK_TURN_DATE);

  function renderCumulative() {
    const pool = intervalEvents();
    const key = [lang, intervalStartDay, intervalEndDay, pool.map(event => event.id).join(',')].join('|');
    if (key === cumulativeKey) return;
    cumulativeKey = key;
    const runningTotals = window.DRONE_REPLAY.cumulative(pool, firstDateStr, cutoff);
    const chartY = count => CHART_HEIGHT - count / Math.max(1, pool.length) * (CHART_HEIGHT - 6);
    const winStart = intervalStartDay;
    const winEnd = intervalEndDay;
    const before = winStart > 0 ? runningTotals[winStart - 1] : 0;
    // Only the selected range: outside it the running total is flat by definition.
    let line = `M${chartX(winStart).toFixed(2)} ${chartY(before).toFixed(2)}`;
    for (let day = winStart, previous = before; day <= winEnd; previous = runningTotals[day], day++) {
      if (runningTotals[day] !== previous) line += `H${chartX(day).toFixed(2)}V${chartY(runningTotals[day]).toFixed(2)}`;
    }
    line += `H${chartX(winEnd).toFixed(2)}`;
    const area = `${line}V${CHART_HEIGHT}H${chartX(winStart).toFixed(2)}Z`;
    const atEnd = runningTotals[winEnd];
    const point = (day, count) => `left:${chartX(day) / CHART_WIDTH * 100}%;bottom:${(CHART_HEIGHT - chartY(count)) / CHART_HEIGHT * 100}%`;
    const intervalLabel = (winStart === 0 && winEnd === totalDays)
      ? t('timeline.allDates')
      : dateRange(dayToDate(winStart), dayToDate(winEnd));
    const turnX = chartX(darkTurnDay);
    const turnPct = (turnX / CHART_WIDTH) * 100;
    const winStartPct = chartX(winStart) / CHART_WIDTH * 100;
    const showWinLabel = !(winStart === 0 && winEnd === totalDays) && winStartPct >= 14 && winStartPct <= 78;
    $('cumulative').setAttribute('aria-label', t('cumulative.aria', {
      first: winStart > 0 ? before : runningTotals[0],
      firstDate: shortDate(dayToDate(Math.max(0, winStart - 1))),
      last: atEnd,
      lastDate: shortDate(dayToDate(winEnd))
    }));

    $('cumulative').innerHTML = `<svg viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="cumulative-progress"><rect id="cumulative-clip" x="${chartX(winStart)}" y="0" width="${Math.max(0, chartX(playbackDay) - chartX(winStart))}" height="${CHART_HEIGHT}"/></clipPath></defs><rect class="cumulative-window" x="${chartX(winStart)}" y="0" width="${Math.max(2, chartX(winEnd) - chartX(winStart))}" height="${CHART_HEIGHT}"/><path class="cumulative-area ghost" d="${area}"/><path class="cumulative-line ghost" d="${line}" vector-effect="non-scaling-stroke"/><g clip-path="url(#cumulative-progress)"><path class="cumulative-area" d="${area}"/><path class="cumulative-line" d="${line}" vector-effect="non-scaling-stroke"/></g><line class="cumulative-turn-line" x1="${turnX}" y1="0" x2="${turnX}" y2="${CHART_HEIGHT}" vector-effect="non-scaling-stroke"/></svg><span class="cumulative-title">${escape(t('cumulative.title'))}</span>${showWinLabel ? `<span class="cumulative-window-label" style="left:${winStartPct}%">${escape(intervalLabel)}</span>` : ''}<span class="cumulative-turn-label" style="left:${turnPct}%" title="${escape(t('revamp.turnMarker'))}">⚓ ${escape(shortDate(DARK_TURN_DATE))}</span><span class="cumulative-point" style="${point(winStart, before)}"><span>${format.number.format(before)}</span></span><span class="cumulative-point end" style="${point(winEnd, atEnd)}"><span>${format.number.format(atEnd)}</span></span>`;
  }

  // Render the Black Sea Maritime Escalation modal vessel list
  function renderMaritimeDialog() {
    const container = $('maritime-vessel-list');
    if (!container) return;
    const focusedCount = maritimeEscalation.records.length;
    const vars = {
      range: `${shortDate(DARK_TURN_DATE)} – ${shortDate(maritimeEscalation.endDate)}`,
      rangeYear: DARK_TURN_DATE.slice(0, 4) === maritimeEscalation.endDate.slice(0, 4) ? `${shortDate(DARK_TURN_DATE)} – ${shortDateYear(maritimeEscalation.endDate)}` : `${shortDateYear(DARK_TURN_DATE)} – ${shortDateYear(maritimeEscalation.endDate)}`,
      count: t('records.count', {n: focusedCount})
    };
    document.querySelectorAll('[data-maritime-i18n]').forEach(element => {
      element.textContent = t(element.dataset.maritimeI18n, vars);
    });
    for (const id of ['focus-maritime-label', 'modal-filter-maritime-label']) {
      $(id).textContent = t('revamp.darkTurnFocusBtn', {n: focusedCount});
    }
    const renderItem = event => {
      const copy = pageCopyFor(event);
      const vesselDate = event.endDate && event.endDate !== event.startDate
        ? `${shortDate(event.startDate)} – ${shortDateYear(event.endDate)}`
        : shortDateYear(event.startDate);
      const territorialCountry = window.DRONE_REPLAY.territorialCountry(event);
      const casualtyBadge = hasCasualties(event) ? `<span class="casualty-badge">${escape(t('revamp.casualtyBadge'))}</span>` : '';
      return `<button type="button" class="maritime-vessel-item" data-maritime-event="${event.id}" style="--category:${colors[event.category]}">
        <div class="maritime-vessel-top">
          <span>${escape(event.id)} · ${escape(vesselDate)} · <span lang="en">${escape(event.countries)}</span></span>
          <span>${casualtyBadge} <span class="cat-pill" style="--category:${colors[event.category]}"><i aria-hidden="true"></i>${escape(categoryLabel(event.category))}</span></span>
        </div>
        <div class="maritime-vessel-title" lang="${copy.lang}">${escape(copy.headline)}${territorialCountry ? ` · ${escape(t('revamp.territorialWaters', {country: countryName(territorialCountry)}))}` : ''}</div>
        ${copy.lang === 'en'
          ? `<div class="maritime-vessel-summary" lang="en">${escape(event.status)}${event.impact ? ` — ${escape(event.impact)}` : ''}</div>`
          : `<div class="maritime-vessel-summary" lang="${copy.lang}">${escape(copy.description)}</div>`}
      </button>`;
    };
    // Newest first, like the incident feed: one list by date, summer precursors included.
    container.innerHTML = [...maritimeEscalation.ships].reverse()
      .sort((a, b) => b.startDate.localeCompare(a.startDate)).map(renderItem).join('');
  }

  // Replay the same dated shipping records described by the banner and dialog.
  function focusMaritimeEscalation(startReplay = false) {
    pause();
    closeDetail();
    intervalStartDay = dayOf(DARK_TURN_DATE);
    intervalEndDay = dayOf(maritimeEscalation.endDate);
    currentDay = intervalEndDay;
    playbackDay = intervalEndDay;
    allMode = true;
    clearFilters();
    selectedCategories = new Set(['maritime']);
    lastPreset = 'maritime';
    syncIntervalInputs();
    renderCumulative();
    render();
    if (window.innerWidth <= 860 && startReplay) setMobileView('map');
    fitEvents();
    if (startReplay) {
      setStudioOpen(true);
      requestAnimationFrame(renderMonthLabels);
      play();
    }
  }

  // The filters in force, in words: the banner, the map's status pill and every
  // exported image and video name them the same way.
  function filterLabels() {
    const parts = [];
    const preset = Object.keys(OUTCOME_PRESETS).find(name => sameSet(selectedCategories, OUTCOME_PRESETS[name]));
    if (selectedCountries.size) parts.push([...selectedCountries].map(countryLabel).join(', '));
    if (preset) parts.push(t(preset === 'impact' ? 'revamp.outcomeImpact' : 'revamp.outcomeQuiet'));
    else if (selectedCategories.size) parts.push([...selectedCategories].map(groupLabel).join(', '));
    selectedFacets.forEach(facet => parts.push(FACETS[facet].label()));
    if (searchQuery) parts.push(`“${searchQuery}”`);
    return parts;
  }
  const isFullInterval = () => intervalStartDay === 0 && intervalEndDay === totalDays;
  // The last day on screen: the playhead's while the replay is under way or paused.
  const shownEnd = () => dayToDate(allMode ? intervalEndDay : Math.max(intervalStartDay, Math.min(intervalEndDay, currentDay)));
  const shownRange = () => dateRange(dayToDate(intervalStartDay), shownEnd());
  // The same filters as a file name: "romania-strike-explosion".
  const filterSlug = () => [...selectedCountries, ...selectedCategories, ...selectedFacets, searchQuery].filter(Boolean)
    .map(part => window.DRONE_VIEW.fold(part).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).filter(Boolean).join('-').slice(0, 60);

  // ---- Links to a view --------------------------------------------------------
  // The address bar follows the filters, dates and search, so any selection can be
  // sent, cited or reopened (view.js reads and writes the parameters).
  const viewScope = {codes: COUNTRY_CODES, countries: [...new Set(events.flatMap(allCountriesOf))], categories: CATEGORY_GROUPS,
    facets: Object.keys(FACETS), start: firstDateStr, end: cutoff};
  const currentView = () => ({
    countries: [...selectedCountries], categories: [...selectedCategories], only: [...selectedFacets],
    from: dayToDate(intervalStartDay), to: dayToDate(intervalEndDay), query: searchQuery, tab: feedMode
  });
  // A search is written in one language ("Rumänien"), so its address names that language.
  // Without a search the address keeps only a language the reader chose.
  let addressLanguage = new URLSearchParams(location.search).get('lang');
  const viewSearch = view => {
    const own = new URLSearchParams(location.search), code = view.query ? lang : addressLanguage;
    if (code) own.set('lang', code);
    else own.delete('lang');
    return window.DRONE_VIEW.mergeParams(own, window.DRONE_VIEW.toParams(view, viewScope));
  };
  // A link others can open: the public address, never a local preview's.
  const viewLink = (view, hash = '') => `https://droneincidents.eu/${window.DRONE_VIEW.shareParams(view, viewScope, lang)}${hash}`;

  let viewTimer = null;
  function syncAddress() {
    clearTimeout(viewTimer);
    if (!startupDone || playing) return;
    // Browsers limit how often a page may rewrite its address; typing and dragging do it constantly.
    viewTimer = setTimeout(() => {
      const search = viewSearch(currentView());
      if (search !== location.search) history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`);
    }, 250);
  }

  // Set the filters and dates without drawing them.
  function adoptView(view) {
    selectedCountries = new Set(view.countries || []);
    selectedCategories = new Set(view.categories || []);
    selectedFacets = new Set(view.only || []);
    searchQuery = view.query || '';
    $('feed-search').value = searchQuery;
    $('clear-search').hidden = !searchQuery;
    intervalStartDay = dayOf(view.from || firstDateStr);
    intervalEndDay = dayOf(view.to || cutoff);
    currentDay = playbackDay = intervalEndDay;
    allMode = true;
    feedMode = view.tab || 'incidents';
  }

  // Show exactly the records behind a figure, a chart mark or a link.
  function openView(view) {
    pause();
    closeDetail();
    adoptView(view);
    syncIntervalInputs();
    renderCumulative();
    render();
    setFeedMode(feedMode);
    fitEvents();
    $('feed-scroll').scrollTop = 0;
  }

  function restoreViewFromAddress() {
    const view = window.DRONE_VIEW.fromParams(location.search, viewScope);
    if (viewSearch(view) === viewSearch(currentView())) return false;
    openView(view);
    return true;
  }

  // Copy text and say so on the button that was pressed.
  async function copyFrom(button, text, fallback) {
    const label = button.textContent;
    if (button.dataset.busy) return;
    button.dataset.busy = '1';
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = t('press.copied');
    } catch {
      if (fallback) getSelection().selectAllChildren(fallback);
      button.textContent = t(fallback ? 'press.copyManual' : 'view.copyFailed');
    }
    setTimeout(() => { button.textContent = label; delete button.dataset.busy; }, 2000);
  }

  // The escalation banner introduces the full list. It steps aside for the news and for
  // a narrower selection, whose own records should come first.
  function renderBanner() {
    const narrowed = filterLabels().length > 0 || !isFullInterval();
    $('maritime-turn-banner').hidden = feedMode !== 'incidents' || (narrowed && !selectedCategories.has('maritime'));
  }

  function updateFilterBanner() {
    renderBanner();
    const labels = filterLabels();
    const customInterval = !isFullInterval() || !allMode;
    $('active-filter-banner').hidden = !customInterval && !labels.length;
    $('mobile-filter-dot').hidden = !selectedCountries.size && !selectedCategories.size && !selectedFacets.size;
    $('map-filters').hidden = !labels.length;
    $('map-filters').textContent = labels.join(' · ');
    $('active-filter-text').textContent = t('revamp.showingFiltered', {
      visible: visibleEvents.length,
      total: events.length,
      filters: [...(customInterval ? [shownRange()] : []), ...labels].join(' · ')
    });
  }

  function render() {
    const date = dayToDate(currentDay);
    visibleEvents = computeVisibleEvents();
    renderCumulative();
    if (selectedId && !visibleEvents.some(e => e.id === selectedId)) closeDetail();
    renderList();
    renderNewsList();
    renderMarkers();
    renderPlayhead();
    updateFilterBanner();
    updateFilterChips();
    updatePresetChips();
    syncAddress();

    const isFullYear = isFullInterval();
    const periodText = shownRange();
    $('timeline-range').setAttribute('aria-valuetext', t('timeline.valueText', {date: longDate(date), n: visibleEvents.length}));
    $('current-date').textContent = allMode
      ? (isFullYear ? t('timeline.allDates') : periodText)
      : longDate(date);
    $('timeline-status').textContent = allMode
      ? t('revamp.recordsInInterval', {n: visibleEvents.length})
      : `${t('timeline.visible', {n: visibleEvents.length})} · ${t('timeline.onDate', {n: visibleEvents.filter(event => event.startDate === date).length})}`;

    $('map-period').textContent = periodText;
    $('map-visible-summary').textContent = t('timeline.visible', {n: visibleEvents.length});
    $('launcher-date-label').textContent = periodText;
    const badge = isFullYear && allMode ? t('revamp.presetAll') : periodText;
    if ($('header-interval-badge').textContent !== badge) {
      $('header-interval-badge').textContent = badge;
      scheduleTopbarFit();
    }

    $('show-all').setAttribute('aria-pressed', String(allMode && isFullYear && !filterLabels().length));
    const stepDays = filteredEventDays();
    $('previous').disabled = !stepDays.some(day => day < currentDay);
    $('next').disabled = !stepDays.some(day => day > currentDay);
  }

  function renderPlayhead() {
    $('timeline-range').value = playbackDay;
    const startPct = (intervalStartDay / totalDays) * 100;
    const endPct = (intervalEndDay / totalDays) * 100;
    const progPct = (Math.max(intervalStartDay, Math.min(intervalEndDay, playbackDay)) / totalDays) * 100;
    $('timeline-range').style.setProperty('--interval-start-pct', `${startPct}%`);
    $('timeline-range').style.setProperty('--interval-end-pct', `${endPct}%`);
    $('timeline-range').style.setProperty('--progress', `${progPct}%`);
    positionBrush();
    const clip = $('cumulative-clip');
    if (clip) {
      clip.setAttribute('x', chartX(intervalStartDay));
      clip.setAttribute('width', Math.max(0, chartX(playbackDay) - chartX(intervalStartDay)));
    }
  }

  function updatePlayButton() {
    $('play').setAttribute('aria-label', t(playing ? 'play.pause' : 'play.play'));
    $('play').setAttribute('aria-pressed', String(playing));
    const iconHTML = playing
      ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg><span>${escape(t('play.pauseLabel'))}</span>`
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7Z"/></svg><span>${escape(t('play.replayLabel'))}</span>`;
    $('play').innerHTML = iconHTML;
    $('quick-play-btn').setAttribute('aria-label', t(playing ? 'play.pause' : 'play.play'));
    // The date and count change many times a second during replay; screen readers
    // hear the start and the end instead.
    for (const id of ['current-date', 'map-status']) $(id).setAttribute('aria-live', playing ? 'off' : 'polite');
    $('quick-play-btn').innerHTML = playing
      ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg><span>${escape(t('play.pauseLabel'))}</span>`
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7Z"/></svg><span>${escape(t('play.replayLabel'))}</span>`;
  }

  function updateSoundButton() {
    $('sound').setAttribute('aria-pressed', String(soundEnabled));
    $('sound').title = t(soundEnabled ? 'sound.mute' : 'sound.unmute');
    $('sound').querySelector('.sound-waves').toggleAttribute('hidden', !soundEnabled);
    $('sound').querySelector('.sound-muted').toggleAttribute('hidden', soundEnabled);
  }

  function pause(stopSound = true) {
    const replaying = playing;
    playing = false;
    if (replaying) numberStacks();
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
    lastFrameTime = null;
    if (stopSound) stopVoices();
    if (isRecordingVideo) finishVideoRecording({drain: !stopSound});
    updatePlayButton();
  }

  function tick(timestamp) {
    if (!playing || recordingPausedForVisibility) return;
    const elapsed = lastFrameTime === null ? 0 : Math.max(0, (timestamp - lastFrameTime) / 1000);
    lastFrameTime = timestamp;
    playbackDay = Math.min(intervalEndDay, playbackDay + elapsed * REPLAY_DAYS_PER_SECOND * Number($('speed').value));
    const nextDay = Math.floor(playbackDay);
    if (nextDay !== currentDay) {
      currentDay = nextDay;
      render();
    } else {
      renderPlayhead();
    }
    if (isRecordingVideo) {
      drawRecordingFrame();
    }
    if (currentDay >= intervalEndDay) {
      pause(false);
      $('announcer').textContent = t('replay.complete', {n: visibleEvents.length});
    } else {
      animationFrame = requestAnimationFrame(tick);
    }
  }

  function play() {
    if (recordingPausedForVisibility) return;
    if (recordingFinishing) finishVideoRecording();
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
    const audioReady = prepareAudio();
    const waitingForAudio = audioContext?.state === 'suspended';
    closeDetail();
    if (allMode || currentDay >= intervalEndDay || currentDay < intervalStartDay) {
      currentDay = playbackDay = intervalStartDay;
    }
    allMode = false;
    playing = true;
    render();
    if (playbackDay === intervalStartDay) {
      revealEvents(visibleEvents);
      if (waitingForAudio) audioReady?.then(() => { if (playing && currentDay === intervalStartDay) playArrivalSound(visibleEvents); });
    }
    fitEvents();
    updatePlayButton();
    lastFrameTime = null;
    animationFrame = requestAnimationFrame(tick);
  }

  function filteredEventDays() {
    return [...new Set(intervalEvents().map(event => dayOf(event.startDate)))].sort((a, b) => a - b);
  }

  function stepEvent(direction) {
    const days = filteredEventDays();
    const next = direction < 0
      ? days.reverse().find(day => day < currentDay)
      : days.find(day => day > currentDay);
    if (next !== undefined) setDay(next);
  }

  function setDay(day) {
    const clamped = Math.max(intervalStartDay, Math.min(intervalEndDay, Math.round(day)));
    pause();
    document.querySelectorAll('.marker-ripple').forEach(ripple => ripple.remove());
    currentDay = clamped;
    playbackDay = clamped;
    allMode = false;
    render();
  }

  function showAll() {
    pause();
    document.querySelectorAll('.marker-ripple').forEach(ripple => ripple.remove());
    closeDetail();
    clearFilters();
    intervalStartDay = 0;
    intervalEndDay = totalDays;
    allMode = true;
    currentDay = totalDays;
    playbackDay = totalDays;
    lastPreset = 'all';
    syncIntervalInputs();
    renderCumulative();
    render();
    fitEvents();
    $('feed-scroll').scrollTop = 0;
  }

  // Studio Open / Close with focus management
  function setStudioOpen(open) {
    if (open && !studioOpen) studioReturnFocus = document.activeElement;
    studioOpen = open;
    $('timeline-drawer').hidden = !open;
    $('replay-launcher').hidden = open;
    document.querySelector('.map-stage').classList.toggle('studio-open', open);
    $('toggle-studio-btn').setAttribute('aria-expanded', String(open));
    $('open-studio-pill').setAttribute('aria-expanded', String(open));
    if (open) {
      if ($('map').clientHeight && !selectedId && !openAreaId) fitEvents();
      $('play').focus({preventScroll: true});
    } else if (studioReturnFocus?.isConnected) {
      studioReturnFocus.focus({preventScroll: true});
    }
  }

  // Range handles on the running-total chart. Drag either end to change the
  // interval, or drag the shaded window between them to move it.
  function positionBrush() {
    const pct = day => `${(day / totalDays) * 100}%`;
    $('brush-window').style.left = pct(intervalStartDay);
    $('brush-window').style.width = `${((intervalEndDay - intervalStartDay) / totalDays) * 100}%`;
    for (const [id, day] of [['brush-start', intervalStartDay], ['brush-end', intervalEndDay]]) {
      const handle = $(id);
      handle.style.left = pct(day);
      handle.setAttribute('aria-valuenow', String(day));
      handle.setAttribute('aria-valuetext', longDate(dayToDate(day)));
      handle.dataset.date = coverageYears.length > 4 ? shortDateYear(dayToDate(day)) : shortDate(dayToDate(day));
    }
    $('brush-start').setAttribute('aria-valuemax', String(intervalEndDay));
    $('brush-end').setAttribute('aria-valuemin', String(intervalStartDay));
  }

  let brushFrame = null;
  function setBrushInterval(start, end) {
    start = Math.max(0, Math.min(totalDays, start));
    end = Math.max(start, Math.min(totalDays, end));
    if (start === intervalStartDay && end === intervalEndDay) return;
    pause();
    intervalStartDay = start;
    intervalEndDay = end;
    currentDay = playbackDay = end;
    allMode = true;
    syncIntervalInputs();
    positionBrush();
    if (!brushFrame) brushFrame = requestAnimationFrame(() => { brushFrame = null; render(); });
  }

  function initRangeBrush() {
    const brush = $('range-brush');
    let drag = null;
    const dayAt = clientX => {
      const rect = brush.getBoundingClientRect();
      return Math.round(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * totalDays);
    };
    brush.addEventListener('pointerdown', e => {
      const part = e.target.closest('.brush-handle, .brush-window');
      if (!part || isRecordingVideo || e.button !== 0) return;
      e.preventDefault();
      part.setPointerCapture(e.pointerId);
      drag = {part: part.id, grab: dayAt(e.clientX), start: intervalStartDay, end: intervalEndDay};
      brush.classList.add('dragging');
      part.focus({preventScroll: true});
    });
    brush.addEventListener('pointermove', e => {
      if (!drag) return;
      const day = dayAt(e.clientX);
      if (drag.part === 'brush-start') setBrushInterval(Math.min(day, intervalEndDay), intervalEndDay);
      else if (drag.part === 'brush-end') setBrushInterval(intervalStartDay, Math.max(day, intervalStartDay));
      else {
        const span = drag.end - drag.start;
        const start = Math.max(0, Math.min(totalDays - span, drag.start + day - drag.grab));
        setBrushInterval(start, start + span);
      }
    });
    const finish = () => {
      if (!drag) return;
      drag = null;
      brush.classList.remove('dragging');
      render();
      fitEvents();
    };
    brush.addEventListener('pointerup', finish);
    brush.addEventListener('pointercancel', finish);
    for (const id of ['brush-start', 'brush-end']) {
      $(id).addEventListener('keydown', e => {
        const steps = {ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1, PageDown:-7, PageUp:7};
        const isStart = id === 'brush-start';
        const value = isStart ? intervalStartDay : intervalEndDay;
        let day;
        if (Object.hasOwn(steps, e.key)) day = value + steps[e.key];
        else if (e.key === 'Home') day = isStart ? 0 : intervalStartDay;
        else if (e.key === 'End') day = isStart ? intervalEndDay : totalDays;
        else return;
        e.preventDefault();
        if (isStart) setBrushInterval(Math.min(day, intervalEndDay), intervalEndDay);
        else setBrushInterval(intervalStartDay, Math.max(day, intervalStartDay));
        fitEvents();
      });
    }
  }

  // The cutoff's month so far, and the whole month before it.
  function presetMonth(preset) {
    const [cutoffYear, cutoffMonth] = cutoff.split('-').map(Number);
    const month = cutoffMonth - (preset === 'prevmonth' ? 1 : 0);
    const first = new Date(Date.UTC(cutoffYear, month - 1, 1)).toISOString().slice(0, 10);
    if (first < firstDateStr) return [0, 0];
    const last = new Date(Date.UTC(cutoffYear, month, 0)).toISOString().slice(0, 10);
    return [dayOf(first), dayOf(last < cutoff ? last : cutoff)];
  }

  function labelMonthPresets() {
    const name = new Intl.DateTimeFormat(locale, {month: 'long', timeZone: 'UTC'});
    for (const preset of ['month', 'prevmonth']) {
      const chip = document.querySelector(`.preset-chip[data-preset="${preset}"]`);
      const [start] = presetMonth(preset);
      const date = utcDate(dayToDate(start));
      const text = `${name.format(date)} '${String(date.getUTCFullYear()).slice(-2)}`;
      chip.textContent = text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
      chip.hidden = preset === 'prevmonth' && cutoff.slice(0, 7) === firstDateStr.slice(0, 7);
    }
  }

  // Time Interval Controls (`From` — `To` + Presets)
  function syncIntervalInputs() {
    // Writing the value a reader is still typing would move their cursor.
    for (const [id, day] of [['interval-start', intervalStartDay], ['interval-end', intervalEndDay]]) {
      if ($(id).value !== dayToDate(day)) $(id).value = dayToDate(day);
    }
  }

  function readIntervalInput(edge, finished) {
    const input = $(`interval-${edge}`);
    const interval = {start: dayToDate(intervalStartDay), end: dayToDate(intervalEndDay)};
    const next = window.DRONE_VIEW.typedInterval(edge, input.value, interval, {start: firstDateStr, end: cutoff}, finished);
    if (next && (next.start !== interval.start || next.end !== interval.end)) applyInterval(dayOf(next.start), dayOf(next.end), '');
    else if (finished) syncIntervalInputs();
  }

  // The days each preset stands for. A preset is lit while its days (and, for ship
  // incidents, its type) are what the reader sees, whichever control set them.
  let lastPreset = 'all';
  function presetIntervals() {
    const range = (name, [start, end], only) => ({name, start, end, only});
    return [
      range('all', [0, totalDays]),
      range('90d', [Math.max(0, totalDays - 89), totalDays]),
      range('30d', [Math.max(0, totalDays - 29), totalDays]),
      range('prevmonth', presetMonth('prevmonth')),
      range('month', presetMonth('month')),
      range('maritime', [dayOf(DARK_TURN_DATE), dayOf(maritimeEscalation.endDate)], 'maritime')
    ];
  }
  const currentPreset = () => window.DRONE_VIEW.activePreset(
    {start: intervalStartDay, end: intervalEndDay, categories: [...selectedCategories]}, presetIntervals(), lastPreset);

  function updatePresetChips() {
    const current = currentPreset();
    document.querySelectorAll('.preset-chip').forEach(chip => {
      const active = chip.dataset.preset === current;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    });
  }

  function applyInterval(startDay, endDay, presetName = '') {
    pause();
    intervalStartDay = Math.max(0, Math.min(totalDays, startDay));
    intervalEndDay = Math.max(intervalStartDay, Math.min(totalDays, endDay));
    currentDay = intervalEndDay;
    playbackDay = intervalEndDay;
    allMode = true;
    lastPreset = presetName;
    syncIntervalInputs();
    renderCumulative();
    render();
    fitEvents();
  }

  // ==========================================================================
  // Custom Time-Interval Video Recorder & Snapshot Exporter (Canvas + MediaRecorder)
  // ==========================================================================
  let isRecordingVideo = false;
  let mediaRecorder = null;
  let recordingFinishing = false;
  let recordingEndTimer = null;
  let recordingHoldFrame = null;
  let recordingPausedForVisibility = false;
  let recordingResumeToken = 0;
  let recordingTailRemaining = 0;
  let recordingTailDeadline = 0;
  let recCanvas = null;
  let recCtx = null;
  // Landscape for articles and TV, square and vertical for social media.
  const EXPORT_SIZES = {wide: [1280, 720], square: [1080, 1080], tall: [1080, 1920]};
  let exportFormat = 'wide';

  // Land and borders for maps drawn on a canvas, where OpenStreetMap tiles cannot be exported.
  const COUNTRY_LABELS = window.DRONE_GEO.labels;
  const mapLabel = label => (label.key ? t(label.key) : countryName(label.country)).toLocaleUpperCase(locale);

  function createRecordingCanvas() {
    if (!recCanvas) {
      recCanvas = document.createElement('canvas');
      recCtx = recCanvas.getContext('2d');
    }
    const [width, height] = EXPORT_SIZES[exportFormat];
    if (recCanvas.width !== width || recCanvas.height !== height) Object.assign(recCanvas, {width, height});
    return {canvas: recCanvas, ctx: recCtx};
  }

  function mercY(lat) {
    const rad = Math.max(-85, Math.min(85, lat)) * Math.PI / 180;
    return Math.log(Math.tan(Math.PI / 4 + rad / 2));
  }

  // The land under the markers. A recording draws the same outline 30 times a
  // second, so it is kept until the framing changes.
  let recordingLand = null;
  function recordingLandLayer(width, height, key, project) {
    if (recordingLand?.key === key) return recordingLand.canvas;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const {land, borders} = window.DRONE_GEO.paths(project);
    const landPath = new Path2D(land);
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#1f3d47';
    ctx.fill(landPath, 'evenodd');
    ctx.strokeStyle = 'rgba(162, 205, 212, 0.26)';
    ctx.lineWidth = 1;
    ctx.stroke(new Path2D(borders));
    ctx.strokeStyle = 'rgba(162, 205, 212, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke(landPath);
    recordingLand = {key, canvas};
    return canvas;
  }

  function drawRecordingFrame() {
    const {canvas, ctx} = createRecordingCanvas();
    const W = canvas.width;
    const H = canvas.height;

    // 1. Background Ocean / Map Slate
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#0f2027');
    bgGrad.addColorStop(1, '#152b34');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Compute bounding box from events in the active interval (or all events)
    const intervalPool = intervalEvents();
    const boundsPool = intervalPool.length ? intervalPool : events;
    const {minLat, maxLat, minLng, maxLng} = CHARTS.mapBounds(boundsPool.flatMap(e => e.positions), 2.2, 3.5);

    // Bands above and below the map. The vertical one keeps its text clear of the
    // buttons that video apps lay over the top and bottom of the picture.
    const portrait = exportFormat !== 'wide';
    const headerH = {wide: 68, square: 218, tall: 424}[exportFormat];
    const hudH = {wide: 114, square: 284, tall: 596}[exportFormat];
    const mark = portrait ? 1.7 : 1;
    const mapLeft = 40 * mark;
    const mapTop = headerH + 16 * mark;
    const mapW = W - 80 * mark;
    const mapH = H - headerH - hudH - 28 * mark;

    const minMY = mercY(minLat);
    const maxMY = mercY(maxLat);
    const spanLng = (maxLng - minLng) * Math.PI / 180;
    const spanMY = Math.max(0.05, maxMY - minMY);
    const scale = Math.min(mapW / spanLng, mapH / spanMY);
    const offsetX = mapLeft + (mapW - spanLng * scale) / 2;
    const offsetY = mapTop + (mapH - spanMY * scale) / 2;

    const project = (lat, lng) => {
      const x = offsetX + ((lng - minLng) * Math.PI / 180) * scale;
      const y = offsetY + (maxMY - mercY(lat)) * scale;
      return [x, y];
    };

    // 2. Land, then a subtle lat/lng grid. The map fills the frame between the
    // header and the HUD; the records keep the inner margins.
    const bandTop = headerH;
    const bandBottom = H - hudH;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, bandTop, W, bandBottom - bandTop);
    ctx.clip();
    ctx.drawImage(recordingLandLayer(W, H, [W, H, scale, offsetX, offsetY, minLng, maxMY].join(), project), 0, 0);

    ctx.strokeStyle = 'rgba(156, 208, 203, 0.08)';
    ctx.lineWidth = 1;
    for (let lat = 30; lat <= 70; lat += 5) {
      const [, y] = project(lat, minLng);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    for (let lng = -60; lng <= 100; lng += 5) {
      const [x] = project(minLat, lng);
      ctx.beginPath();
      ctx.moveTo(x, bandTop);
      ctx.lineTo(x, bandBottom);
      ctx.stroke();
    }

    // 3. Country & Sea Labels
    ctx.textAlign = 'center';
    COUNTRY_LABELS.forEach(lbl => {
      const [x, y] = project(lbl.lat, lbl.lng);
      if (x < mapLeft + 30 || x > mapLeft + mapW - 30 || y < mapTop + 20 || y > mapTop + mapH - 20) return;
      ctx.font = `${lbl.sea ? 'italic 600' : '700'} ${11 * (portrait ? 1.45 : 1)}px "DM Sans", system-ui, sans-serif`;
      ctx.fillStyle = lbl.sea ? 'rgba(130, 185, 205, 0.38)' : 'rgba(205, 226, 230, 0.42)';
      ctx.fillText(mapLabel(lbl), x, y);
    });

    // 4. Draw Active Incident Markers
    const activeDate = dayToDate(allMode ? intervalEndDay : currentDay);
    visibleEvents.forEach(event => {
      const isToday = !allMode && event.startDate === activeDate;
      const col = colors[event.category] || '#3278c5';
      event.positions.forEach(pos => {
        const [x, y] = project(pos.lat, pos.lng);
        // Outer halo
        ctx.beginPath();
        ctx.arc(x, y, (isToday ? 14 : 9) * mark, 0, Math.PI * 2);
        ctx.fillStyle = col + (isToday ? '55' : '28');
        ctx.fill();
        // Core dot
        ctx.beginPath();
        ctx.arc(x, y, (isToday ? 6.5 : 5) * mark, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.lineWidth = 1.5 * mark;
        ctx.strokeStyle = '#ffffffcc';
        ctx.stroke();
      });
    });
    // A still picture says how many records a spot stands for; otherwise 80 records in
    // the Danube Delta look like ten. White marks a mix of categories.
    if (allMode) {
      const points = visibleEvents.flatMap(event => event.positions.map(({lat, lng}) => {
        const [x, y] = project(lat, lng);
        return {x, y, id: event.id, category: event.category};
      }));
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      for (const {top: {x, y, category}, points: members, ids} of window.DRONE_VIEW.clusters(points, 17 * mark).reverse()) {
        if (ids.length < 2) continue;
        const mixed = members.some(point => colors[point.category] !== colors[category]);
        ctx.beginPath();
        ctx.arc(x, y, (ids.length > 9 ? 11.5 : 9) * mark, 0, Math.PI * 2);
        ctx.fillStyle = mixed ? '#ffffff' : colors[category];
        ctx.fill();
        ctx.lineWidth = 1.5 * mark;
        ctx.strokeStyle = mixed ? '#0d1b21' : '#ffffffcc';
        ctx.stroke();
        ctx.fillStyle = mixed || category === 'recovery' ? '#112228' : '#ffffff';
        ctx.font = `800 ${11 * mark}px "DM Sans", system-ui, sans-serif`;
        ctx.fillText(format.number.format(ids.length), x, y + 0.5 * mark);
      }
      ctx.textBaseline = 'alphabetic';
    }

    // 5. Expanding Ripples for Newly Revealed Incidents
    const nowPerf = performance.now();
    for (let i = recentRipples.length - 1; i >= 0; i--) {
      const r = recentRipples[i];
      const age = (nowPerf - r.start) / 900;
      if (age > 1) {
        recentRipples.splice(i, 1);
        continue;
      }
      const [x, y] = project(r.lat, r.lng);
      ctx.beginPath();
      ctx.arc(x, y, (6 + age * 28) * mark, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = Math.max(0, (1 - age) * 0.85);
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    if (portrait) { drawPortraitText(ctx, W, H, headerH, hudH, activeDate); return; }

    // 6. Top Broadcast Header Bar
    ctx.fillStyle = 'rgba(13, 27, 33, 0.92)';
    ctx.fillRect(0, 0, W, 68);
    ctx.strokeStyle = '#25434d';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 68);
    ctx.lineTo(W, 68);
    ctx.stroke();

    ctx.fillStyle = '#9cd0cb';
    ctx.font = '700 12px "DM Sans", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${t('brand.primary')} ${t('brand.secondary')} · ${t('edition')}`.toLocaleUpperCase(locale), 32, 26);

    // Top-right: the replay date (or how fresh the data is) and the counter. The
    // counter names the total whenever filters leave some records out.
    ctx.textAlign = 'right';
    ctx.fillStyle = '#a9e5df';
    ctx.font = '700 13px "DM Sans", system-ui, sans-serif';
    ctx.fillText((allMode ? t('charts.dataTo', {date: longDate(cutoff)}) : longDate(activeDate)).toLocaleUpperCase(locale), W - 32, 27);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 22px Manrope, system-ui, sans-serif';
    const counter = exportCounter();
    ctx.fillText(counter, W - 32, 53);
    const counterWidth = ctx.measureText(counter).width;

    // What the picture shows: active filters, then the period. An image is seen
    // without the page around it, so a country's count must never pass for the EU's.
    ctx.textAlign = 'left';
    const caption = exportCaption();
    let captionSize = 20;
    const captionFont = () => { ctx.font = `700 ${captionSize}px Manrope, system-ui, sans-serif`; };
    const captionRoom = W - 32 - counterWidth - 28 - 32;
    captionFont();
    while (captionSize > 13 && ctx.measureText(caption).width > captionRoom) { captionSize -= 0.5; captionFont(); }
    let captionText = caption;
    while (captionText.length > 20 && ctx.measureText(captionText).width > captionRoom) captionText = `${captionText.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    ctx.fillText(captionText, 32, 52);

    // 7. Bottom HUD: Latest Incident Ticker + Progress Bar + Legend
    ctx.fillStyle = 'rgba(13, 27, 33, 0.94)';
    ctx.fillRect(0, H - 114, W, 114);
    ctx.strokeStyle = '#25434d';
    ctx.beginPath();
    ctx.moveTo(0, H - 114);
    ctx.lineTo(W, H - 114);
    ctx.stroke();

    // Latest visible event headline ticker
    const latestEv = visibleEvents[visibleEvents.length - 1];
    if (latestEv) {
      const latestCopy = pageCopyFor(latestEv);
      ctx.textAlign = 'left';
      ctx.fillStyle = colors[latestEv.category] || '#258d86';
      ctx.font = '700 12px "DM Sans", system-ui, sans-serif';
      const latestLabel = `${t('revamp.tabIncidents')} (${shortDate(latestEv.startDate)} · ${countryName(primaryCountry(latestEv))} · ${latestEv.id}):`.toLocaleUpperCase(locale);
      ctx.fillText(latestLabel, 32, H - 84);
      const headlineX = 32 + ctx.measureText(latestLabel).width + 10;
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 15px Manrope, system-ui, sans-serif';
      let maxHeadline = latestCopy.headline;
      while (maxHeadline.length > 10 && ctx.measureText(maxHeadline).width > W - 32 - headlineX) maxHeadline = maxHeadline.slice(0, -2).trimEnd() + '…';
      ctx.fillText(maxHeadline, headlineX, H - 84);
    }

    // Timeline Progress Track on Canvas
    const trackX = 32;
    const trackY = H - 54;
    const trackW = W - 64;
    ctx.fillStyle = '#243d46';
    ctx.fillRect(trackX, trackY, trackW, 6);
    const spanDays = Math.max(1, intervalEndDay - intervalStartDay);
    const curProgress = Math.max(0, Math.min(1, ((allMode ? intervalEndDay : playbackDay) - intervalStartDay) / spanDays));
    ctx.fillStyle = '#25a097';
    ctx.fillRect(trackX, trackY, trackW * curProgress, 6);

    // Category Legend Row + Honesty Note
    const legendItems = exportLegend();
    // The legend and the source line each get a row, so neither runs into the other
    // in the longer languages.
    let lx = 32;
    const ly = H - 29;
    let legendSize = 12;
    const legendFont = () => { ctx.font = `500 ${legendSize}px "DM Sans", system-ui, sans-serif`; };
    const legendWidth = () => legendItems.reduce((sum, [label]) => sum + ctx.measureText(label).width + 28, -15);
    legendFont();
    while (legendSize > 8 && legendWidth() > W - 64) { legendSize -= 0.5; legendFont(); }
    legendItems.forEach(([label, color]) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(lx + 4, ly - 4, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c8d9dd';
      ctx.textAlign = 'left';
      ctx.fillText(label, lx + 13, ly);
      lx += ctx.measureText(label).width + 28;
    });
    ctx.fillStyle = '#89a3aa';
    ctx.font = '500 11px "DM Sans", system-ui, sans-serif';
    ctx.fillText(`droneincidents.eu · CC BY 4.0 · ${t('sidebar.foot')}`, 32, H - 10);
  }

  const exportLegend = () => [
    [categoryLabel('flight'), colors.flight],
    [t('legend.shotdownEngaged'), colors.shotdown],
    [categoryLabel('crash'), colors.crash],
    [t('legend.strikeExplosion'), colors.explosion],
    [categoryLabel('disposal'), colors.disposal],
    [categoryLabel('recovery'), colors.recovery],
    [categoryLabel('alert'), colors.alert]
  ];
  const exportCounter = () => filterLabels().length || !isFullInterval()
    ? t('list.visible', {visible: visibleEvents.length, total: events.length})
    : t('records.count', {n: visibleEvents.length});
  const exportCaption = () => [...filterLabels(), dateRange(dayToDate(intervalStartDay), dayToDate(intervalEndDay))].join(' · ');

  // The same facts as the landscape frame, stacked for square and vertical pictures.
  function drawPortraitText(ctx, W, H, headerH, hudH, activeDate) {
    const tall = exportFormat === 'tall';
    const pad = 56, room = W - pad * 2;
    const SANS = '"DM Sans", system-ui, sans-serif', DISPLAY = 'Manrope, system-ui, sans-serif';
    const write = (text, x, y, {size, weight = 500, color = '#ffffff', align = 'left', family = SANS}) => {
      ctx.font = `${weight} ${size}px ${family}`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(text, x, y);
    };
    // The largest size at which a text fits the given lines; it is never cut short.
    const fitted = (text, size, weight, lines, width, family, smallest = 16) => {
      let rows = CHARTS.wrap(text, size, weight, width, family);
      while (size > smallest && rows.length > lines) { size -= 1; rows = CHARTS.wrap(text, size, weight, width, family); }
      return {size, rows};
    };
    ctx.fillStyle = 'rgba(13, 27, 33, 0.94)';
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillRect(0, H - hudH, W, hudH);
    ctx.fillStyle = '#25434d';
    ctx.fillRect(0, headerH - 2, W, 2);
    ctx.fillRect(0, H - hudH, W, 2);

    let y = tall ? 196 : 62;
    write(`${t('brand.primary')} ${t('brand.secondary')}`.toLocaleUpperCase(locale), pad, y, {size: tall ? 27 : 23, weight: 700, color: '#9cd0cb'});
    const caption = fitted(exportCaption(), tall ? 48 : 38, 700, tall ? 2 : 1, room, DISPLAY, 24);
    y += tall ? 66 : 54;
    for (const row of caption.rows.slice(0, 3)) { write(row, pad, y, {size: caption.size, weight: 700, family: DISPLAY}); y += caption.size * 1.2; }
    y = headerH - (tall ? 40 : 34);
    const counter = fitted(exportCounter(), tall ? 42 : 36, 800, 1, room * 0.55, DISPLAY, 24);
    write(counter.rows.join(' '), W - pad, y, {size: counter.size, weight: 800, align: 'right', family: DISPLAY});
    const date = fitted(allMode ? t('charts.dataTo', {date: longDate(cutoff)}) : longDate(activeDate), tall ? 38 : 32, 700, 1, room * 0.43, SANS, 20);
    write(date.rows.join(' '), pad, y, {size: date.size, weight: 700, color: '#a9e5df'});

    y = H - hudH + (tall ? 66 : 46);
    const latest = visibleEvents.at(-1);
    if (latest) {
      write(`${shortDate(latest.startDate)} · ${countryName(primaryCountry(latest))} · ${latest.id}`.toLocaleUpperCase(locale), pad, y, {size: tall ? 27 : 22, weight: 700, color: latest.category === 'disposal' ? '#8fb6bd' : colors[latest.category]});
      const headline = fitted(pageCopyFor(latest).headline, tall ? 42 : 31, 600, tall ? 3 : 2, room, DISPLAY, 20);
      y += tall ? 54 : 40;
      for (const row of headline.rows) { write(row, pad, y, {size: headline.size, weight: 600, family: DISPLAY}); y += headline.size * 1.24; }
    }
    const trackY = H - hudH + (tall ? 258 : 136);
    ctx.fillStyle = '#243d46';
    ctx.fillRect(pad, trackY, room, 8);
    ctx.fillStyle = '#25a097';
    const span = Math.max(1, intervalEndDay - intervalStartDay);
    ctx.fillRect(pad, trackY, room * Math.max(0, Math.min(1, ((allMode ? intervalEndDay : playbackDay) - intervalStartDay) / span)), 8);

    let size = tall ? 25 : 20, rows;
    do {
      rows = [[]];
      let x = 0;
      for (const [label, color] of exportLegend()) {
        const width = CHARTS.measure(label, size, 500) + size * 1.1;
        if (x && x + width > room) { rows.push([]); x = 0; }
        rows.at(-1).push({label, color, x});
        x += width + size * 0.9;
      }
      size -= 1;
    } while (rows.length > (tall ? 3 : 2) && size > 11);
    size += 1;
    rows.forEach((row, i) => row.forEach(({label, color, x}) => {
      const rowY = trackY + (tall ? 56 : 40) + i * size * 1.6;
      ctx.beginPath();
      ctx.arc(pad + x + size * 0.32, rowY - size * 0.33, size * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      write(label, pad + x + size, rowY, {size, color: '#c8d9dd'});
    }));
    const source = fitted(`droneincidents.eu · CC BY 4.0 · ${t('sidebar.foot')}`, tall ? 22 : 18, 500, 1, room, SANS, 12);
    write(source.rows.join(' '), pad, H - (tall ? 166 : 24), {size: source.size, color: '#89a3aa'});
  }

  // MP4 first: most editing software and phones open it, and few open WebM.
  function pickSupportedMimeType(hasAudio = true) {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      // Level 4.0 also covers the vertical 1080×1920 picture.
      hasAudio ? 'video/mp4;codecs=avc1.640028,mp4a.40.2' : 'video/mp4;codecs=avc1.640028',
      'video/mp4',
      hasAudio ? 'video/webm;codecs=vp9,opus' : 'video/webm;codecs=vp9',
      hasAudio ? 'video/webm;codecs=vp8,opus' : 'video/webm;codecs=vp8',
      'video/webm'
    ];
    return candidates.find(type => MediaRecorder.isTypeSupported(type)) || '';
  }

  function setIntervalControlsDisabled(disabled) {
    $('interval-start').disabled = disabled;
    $('interval-end').disabled = disabled;
    // The language too: the picture's text would switch halfway through the video.
    ['feed-search', 'clear-search', 'language', 'export-format'].forEach(id => { $(id).disabled = disabled; });
    document.querySelectorAll('.preset-chip, .filter-chip, .outcome-option, .brush-handle').forEach(chip => { chip.disabled = disabled; });
  }

  function startVideoRecording() {
    if (isRecordingVideo) {
      finishVideoRecording();
      return;
    }
    const {canvas} = createRecordingCanvas();
    if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
      showRecordingStatus(t('revamp.recordingUnsupported'));
      return;
    }

    pause();
    // The sound track is always part of the file, silent while muted, so turning the
    // sound on during the replay also reaches the video.
    prepareAudio(true);
    recentRipples.length = 0;
    isRecordingVideo = true;
    const localChunks = [];
    const exportName = exportFileName();
    const recStartDate = dayToDate(intervalStartDay);
    const recEndDate = dayToDate(intervalEndDay);
    setIntervalControlsDisabled(true);
    $('record-video-btn').classList.add('recording');
    $('record-video-label').textContent = t('revamp.stopSaveVideo');
    $('recording-status-bar').hidden = false;
    $('recording-status-text').textContent = t('revamp.recordingActive', {
      start: shortDateYear(recStartDate),
      end: shortDateYear(recEndDate)
    });

    // Start replay from the beginning of the selected interval
    currentDay = playbackDay = intervalStartDay;
    allMode = false;
    render();
    drawRecordingFrame();

    const stream = canvas.captureStream(30);
    recordingAudioDest?.stream.getAudioTracks().forEach(track => stream.addTrack(track));
    const failed = error => {
      if (error) console.error('Video recording failed', error);
      stream.getVideoTracks().forEach(track => track.stop());
      mediaRecorder = null;
      pause();
      showRecordingStatus(t('revamp.recordingFailed'));
    };

    const mimeType = pickSupportedMimeType(stream.getAudioTracks().length > 0);
    let localRecorder;
    try {
      localRecorder = mimeType ? new MediaRecorder(stream, {mimeType, videoBitsPerSecond: exportFormat === 'wide' ? 4500000 : 8000000}) : new MediaRecorder(stream);
    } catch (error) {
      failed(error);
      return;
    }
    mediaRecorder = localRecorder;
    let recordingBroke = false;
    localRecorder.onerror = event => { recordingBroke = true; failed(event.error); };
    localRecorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) localChunks.push(e.data);
    };
    localRecorder.onstop = () => {
      stream.getVideoTracks().forEach(track => track.stop());
      if (recordingBroke) return;
      if (!localChunks.length) { failed(); return; }
      const ext = (localRecorder.mimeType || '').includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(localChunks, {type: localRecorder.mimeType || 'video/webm'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${exportName}-${recStartDate}-to-${recEndDate}.${ext}`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showRecordingStatus(t('revamp.recordingSaved', {file: a.download}));
    };

    try {
      localRecorder.start(200);
    } catch (error) {
      failed(error);
      return;
    }
    play();
  }

  let recordingStatusTimer = null;
  function showRecordingStatus(message) {
    $('recording-status-bar').hidden = false;
    $('recording-status-text').textContent = message;
    clearTimeout(recordingStatusTimer);
    recordingStatusTimer = setTimeout(() => {
      if (!isRecordingVideo) $('recording-status-bar').hidden = true;
    }, 6000);
  }

  // File names carry the filters too: "eu-drone-incidents-romania-alert-…".
  const exportFileName = () => ['eu-drone-incidents', filterSlug(), exportFormat === 'wide' ? '' : exportFormat].filter(Boolean).join('-');

  function scheduleRecordingTail(duration) {
    recordingTailRemaining = duration;
    recordingTailDeadline = performance.now() + duration;
    const hold = () => {
      if (!recordingFinishing || recordingPausedForVisibility) return;
      drawRecordingFrame();
      recordingHoldFrame = requestAnimationFrame(hold);
    };
    recordingHoldFrame = requestAnimationFrame(hold);
    recordingEndTimer = setTimeout(() => finishVideoRecording(), duration);
  }

  function suspendVideoRecording() {
    if (!isRecordingVideo) return;
    recordingResumeToken++;
    // A second hide can arrive while an asynchronous resume is still pending.
    audioContext?.suspend().catch(() => {});
    if (recordingPausedForVisibility) return;
    recordingPausedForVisibility = true;
    cancelAnimationFrame(animationFrame);
    cancelAnimationFrame(recordingHoldFrame);
    animationFrame = recordingHoldFrame = null;
    lastFrameTime = null;
    if (recordingFinishing) {
      recordingTailRemaining = Math.max(0, recordingTailDeadline - performance.now());
      clearTimeout(recordingEndTimer);
      recordingEndTimer = null;
    }
    if (mediaRecorder?.state === 'recording') mediaRecorder.pause();
    // Suspending the audio clock above preserves every unfinished bell tail.
  }

  async function resumeVideoRecording() {
    if (!recordingPausedForVisibility) return;
    const token = ++recordingResumeToken;
    await audioContext?.resume().catch(() => {});
    if (token !== recordingResumeToken || !isRecordingVideo || document.hidden) return;
    if (mediaRecorder?.state === 'paused') mediaRecorder.resume();
    recordingPausedForVisibility = false;
    lastFrameTime = null;
    if (recordingFinishing) scheduleRecordingTail(recordingTailRemaining);
    else if (playing) animationFrame = requestAnimationFrame(tick);
  }

  function finishVideoRecording({drain = false} = {}) {
    if (!isRecordingVideo) return;
    if (drain) {
      if (recordingFinishing) return;
      recordingFinishing = true;
      // Capture the last day's entire 900 ms bell, excluding time spent hidden.
      scheduleRecordingTail(1100);
      return;
    }
    clearTimeout(recordingEndTimer);
    cancelAnimationFrame(recordingHoldFrame);
    recordingEndTimer = recordingHoldFrame = null;
    recordingFinishing = false;
    const wasSuspended = recordingPausedForVisibility;
    recordingPausedForVisibility = false;
    recordingResumeToken++;
    isRecordingVideo = false;
    setIntervalControlsDisabled(false);
    drawRecordingFrame();
    $('record-video-btn').classList.remove('recording');
    $('record-video-label').textContent = t('revamp.recordVideo');
    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    if (wasSuspended) {
      audioContext?.resume().catch(() => {});
      lastFrameTime = null;
      if (playing && !document.hidden) animationFrame = requestAnimationFrame(tick);
      else if (playing) pause();
    }
  }

  async function downloadSnapshotPNG() {
    await CHARTS.fontsReady();
    drawRecordingFrame();
    const {canvas} = createRecordingCanvas();
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${exportFileName()}-snapshot-${dayToDate(intervalStartDay)}-to-${dayToDate(allMode ? intervalEndDay : currentDay)}.png`;
    document.body.append(a);
    a.click();
    a.remove();
  }

  // The studio exports the whole selected interval, as its button says; Press exports
  // what is on screen, which during a paused replay stops at the playhead.
  function downloadIntervalCSV(pool = visibleEvents, endDay = allMode ? intervalEndDay : currentDay) {
    downloadRecordsCSV(pool, dayToDate(intervalStartDay), dayToDate(endDay), exportFileName());
  }

  function downloadRecordsCSV(pool, from, to, name) {
    const headers = ['id','startDate','endDate','dateLabel','dateBasis','countries','title','category','status','headline','tldr_description','attribution','uncertainty','impact','response','sources',
      'location','recordClass','recordType','stages','casualties','positions','page'];
    const csvEscape = val => {
      const str = String(val ?? '');
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = [headers.join(',')];
    pool.forEach(ev => {
      const copy = pageCopyFor(ev);
      const srcUrls = ev.sources.map(id => sources[id]?.url || id).join(' | ');
      rows.push([
        ev.id,
        ev.startDate,
        ev.endDate || ev.startDate,
        ev.dateLabel,
        ev.dateBasis,
        ev.countries,
        ev.title,
        ev.category,
        ev.status,
        copy.headline,
        copy.description,
        ev.attribution,
        ev.uncertainty,
        ev.impact,
        ev.response,
        srcUrls,
        ev.location,
        ev.recordClass,
        ev.recordType,
        ev.stages.join(' | '),
        ev.casualties === true ? 'yes' : '',
        // Approximate anchors, never measured coordinates: the precision comes along.
        ev.positions.map(position => `${position.lat} ${position.lng} (${position.precision}: ${position.label})`).join(' | '),
        ev.page ? `https://droneincidents.eu/${ev.page}` : ''
      ].map(csvEscape).join(','));
    });
    const blob = new Blob(['\uFEFF', rows.join('\n')], {type: 'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}-${from}-to-${to}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // About & Legend rendering
  const baseCount = events.filter(event => event.id.startsWith('E')).length;
  const eventCount = events.filter(event => event.recordClass === 'event').length;
  const candidateCount = events.filter(event => event.recordClass === 'candidate').length;
  const countryCount = new Set(events.flatMap(allCountriesOf)).size;

  // The project's authors and licence, linked inside translated sentences.
  const PROJECT_LINKS = {
    license: ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'],
    virgil: ['Virgil', 'https://github.com/virgil-ideas'],
    radu: ['Radu-Sebastian Amarie', 'https://github.com/eek'],
    github: ['GitHub', 'https://github.com/virgil-ideas/eu-drone-events-2026']
  };
  const withProjectLinks = key => escape(t(key)).replace(/\{(license|virgil|radu|github)\}/g, (_, name) =>
    `<a href="${PROJECT_LINKS[name][1]}" target="_blank" rel="noopener noreferrer">${PROJECT_LINKS[name][0]}</a>`);

  function renderAbout() {
    $('about-project-lead').innerHTML = withProjectLinks('about.project');
    $('about-project-reuse').innerHTML = withProjectLinks('about.projectReuse');
    $('press-project').innerHTML = withProjectLinks('about.project');
    $('press-credit-text').textContent = t('press.creditLine');
    const rows = [
      ['about.statTotal', events.length],
      ['about.statBase', baseCount],
      ['about.statAdded', eventCount - baseCount],
      ['about.statCandidates', candidateCount],
      ['about.statContexts', contexts.length],
      ['about.statSources', Object.keys(sources).length],
      ['about.statCutoff', longDate(cutoff)]
    ];
    $('register-summary').innerHTML = rows.map(([key, value]) => `<div><dt>${escape(t(key))}</dt><dd>${escape(typeof value === 'number' ? format.number.format(value) : value)}</dd></div>`).join('');
    $('about-replay').textContent = t('about.replay', {seconds: Math.round(totalDays / REPLAY_DAYS_PER_SECOND)});
    $('context-title').textContent = t('about.contextTitle', {n: contexts.length});
  }

  // ==========================================================================
  // Charts & figures: the register's numbers for the press, drawn from the same
  // records as the map. Each figure has a quotable sentence; each chart has a
  // takeaway, a table and PNG and CSV downloads. Share cards render in the
  // visitor's language for any country and month.
  // ==========================================================================
  const STATS = window.DRONE_STATS;
  const CHARTS = window.DRONE_CHARTS;
  const statsMonths = STATS.monthsBetween(events, cutoff);
  const dataYear = coverageYears;
  let chartsScope = '';
  let chartsRegistry = {};
  let chartsDirty = true;
  let chartsWidths = new Map();
  let chartsHashBefore = '';
  let shareFormat = 'square';
  let sharePeriod = 'year';
  let chartsScroll = 0;
  const monthDate = month => utcDate(`${month}-01`);
  const monthName = month => format.monthYear.format(monthDate(month));
  const capitalize = value => value.charAt(0).toLocaleUpperCase(locale) + value.slice(1);
  // Intl gives some country names with a lowercase article ("an Rómáin", "ir-Rumanija");
  // capitalise them where they start a label or sentence.
  const countryLabel = name => capitalize(countryName(name));
  const leading = (text, country) => country && text.startsWith(country) ? capitalize(text) : text;
  const shortRange = (from, to) => from === to ? shortDateYear(from) : formatRange(utcDate(from), utcDate(to));
  const monthEndDate = month => { const end = `${month}-${String(STATS.lastDayOf(month)).padStart(2, '0')}`; return end > cutoff ? cutoff : end; };
  // One record in 324 is 0.3%, not 0%.
  const share = (n, total) => (n && n / total < 0.01 ? format.percentFine : format.percent).format(total ? n / total : 0);
  const scopeSlug = () => (chartsScope || 'eu').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const scopedEvents = () => STATS.inScope(events, chartsScope);
  const shipsInScope = () => maritimeEscalation.records.filter(event => !chartsScope || STATS.countriesOf(event).includes(chartsScope));
  const shortMonth = (month, narrow = false) => `${(narrow ? format.monthNarrow : format.month).format(monthDate(month)).replace(/\.$/, '')} '${month.slice(2, 4)}`;

  // Counts in "By the numbers", the share cards and their sentences are register
  // records. When some of them have no confirmed foreign drone, the text says how many.
  const unconfirmedNote = n => n ? t('charts.tile.unconfirmed', {n}).replace(' ', '\u00a0') : '';
  const sentences = parts => parts.filter(Boolean).join(' ');

  // "from 1 January to 24 December 2026", or with both years across New Year.
  const periodStart = (from, to) => from.slice(0, 4) === to.slice(0, 4) ? format.dayMonth.format(utcDate(from)) : longDate(from);

  // The figures behind "By the numbers", each with a sentence that names the source.
  function figureTiles(records, scope, compact = false) {
    const k = STATS.keyFigures(records, cutoff, firstDateStr);
    const date = longDate(cutoff);
    const country = scope ? countryName(scope) : '';
    const scoped = (key, vars) => leading(t(scope ? `${key}Country` : key, {...vars, country}), country);
    const period = (from, n, unconfirmed, record = '') => sentences([
      scoped('charts.sentence.period', {n, start: periodStart(from, cutoff), date}), record,
      n === 1 && unconfirmed ? t('charts.sentence.unconfirmedOne') : unconfirmed ? t('charts.sentence.unconfirmed', {n: unconfirmed}) : ''
    ]);
    const tiles = [];
    // The records each figure counts, as a view the map can open.
    const countries = scope ? [scope] : [];
    tiles.push({id: 'total', view: {countries}, count: k.total, label: t('charts.tile.total', {year: coverageYears}), value: format.number.format(k.total),
      meta: [shortRange(k.firstDate, cutoff), unconfirmedNote(k.unconfirmed)].filter(Boolean).join(' · '),
      sentence: period(k.firstDate, k.total, k.unconfirmed)});

    const previousEnd = `${k.previousMonth}-${String(Math.min(Number(cutoff.slice(8)), STATS.lastDayOf(k.previousMonth))).padStart(2, '0')}`;
    const previousRange = shortRange(`${k.previousMonth}-01`, previousEnd);
    const compared = k.monthChange !== null
      ? t('charts.sentence.monthCompare', {delta: format.delta.format(k.monthChange), month: monthName(k.previousMonth), previous: k.previousSameDays})
      : k.previousSameDays ? t('charts.sentence.monthCounts', {month: monthName(k.previousMonth), previous: k.previousSameDays}) : '';
    tiles.push({id: 'month', view: {countries, from: `${k.month}-01`}, count: k.monthTotal, label: k.monthComplete ? capitalize(monthName(k.month)) : t('charts.tile.month', {month: monthName(k.month)}),
      value: format.number.format(k.monthTotal),
      meta: [k.monthChange === null ? '' : format.delta.format(k.monthChange), t('charts.tile.monthVs', {n: k.previousSameDays, range: previousRange}), unconfirmedNote(k.monthUnconfirmed)].filter(Boolean).join(' · '),
      // "It is the highest total" follows its own number, never the previous month's.
      sentence: sentences([period(`${k.month}-01`, k.monthTotal, k.monthUnconfirmed,
        k.monthIsRecord ? t(scope ? 'charts.sentence.monthRecordCountry' : 'charts.sentence.monthRecord') : ''), compared])});

    const {recentTotal: recent, previousTotal: previous, hasComparison, recentStart} = window.DRONE_TREND.rollingComparison(records, cutoff);
    if (hasComparison && recent + previous) {
      const pct = STATS.percentChange(recent, previous);
      const trendKey = pct ? (pct > 0 ? 'charts.sentence.trendUp' : 'charts.sentence.trendDown') : 'charts.sentence.trendCounts';
      tiles.push({id: 'trend', view: {countries, from: recentStart}, count: recent, label: t('charts.tile.trend'), value: pct === null ? format.number.format(recent) : format.delta.format(pct),
        meta: t('charts.tile.trendMeta', {recent, previous}),
        sentence: sentences([scoped(trendKey, {pct: format.percent.format(Math.abs(pct || 0)), date, recent, previous}), dailyReportsNote(records, scope)])});
    }

    const ships = maritimeEscalation.records.filter(event => !scope || STATS.countriesOf(event).includes(scope));
    if (ships.length) {
      const casualties = ships.filter(hasCasualties).length;
      tiles.push({id: 'ships', view: {countries, categories: ['maritime'], from: DARK_TURN_DATE}, count: ships.length, label: t('charts.tile.ships'), value: format.number.format(ships.length),
        meta: t('charts.tile.shipsMeta', {date: shortDate(DARK_TURN_DATE), n: casualties}),
        sentence: scoped('charts.sentence.ships', {n: ships.length, date: longDate(DARK_TURN_DATE), casualties: format.number.format(casualties)})});
    }
    if (compact) return tiles;

    // "0 of the 1 records" is no figure to quote.
    if (!scope || k.shotdown || k.total >= STATS.MIN_BASE) tiles.push({id: 'shotdown', view: {countries, only: ['with-shotdown']}, count: k.shotdown, label: t('charts.tile.shotdown'), value: format.number.format(k.shotdown),
      meta: [t('charts.tile.ofTotal', {total: k.total, n: k.total}), unconfirmedNote(k.shotdownUnconfirmed)].filter(Boolean).join(' · '),
      sentence: sentences([scoped('charts.sentence.shotdown', {n: k.shotdown, total: k.total, date}),
        k.shotdown === 1 && k.shotdownUnconfirmed ? t('charts.sentence.unconfirmedOne')
          : k.shotdownUnconfirmed ? t('charts.sentence.unconfirmed', {n: k.shotdownUnconfirmed}) : ''])});
    if (!scope || k.casualties || k.total >= STATS.MIN_BASE) tiles.push({id: 'casualties', view: {countries, only: ['casualties']}, count: k.casualties, label: t('charts.tile.casualties'), value: format.number.format(k.casualties),
      meta: t('charts.tile.casualtiesMeta'), sentence: scoped('charts.sentence.casualties', {n: k.casualties, total: k.total, date})});
    if (scope) {
      tiles.push({id: 'share', view: {countries}, count: k.total, label: t('charts.tile.share'), value: share(k.total, events.length),
        meta: t('charts.tile.shareMeta', {n: k.total, total: events.length}),
        sentence: leading(t('charts.sentence.share', {country, n: k.total, total: events.length, date, share: share(k.total, events.length)}), country)});
    } else {
      tiles.push({id: 'countries', label: t('charts.tile.countries'), value: format.number.format(k.countries.length),
        meta: k.countries.slice(0, 3).map(countryLabel).join(', ') + (k.countries.length > 3 ? ', …' : ''),
        sentence: t('charts.sentence.countries', {n: k.countries.length, date, list: format.and.format(k.countries.map(countryName))})});
    }
    if (k.latest) {
      const copy = pageCopyFor(k.latest);
      tiles.push({id: 'latest', view: {event: k.latest.id}, count: 1, label: t('charts.tile.latest'), value: shortDate(k.latest.startDate), meta: copy.headline, metaLang: copy.lang,
        sentence: scoped('charts.sentence.latest', {date: longDate(k.latest.startDate), headline: copy.headline})});
    }
    return tiles;
  }

  // The Greek military's daily reports start on 30 July, partway through the
  // comparison, and each day is a record. The trend's sentence gives the change
  // without them, or says how many of the records they are.
  function dailyReportsNote(records, scope) {
    const {recentTotal, previousTotal} = window.DRONE_TREND.rollingComparison(records, cutoff);
    const rest = window.DRONE_TREND.rollingComparison(records.filter(event => !STATS.isDailyReport(event)), cutoff);
    if (rest.recentTotal === recentTotal && rest.previousTotal === previousTotal) return '';
    const change = STATS.percentChange(rest.recentTotal, rest.previousTotal);
    if (change === null || scope) return t('charts.sentence.dailyShare', {n: recentTotal - rest.recentTotal, recent: recentTotal});
    return t('charts.sentence.withoutDaily', {delta: format.delta.format(change), recent: rest.recentTotal, previous: rest.previousTotal});
  }

  const tileHTML = tile => `<div class="figure-tile" data-tile="${tile.id}">
      <span class="figure-label">${escape(tile.label)}</span>
      <strong class="figure-value">${escape(tile.value)}</strong>
      <span class="figure-meta"${tile.metaLang ? ` lang="${tile.metaLang}"` : ''}>${escape(tile.meta)}</span>
      <p class="figure-sentence">${escape(tile.sentence)}</p>
      <div class="figure-actions">
        <button type="button" class="figure-copy" data-copy-sentence>${escape(t('charts.copySentence'))}</button>
        ${tile.count ? `<button type="button" class="figure-records" data-view="${escape(JSON.stringify(tile.view))}">${escape(t('charts.seeRecords', {n: tile.count}))}</button>` : ''}
      </div>
    </div>`;

  // "How many … in … from … to …?": any figure the tiles do not already give, with
  // the same sentence, records, link and file.
  const ask = {what: 'all', from: firstDateStr, to: cutoff};
  const ASK_GROUPS = {impact: OUTCOME_PRESETS.impact, quiet: OUTCOME_PRESETS.quiet};
  function askOptions() {
    const stages = STATS.STAGES.map(([stage]) => [`with-${stage}`, t(`charts.stage.${stage}`)]);
    return [['all', t('list.all')], ['impact', t('revamp.outcomeImpact')], ['quiet', t('revamp.outcomeQuiet')],
      ['maritime', t('charts.tile.ships')], ...stages, ['casualties', t('charts.tile.casualties')]];
  }
  function askView() {
    const only = Object.hasOwn(FACETS, ask.what) ? [ask.what] : [];
    const categories = ASK_GROUPS[ask.what] || (ask.what === 'maritime' ? ['maritime'] : []);
    return {countries: chartsScope ? [chartsScope] : [], categories, only, from: ask.from, to: ask.to};
  }
  function askRecords() {
    const {categories, only, from, to} = askView();
    return scopedEvents().filter(event => event.startDate >= from && event.startDate <= to
      && (!categories.length || categories.some(group => matchesCategoryGroup(event, group)))
      && only.every(facet => FACETS[facet].test(event)));
  }
  function askHTML() {
    return `<section class="stats-ask" aria-labelledby="ask-title">
      <div class="stats-section-head"><h3 id="ask-title">${escape(t('ask.title'))}</h3><p>${escape(t('ask.intro'))}</p></div>
      <div class="ask-fields">
        <label class="share-field"><span>${escape(t('ask.what'))}</span><select id="ask-what">${askOptions().map(([value, label]) => `<option value="${value}"${value === ask.what ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select></label>
        <label class="share-field"><span>${escape(t('charts.scope'))}</span><select id="ask-country">${$('stats-scope').innerHTML}</select></label>
        <label class="share-field"><span>${escape(t('revamp.intervalFrom'))}</span><input type="date" id="ask-from" min="${firstDateStr}" max="${cutoff}" value="${ask.from}"></label>
        <label class="share-field"><span>${escape(t('revamp.intervalTo'))}</span><input type="date" id="ask-to" min="${firstDateStr}" max="${cutoff}" value="${ask.to}"></label>
      </div>
      <div class="ask-answer" id="ask-answer" aria-live="polite"></div>
    </section>`;
  }
  function renderAsk() {
    const records = askRecords();
    const n = records.length;
    const unconfirmed = records.filter(window.DRONE_STATS.droneUnconfirmed).length;
    const what = askOptions().find(([value]) => value === ask.what)[1];
    const country = chartsScope ? countryLabel(chartsScope) : '';
    const values = {n, start: periodStart(ask.from, ask.to), date: longDate(ask.to)};
    const narrowed = ask.what !== 'all';
    // "Romania (Strikes & crashes): …" keeps every language's own sentence intact.
    const sentence = sentences([
      country ? t('charts.sentence.periodCountry', {...values, country: narrowed ? `${country} (${what})` : country})
        : `${narrowed ? `${what}: ` : ''}${t('charts.sentence.period', values)}`,
      n === 1 && unconfirmed ? t('charts.sentence.unconfirmedOne') : unconfirmed ? t('charts.sentence.unconfirmed', {n: unconfirmed}) : ''
    ]);
    $('ask-country').value = chartsScope;
    $('ask-answer').innerHTML = `<strong class="ask-value">${format.number.format(n)}</strong>
      <div class="ask-text"><p class="figure-sentence">${escape(sentence)}</p>
        <div class="figure-actions">
          <button type="button" class="figure-copy" data-copy-sentence>${escape(t('charts.copySentence'))}</button>
          ${n ? `<button type="button" class="figure-records" data-view="${escape(JSON.stringify(askView()))}">${escape(t('charts.seeRecords', {n}))}</button>` : ''}
          <button type="button" class="figure-copy" data-copy-link>${escape(t('view.copyLink'))}</button>
          ${n ? `<button type="button" class="figure-copy" id="ask-csv">${escape(t('charts.csv'))}</button>` : ''}
        </div>
      </div>`;
  }

  function renderPressFigures() {
    $('press-figures').innerHTML = figureTiles(events, '', true).map(tileHTML).join('');
  }

  // Each chart: what it shows, how to draw it at a width, and its table.
  function buildChartsRegistry() {
    const records = scopedEvents();
    const total = records.length;
    const place = chartsScope ? countryName(chartsScope) : '';
    const registry = {};
    const monthLabels = width => {
      const band = width / statsMonths.length;
      return statsMonths.map(month => shortMonth(month));
    };

    // Records per month, split by what happened.
    const series = STATS.monthly(records, statsMonths);
    const busiest = series.reduce((best, item) => item.total > best.total ? item : best, series[0]);
    const current = series.at(-1);
    const k = STATS.keyFigures(records, cutoff, firstDateStr);
    registry.monthly = {
      title: t('charts.monthly.title'),
      take: k.monthIsRecord
        ? t('charts.monthly.takeRecord', {month: capitalize(monthName(current.month)), n: current.total, date: shortDate(cutoff)})
        : t('charts.monthly.takeBusiest', {month: monthName(busiest.month), n: busiest.total}),
      legend: [{label: t('revamp.outcomeImpact'), color: CHARTS.C.impact}, {label: t('revamp.outcomeQuiet'), color: CHARTS.C.quiet}],
      note: [t('charts.monthly.note'), k.monthComplete ? '' : t('trend.partialNote', {month: capitalize(monthName(current.month)), date: shortDate(cutoff)})].filter(Boolean).join(' '),
      scene: width => {
        const labels = monthLabels(width);
        return CHARTS.columns({width, height: width < 480 ? 220 : 260, valueText: n => format.number.format(n), items: series.map((item, i) => ({
          label: labels[i], total: item.total,
          segments: [{value: item.impact, color: CHARTS.C.impact}, {value: item.quiet, color: CHARTS.C.quiet}],
          tip: t('charts.monthly.tip', {month: format.monthYear.format(monthDate(item.month)), n: item.total, impact: item.impact}),
          data: item.total ? {month: item.month} : {}
        }))});
      },
      table: () => ({headers: [t('charts.table.month'), t('charts.table.records'), t('charts.table.impact'), t('charts.table.quiet')],
        rows: series.map(item => [format.monthYear.format(monthDate(item.month)), item.total, item.impact, item.quiet]),
        links: series.map(item => item.total ? {month: item.month} : null)})
    };

    // What happened: records that include each stage.
    const stageRows = STATS.stages(records);
    const shotdown = stageRows.find(row => row.key === 'shotdown')?.count || 0;
    const recovery = stageRows.find(row => row.key === 'recovery')?.count || 0;
    const stageColor = {flight: colors.flight, alert: colors.alert, shotdown: colors.shotdown, crash: colors.crash, strike: colors.strike, recovery: colors.recovery, disposal: colors.disposal};
    registry.outcomes = {
      title: t('charts.outcomes.title'),
      take: t('charts.outcomes.take', {n: shotdown, total, recovery}),
      note: t('charts.outcomes.note'),
      legend: [],
      scene: width => CHARTS.rankedBars({width, max: total, rows: stageRows.map(row => ({
        label: t(`charts.stage.${row.key}`), value: row.count, dot: stageColor[row.key],
        valueText: `${format.number.format(row.count)} · ${share(row.count, total)}`,
        tip: t('charts.stage.tip', {stage: t(`charts.stage.${row.key}`), n: row.count, total, share: share(row.count, total)}),
        data: row.count ? {only: `with-${row.key}`} : {}
      }))}),
      table: () => ({headers: [t('charts.table.stage'), t('charts.table.records'), t('charts.table.share')],
        rows: stageRows.map(row => [t(`charts.stage.${row.key}`), row.count, share(row.count, total)]),
        links: stageRows.map(row => row.count ? {only: `with-${row.key}`} : null)})
    };

    // Countries: one small chart each, all on the same scale.
    const countryRows = STATS.byCountry(events, statsMonths);
    const leader = countryRows[0];
    const scopedRow = countryRows.find(row => row.country === chartsScope);
    registry.countries = {
      title: t('charts.countries.title'),
      take: scopedRow
        ? leading(t('charts.countries.takeScope', {country: place, n: scopedRow.total, total: events.length, share: share(scopedRow.total, events.length)}), place)
        : leading(t('charts.countries.take', {country: countryName(leader.country), n: leader.total, total: events.length, share: share(leader.total, events.length)}), countryName(leader.country)),
      note: t('charts.countries.note', {start: monthName(statsMonths[0]), month: monthName(statsMonths.at(-1))}),
      legend: [],
      scene: width => CHARTS.smallMultiples({width, firstLabel: shortMonth(statsMonths[0]), lastLabel: shortMonth(statsMonths.at(-1)),
        rows: countryRows.map(row => ({label: `${flagEmoji(row.country)} ${countryLabel(row.country)}`, total: row.total, totalText: format.number.format(row.total),
          values: row.months, dim: Boolean(chartsScope) && row.country !== chartsScope, country: row.country,
          data: i => row.months[i] ? {month: statsMonths[i], country: row.country} : {}})),
        tipFor: (row, i) => leading(t('charts.countries.tip', {country: countryName(row.country), month: format.monthYear.format(monthDate(statsMonths[i])), n: row.values[i]}), countryName(row.country))}),
      table: () => ({headers: [t('charts.table.country'), t('charts.table.records'), ...statsMonths.map(month => shortMonth(month))],
        rows: countryRows.map(row => [countryLabel(row.country), row.total, ...row.months]),
        links: countryRows.map(row => ({country: row.country}))})
    };

    // Every day of the year.
    const days = STATS.daily(records, cutoff, firstDateStr);
    const activeDays = days.filter(day => day.n).length;
    const busiestDay = days.reduce((best, day) => day.n > best.n ? day : best, days[0]);
    registry.calendar = {
      title: t('charts.calendar.title'),
      take: busiestDay.n ? t('charts.calendar.take', {days: activeDays, totalDays: days.length, date: longDate(busiestDay.date), n: busiestDay.n}) : '',
      note: '',
      legend: [{label: '0', color: CHARTS.C.empty}, ...CHARTS.C.ramp.map((color, i) => ({label: i === 3 ? '4+' : String(i + 1), color}))],
      legendTitle: t('charts.calendar.legend'),
      scene: width => CHARTS.calendar({width, days, monthLabel: month => capitalize(monthName(month)),
        tipFor: day => day.n ? t('charts.calendar.tip', {date: longDate(day.date), n: day.n}) : t('charts.calendar.tipNone', {date: longDate(day.date)})}),
      table: () => ({headers: [t('charts.table.date'), t('charts.table.records'), t('charts.table.ids')],
        rows: days.filter(day => day.n).map(day => [day.date, day.n, day.ids.join(' ')]),
        links: days.filter(day => day.n).map(day => ({day: day.date}))})
    };

    // Black Sea ship incidents.
    const shipItems = STATS.ships(shipsInScope());
    if (shipItems.length) {
      const casualties = shipItems.filter(item => item.casualties).length;
      const end = shipItems.at(-1).date > cutoff ? shipItems.at(-1).date : cutoff;
      const ticks = [];
      for (let time = Date.parse(`${DARK_TURN_DATE}T00:00:00Z`); time <= Date.parse(`${end}T00:00:00Z`); time += 14 * DAY) {
        const date = new Date(time).toISOString().slice(0, 10);
        ticks.push({date, text: shortDate(date)});
      }
      const acrossYears = end.slice(0, 4) !== DARK_TURN_DATE.slice(0, 4);
      const status = item => [t(item.confirmed ? 'charts.ships.confirmed' : 'charts.ships.unconfirmed'), item.casualties ? t('charts.ships.casualties') : ''].filter(Boolean).join(' · ');
      registry.ships = {
        title: t('charts.ships.title'),
        take: t('charts.ships.take', {n: shipItems.length, date: longDate(DARK_TURN_DATE), casualties: format.number.format(casualties)}),
        note: t('charts.ships.note', {date: longDate(DARK_TURN_DATE)}),
        legend: [{label: t('charts.ships.confirmed'), color: CHARTS.C.impact, kind: 'dot'}, {label: t('charts.ships.unconfirmed'), color: CHARTS.C.impact, kind: 'ring'}, {label: t('charts.ships.casualties'), color: CHARTS.C.impact, kind: 'halo'}],
        scene: width => CHARTS.shipRows({width, start: DARK_TURN_DATE, end, ticks, items: shipItems.map(item => ({
          ...item, code: COUNTRY_CODES[item.country] || '', dateText: acrossYears ? shortDateYear(item.date) : shortDate(item.date),
          tip: `${item.name} · ${longDate(item.date)} · ${status(item)}`
        }))}),
        table: () => ({headers: [t('charts.table.date'), t('charts.table.vessel'), t('charts.table.country'), t('charts.table.status'), t('charts.table.ids')],
          rows: shipItems.map(item => [item.date, item.name, countryLabel(item.country), status(item), item.id]),
          links: shipItems.map(item => ({event: item.id}))})
      };
    }

    // Sourcing: sources per record and the most cited publishers.
    const sourcing = STATS.sourcing(records, sources);
    const binLabel = size => size === 5 ? t('charts.sources.binMore', {n: 5}) : t('charts.sources.bin', {n: size});
    registry.sources = {
      title: t('charts.sources.title'),
      take: t('charts.sources.take', {n: sourcing.multiple, total, share: share(sourcing.multiple, total)}),
      note: t('charts.sources.note'),
      legend: [],
      scene: width => CHARTS.columns({width, height: 236, valueText: n => format.number.format(n), items: sourcing.bins.map(bin => ({
        label: bin.size === 5 ? '5+' : String(bin.size), total: bin.count,
        segments: [{value: bin.count, color: CHARTS.C.teal}],
        tip: t('charts.sources.tip', {size: binLabel(bin.size), n: bin.count})
      }))}),
      table: () => ({headers: [t('charts.table.sources'), t('charts.table.records'), t('charts.table.share')],
        rows: sourcing.bins.map(bin => [binLabel(bin.size), bin.count, share(bin.count, total)])})
    };
    const publishers = sourcing.publishers.slice(0, 8);
    registry.publishers = {
      title: t('charts.sources.publishersTitle'),
      take: '',
      note: '',
      legend: [],
      scene: width => CHARTS.rankedBars({width, rows: publishers.map(row => ({
        label: row.name, value: row.count, valueText: format.number.format(row.count),
        tip: t('charts.sources.publisherTip', {publisher: row.name, n: row.count})
      }))}),
      table: () => ({headers: [t('charts.table.publisher'), t('charts.table.records')], rows: sourcing.publishers.map(row => [row.name, row.count])})
    };
    return registry;
  }

  const flagEmoji = country => COUNTRY_CODES[country] ? [...COUNTRY_CODES[country]].map(c => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65)).join('') : '';

  function legendHTML(entry) {
    if (!entry.legend?.length) return '';
    const key = item => item.kind === 'ring' ? `<i class="legend-ring" style="--key:${item.color}"></i>`
      : item.kind === 'halo' ? `<i class="legend-halo" style="--key:${item.color}"></i>`
      : item.kind === 'dot' ? `<i class="legend-dot" style="--key:${item.color}"></i>`
      : `<i class="legend-swatch" style="--key:${item.color}"></i>`;
    return `<div class="stats-legend">${entry.legendTitle ? `<span class="stats-legend-title">${escape(entry.legendTitle)}</span>` : ''}${entry.legend.map(item => `<span>${key(item)}${escape(item.label)}</span>`).join('')}</div>`;
  }

  function cardHTML(id, {wide = false} = {}) {
    const entry = chartsRegistry[id];
    if (!entry) return '';
    return `<article class="stats-card${wide ? ' wide' : ''}" data-chart="${id}" aria-labelledby="chart-${id}-title">
      <header class="stats-card-head">
        <h3 id="chart-${id}-title">${escape(entry.title)}</h3>
        ${entry.take ? `<p class="stats-take">${escape(entry.take)}</p>` : ''}
      </header>
      ${legendHTML(entry)}
      <div class="stats-figure" data-figure="${id}"></div>
      <div class="stats-table" data-table="${id}" hidden></div>
      <footer class="stats-card-foot">
        ${entry.note ? `<p class="stats-note">${escape(entry.note)}</p>` : '<span></span>'}
        <div class="stats-tools" role="group" aria-label="${escape(entry.title)}">
          <button type="button" data-chart-act="png" title="${escape(t('charts.pngTitle'))}">${escape(t('charts.png'))}</button>
          <button type="button" data-chart-act="csv" title="${escape(t('charts.csvTitle'))}">${escape(t('charts.csv'))}</button>
          <button type="button" data-chart-act="table" aria-pressed="false" title="${escape(t('charts.tableTitle'))}">${escape(t('charts.table'))}</button>
        </div>
      </footer>
    </article>`;
  }

  function renderChartsView() {
    renderPressFigures();
    if (!$('stats-dialog').open) { chartsDirty = true; return; }
    chartsDirty = false;
    const countries = STATS.byCountry(events, statsMonths);
    $('stats-scope').innerHTML = `<option value="">${escape(t('charts.scopeAll'))}</option>`
      + countries.map(row => `<option value="${escape(row.country)}">${escape(countryLabel(row.country))} (${format.number.format(row.total)})</option>`).join('');
    $('stats-scope').value = chartsScope;
    const records = scopedEvents();
    $('stats-sub').textContent = t('charts.sub', {n: records.length, range: dateRange(firstDateStr, cutoff)});
    chartsRegistry = buildChartsRegistry();
    chartsWidths = new Map();
    $('stats-body').innerHTML = `
      <section class="stats-numbers" aria-labelledby="stats-numbers-title">
        <div class="stats-section-head">
          <h3 id="stats-numbers-title">${escape(t('charts.numbersTitle'))}</h3>
          <p>${escape(t('charts.numbersIntro'))}</p>
        </div>
        <div class="figure-grid">${figureTiles(records, chartsScope).map(tileHTML).join('')}</div>
      </section>
      ${askHTML()}
      <p class="stats-hint">${escape(t('charts.mapHint'))}</p>
      <div class="stats-grid">
        ${cardHTML('monthly', {wide: true})}
        ${cardHTML('countries', {wide: true})}
        ${cardHTML('outcomes')}
        ${cardHTML('sources')}
        ${cardHTML('ships', {wide: true})}
        ${cardHTML('calendar', {wide: true})}
        ${cardHTML('publishers', {wide: true})}
        ${shareCardHTML()}
      </div>
      <p class="stats-foot">${escape(t('sidebar.foot'))} ${escape(t('press.creditLine'))} · ${escape(t('charts.dataTo', {date: longDate(cutoff)}))}</p>`;
    renderAsk();
    drawCharts();
    renderShareCard();
  }

  function setChartsScope(country) {
    chartsScope = country;
    const scroll = $('stats-body').scrollTop;
    renderChartsView();
    $('stats-body').scrollTop = scroll;
  }

  function drawCharts() {
    for (const figure of $('stats-body').querySelectorAll('[data-figure]')) {
      const id = figure.dataset.figure;
      const width = Math.floor(figure.clientWidth);
      if (!width || chartsWidths.get(id) === width) continue;
      chartsWidths.set(id, width);
      figure.innerHTML = CHARTS.toSVG(chartsRegistry[id].scene(width), chartsRegistry[id].take || chartsRegistry[id].title);
    }
  }

  function chartTableHTML(id) {
    const {headers, rows, links = []} = chartsRegistry[id].table();
    const cell = value => typeof value === 'number' ? format.number.format(value) : escape(value);
    const first = (value, link) => link
      ? `<button type="button" class="table-link hit" ${Object.entries(link).map(([key, target]) => `data-${key}="${escape(target)}"`).join(' ')}>${cell(value)}</button>`
      : cell(value);
    return `<table><thead><tr>${headers.map(header => `<th scope="col">${escape(header)}</th>`).join('')}</tr></thead><tbody>${rows.map((row, r) => `<tr>${row.map((value, i) => i ? `<td>${cell(value)}</td>` : `<th scope="row">${first(value, links[r])}</th>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const csvCell = value => {
    const str = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  async function chartAction(id, action, button) {
    const entry = chartsRegistry[id];
    const name = `droneincidents-eu-${id}-${scopeSlug()}-${cutoff}`;
    if (action === 'table') {
      const table = $('stats-body').querySelector(`[data-table="${id}"]`);
      const open = table.hidden;
      if (open) table.innerHTML = chartTableHTML(id);
      table.hidden = !open;
      button.setAttribute('aria-pressed', String(open));
    } else if (action === 'csv') {
      const {headers, rows} = entry.table();
      downloadBlob(new Blob(['﻿', [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\n')], {type: 'text/csv;charset=utf-8'}), `${name}.csv`);
    } else if (action === 'png') {
      button.disabled = true;
      try {
        const title = chartsScope ? `${entry.title} · ${countryLabel(chartsScope)}` : entry.title;
        const canvas = await CHARTS.chartImage(entry.scene(1100), {
          title, subtitle: entry.take, legend: entry.legend || [], legendTitle: entry.legendTitle,
          notes: [entry.note, t('sidebar.foot')].filter(Boolean),
          credit: `${t('press.creditLine')} · ${t('charts.dataTo', {date: longDate(cutoff)})}`
        });
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (blob) downloadBlob(blob, `${name}.png`);
      } finally {
        button.disabled = false;
      }
    }
  }

  // Share cards: one number for a country and period, drawn on a canvas.
  function shareCardHTML() {
    const months = [...statsMonths].reverse();
    return `<article class="stats-card wide share-card" data-share aria-labelledby="share-title">
      <header class="stats-card-head">
        <h3 id="share-title">${escape(t('charts.share.title'))}</h3>
        <p class="stats-take">${escape(t('charts.share.intro'))}</p>
      </header>
      <div class="share-layout">
        <div class="share-controls">
          <label class="share-field"><span>${escape(t('charts.share.period'))}</span>
            <select id="share-period">
              <option value="year">${escape(t('charts.share.year', {year: dataYear}))}</option>
              ${months.map(month => `<option value="${month}"${month === sharePeriod ? ' selected' : ''}>${escape(capitalize(format.monthYear.format(monthDate(month))))}</option>`).join('')}
            </select>
          </label>
          <div class="share-field" role="group" aria-labelledby="share-format-label">
            <span id="share-format-label">${escape(t('charts.share.format'))}</span>
            <div class="share-formats">
              ${['square', 'story'].map(name => `<button type="button" data-share-format="${name}" aria-pressed="${shareFormat === name}">${escape(t(`charts.share.${name}`))}</button>`).join('')}
            </div>
          </div>
          <button type="button" id="share-download" class="share-download" disabled>${escape(t('charts.share.download'))}</button>
        </div>
        <div class="share-preview" data-format="${shareFormat}"><canvas id="share-canvas" role="img"></canvas></div>
      </div>
    </article>`;
  }

  function shareCardModel() {
    const period = $('share-period')?.value || 'year';
    const records = scopedEvents();
    const counted = period === 'year' ? records : records.filter(event => event.startDate.startsWith(period));
    const countedIds = new Set(counted.map(event => event.id));
    const n = counted.length;
    let detail = period === 'year' ? dateRange(firstDateStr, cutoff) : dateRange(`${period}-01`, monthEndDate(period));
    if (period !== 'year') {
      const previous = STATS.previousMonth(period);
      const partial = monthEndDate(period) === cutoff && Number(cutoff.slice(8)) < STATS.lastDayOf(period);
      const before = records.filter(event => event.startDate.startsWith(previous) && (!partial || Number(event.startDate.slice(8)) <= Number(cutoff.slice(8)))).length;
      const change = STATS.percentChange(n, before);
      if (change !== null) {
        detail += ` · ${t(partial ? 'charts.share.vsSameDays' : 'charts.share.vsMonth', {delta: format.delta.format(change), month: monthName(previous)})}`;
      } else if (before) {
        const lastDay = String(Math.min(partial ? Number(cutoff.slice(8)) : 31, STATS.lastDayOf(previous))).padStart(2, '0');
        detail += ` · ${t('charts.tile.monthVs', {n: before, range: partial ? shortRange(`${previous}-01`, `${previous}-${lastDay}`) : monthName(previous)})}`;
      }
    }
    const unconfirmed = counted.filter(STATS.droneUnconfirmed).length;
    if (unconfirmed) detail += ` · ${unconfirmedNote(unconfirmed)}`;
    const impact = counted.filter(event => STATS.outcomeOf(event) === 'impact').length;
    // A handful of records gets its real outcomes: "Shot down 1" says what happened,
    // where "Strikes & crashes 1" would suggest something it was not.
    const outcomes = new Map();
    counted.forEach(event => outcomes.set(event.category, (outcomes.get(event.category) || 0) + 1));
    const breakdown = outcomes.size && outcomes.size <= 2
      ? [...outcomes].map(([category, count]) => ({label: categoryLabel(category), valueText: format.number.format(count)}))
      : [{label: t('revamp.outcomeImpact'), valueText: format.number.format(impact)},
        {label: t('revamp.outcomeQuiet'), valueText: format.number.format(n - impact)}];
    const periodLabel = period === 'year' ? dataYear : format.monthYear.format(monthDate(period));
    return {
      format: shareFormat,
      brand: 'droneincidents.eu',
      eyebrow: `${(chartsScope ? countryName(chartsScope) : t('charts.scopeAll'))} · ${periodLabel}`.toLocaleUpperCase(locale),
      value: format.number.format(n),
      label: t('charts.share.label', {n}),
      detail,
      months: STATS.monthly(records, statsMonths).map((item, i) => ({
        label: format.month.format(monthDate(item.month)).replace(/\.$/, ''),
        initial: format.monthNarrow.format(monthDate(item.month)),
        year: i === 0 || item.month.endsWith('-01') ? item.month.slice(0, 4) : '',
        value: item.total, valueText: format.number.format(item.total),
        highlight: period === 'year' || item.month === period
      })),
      breakdown,
      map: {
        bounds: CHARTS.mapBounds(events.flatMap(event => event.positions), 1.2, 2),
        outline: window.DRONE_GEO,
        labels: COUNTRY_LABELS.map(label => ({...label, text: mapLabel(label)})),
        points: events.flatMap(event => event.positions.map(position => ({lat: position.lat, lng: position.lng, hot: countedIds.has(event.id)})))
      },
      credit: t('press.creditLine'),
      dataNote: t('charts.dataTo', {date: shortDateYear(cutoff)}),
      honesty: t('sidebar.foot')
    };
  }

  let shareDrawToken = 0;
  async function renderShareCard() {
    const canvas = $('share-canvas');
    const download = $('share-download');
    if (!canvas || !download) return;
    download.disabled = true;
    const token = ++shareDrawToken;
    const model = shareCardModel();
    const scratch = document.createElement('canvas');
    try {
      await CHARTS.drawShareCard(scratch, model);
    } catch (error) {
      console.error('Share card rendering failed', error);
      return;
    }
    if (token !== shareDrawToken) return;
    canvas.width = scratch.width;
    canvas.height = scratch.height;
    canvas.getContext('2d').drawImage(scratch, 0, 0);
    canvas.setAttribute('aria-label', `${model.eyebrow}: ${model.value} ${model.label}. ${model.detail}`);
    canvas.parentElement.dataset.format = model.format;
    download.disabled = false;
  }

  // Leave the charts as a step in the history: Back returns to the same place.
  function leaveChartsFor(action, opensRecord = false) {
    chartsScroll = $('stats-body').scrollTop;
    history.pushState(opensRecord ? {panel: true} : null, '', opensRecord ? location.href : `${location.pathname}${location.search}`);
    $('stats-dialog').close();
    $('press-dialog').close();
    $('trend-dialog').close();
    action();
  }

  function showChartRecordsOnMap({day, month, country, event, only}) {
    leaveChartsFor(() => {
      if (event) { selectEvent(event); return; }
      const place = country || chartsScope;
      openView({
        countries: place ? [place] : [], only: only ? [only] : [],
        from: day || (month ? `${month}-01` : firstDateStr), to: day || (month ? monthEndDate(month) : cutoff)
      });
      if (window.innerWidth <= 860) setMobileView('map');
    }, Boolean(event));
  }

  // The records a figure counts, in the feed and on the map.
  function showFigureRecords(view) {
    leaveChartsFor(() => {
      if (view.event) { selectEvent(view.event); return; }
      openView(view);
      if (window.innerWidth <= 860) setMobileView('feed', 'incidents');
    }, Boolean(view.event));
  }

  function openCharts() {
    pause();
    if (!$('stats-dialog').open) {
      chartsHashBefore = location.hash === '#stats' ? '' : location.hash.slice(1);
      $('stats-dialog').showModal();
    }
    setHash('stats');
    renderChartsView();
    $('stats-body').scrollTop = chartsScroll;
    chartsScroll = 0;
  }

  function renderLegend() {
    const sharedLegendLabels = {shotdown: 'legend.shotdownEngaged', explosion: 'legend.strikeExplosion'};
    // The open studio covers the map's own legend, so it carries a copy.
    $('map-legend').innerHTML = $('studio-legend').innerHTML = Object.keys(colors)
      .filter(key => key !== 'engaged' && key !== 'strike')
      .map(key => `<span><i style="background:${colors[key]}"></i>${escape(sharedLegendLabels[key] ? t(sharedLegendLabels[key]) : categoryLabel(key))}</span>`).join('');
  }

  function renderMonthLabels() {
    const labels = document.querySelector('.month-labels');
    if (!labels) return;
    const monthGap = labels.offsetWidth * 28 * DAY / Math.max(DAY, lastTime - firstTime);
    const narrow = monthGap < 56;
    const stride = Math.max(1, Math.ceil(33 / Math.max(1, monthGap)));
    labels.innerHTML = months.map((month, i) => {
      if (i % stride !== 0 && !month.endsWith('-01') && i !== months.length - 1) return '';
      if (i !== months.length - 1 && i > 0 && months.length - 1 - i < stride && !month.endsWith('-01')) return '';
      const time = monthStart(i).getTime();
      const left = (time - firstTime) / Math.max(DAY, lastTime - firstTime) * 100;
      return `<span style="left:${left}%;${left > 95 ? 'transform:translateX(-100%)' : ''}">${escape(shortMonth(month, narrow).toLocaleUpperCase(locale))}</span>`;
    }).join('');
  }

  function applyStaticText() {
    document.documentElement.lang = lang;
    $('language-code').textContent = lang.toUpperCase();
    // Phones stack the two halves of the name, without the slash between them.
    $('brand-secondary').innerHTML = escape(t('brand.secondary')).replace(/^\/\s*/, '<span class="brand-slash">/ </span>');
    document.title = t('meta.title');
    document.querySelector('meta[name="description"]').content = t('meta.description');
    document.querySelectorAll('[data-i18n]').forEach(element => { element.textContent = t(element.dataset.i18n); });
    document.querySelectorAll('[data-i18n-aria]').forEach(element => element.setAttribute('aria-label', t(element.dataset.i18nAria)));
    document.querySelectorAll('[data-i18n-title]').forEach(element => { element.title = t(element.dataset.i18nTitle); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(element => { element.placeholder = t(element.dataset.i18nPlaceholder); });
    const zoomIn = zoomControl.getContainer().querySelector('.leaflet-control-zoom-in');
    const zoomOut = zoomControl.getContainer().querySelector('.leaflet-control-zoom-out');
    zoomIn.title = t('zoom.in'); zoomIn.setAttribute('aria-label', t('zoom.in'));
    zoomOut.title = t('zoom.out'); zoomOut.setAttribute('aria-label', t('zoom.out'));
  }

  function localize() {
    applyStaticText();
    setFeedMode(feedMode);
    $('record-video-label').textContent = t(isRecordingVideo ? 'revamp.stopSaveVideo' : 'revamp.recordVideo');
    $('cutoff-label').textContent = shortDate(cutoff);
    $('country-total').textContent = format.number.format(countryCount);
    $('record-total').textContent = format.number.format(events.length);
    renderContexts();
    populateFilterDropdowns();
    labelMonthPresets();
    renderLegend();
    renderMonthLabels();
    renderAbout();
    renderChartsView();
    renderMaritimeDialog();
    scheduleTopbarFit();
    renderTrend();
    renderCumulative();
    labelMarkers();
    labelAreas();
    updatePlayButton();
    updateSoundButton();
    render();
    renderUpdatesStrip();
    if (selectedId && !$('detail').hidden) renderDetail(events.find(event => event.id === selectedId));
    else if (listPanel && !$('detail').hidden) renderListPanel();
    else if (openAreaId && !$('detail').hidden) renderArea(AREAS.find(area => area.id === openAreaId));
    document.documentElement.removeAttribute('data-i18n-pending');
  }

  // Only the last language picked applies, however slowly an earlier one loads.
  let languageRequest = 0;
  async function changeLanguage(code) {
    if (!Object.hasOwn(LANGUAGES, code)) return;
    const request = ++languageRequest;
    if (code === lang) return;
    const loaded = await loadLanguage(code);
    if (request !== languageRequest) return;
    if (!loaded) { $('language').value = lang; return; }
    try { localStorage.setItem(LANGUAGE_KEY, code); } catch { /* Ignore */ }
    // An earlier shared URL may have set a session override. A deliberate language
    // change supersedes it, including switching back to English.
    try { sessionStorage.removeItem(LANGUAGE_KEY); } catch { /* Ignore */ }
    const url = new URL(location.href);
    if (code === 'en') url.searchParams.delete('lang');
    else url.searchParams.set('lang', code);
    history.replaceState(history.state, '', url);
    addressLanguage = url.searchParams.get('lang');
    configureLanguage(code);
    localize();
    $('announcer').textContent = LANGUAGES[code];
  }

  // Event Listeners
  $('language').innerHTML = Object.entries(LANGUAGES).map(([code, name]) => `<option value="${code}" lang="${code}">${escape(name)}</option>`).join('');
  $('language').value = lang;
  $('language').addEventListener('change', event => changeLanguage(event.target.value));
  $('timeline-range').max = totalDays;
  $('timeline-range').value = totalDays;
  $('interval-start').min = firstDateStr;
  $('interval-start').max = cutoff;
  $('interval-start').value = firstDateStr;
  $('interval-end').min = firstDateStr;
  $('interval-end').max = cutoff;
  $('interval-end').value = cutoff;

  function renderContexts() {
    $('context-records').innerHTML = contexts.map(c => `<details><summary lang="en"><strong>${c.id}</strong> · ${escape(c.countries)}</summary><div lang="en"><p class="context-meta">${escape(c.dateLabel)} · ${escape(c.status)}</p><p>${escape(c.vehicle)}</p>${c.attribution ? `<p>${escape(c.attribution)}</p>` : ''}<p>${escape(c.deduplication)}</p>${c.uncertainty ? `<p>${escape(c.uncertainty)}</p>` : ''}</div>${sourceLinks(c.sources)}</details>`).join('');
  }

  // Feed Mode Switching: Latest Incidents vs News Articles
  function setFeedMode(mode) {
    const changed = mode !== feedMode;
    feedMode = mode;
    $('tab-incidents').classList.toggle('active', mode === 'incidents');
    $('tab-incidents').setAttribute('aria-pressed', String(mode === 'incidents'));
    $('tab-news').classList.toggle('active', mode === 'news');
    $('tab-news').setAttribute('aria-pressed', String(mode === 'news'));
    $('event-list').hidden = mode !== 'incidents';
    $('news-list').hidden = mode !== 'news';
    renderBanner();
    if (changed) $('feed-scroll').scrollTop = 0;
    syncAddress();
    $('list-title').textContent = mode === 'incidents'
      ? t('revamp.listTitleIncidents')
      : t('revamp.listTitleNews');
    if (mode === 'news') renderNewsList();
    syncMobileTabs();
  }
  $('tab-incidents').addEventListener('click', () => setFeedMode('incidents'));
  $('tab-news').addEventListener('click', () => setFeedMode('news'));

  // Search & Filter Listeners
  let searchFitTimer = null;
  function fitSearchResults() {
    clearTimeout(searchFitTimer);
    searchFitTimer = setTimeout(() => {
      if (!searchQuery || !visibleEvents.length || playing) return;
      if (!$('map').clientHeight) { pendingMapFit = true; return; }
      const view = map.getBounds();
      if (!visibleEvents.some(event => event.positions.some(position => view.contains([position.lat, position.lng])))) fitEvents(visibleEvents);
    }, 500);
  }
  $('feed-search').addEventListener('input', e => {
    searchQuery = e.target.value.trim();
    $('clear-search').hidden = !searchQuery;
    render();
    fitSearchResults();
  });
  $('clear-search').addEventListener('click', () => {
    searchQuery = '';
    $('feed-search').value = '';
    $('clear-search').hidden = true;
    render();
    $('feed-search').focus();
  });
  $('mobile-filter-toggle').addEventListener('click', () => {
    const isOpen = $('filter-selects').classList.toggle('mobile-open');
    $('mobile-filter-toggle').setAttribute('aria-expanded', String(isOpen));
  });
  $('outcome-presets').addEventListener('click', e => {
    const option = e.target.closest('.outcome-option');
    if (!option) return;
    const groups = OUTCOME_PRESETS[option.dataset.outcome];
    selectedCategories = groups && !sameSet(selectedCategories, groups) ? new Set(groups) : new Set();
    render();
    fitEvents();
  });
  $('category-chips').addEventListener('click', e => {
    const chip = e.target.closest('.filter-chip');
    if (!chip) return;
    selectedCategories = toggleIn(selectedCategories, chip.dataset.category);
    render();
    fitEvents();
  });
  $('country-chips').addEventListener('click', e => {
    const chip = e.target.closest('.filter-chip');
    if (!chip) return;
    selectedCountries = chip.dataset.country ? toggleIn(selectedCountries, chip.dataset.country) : new Set();
    render();
    fitEvents();
  });
  // A mouse wheel scrolls a chip row sideways.
  document.querySelectorAll('.chip-scroll').forEach(row => row.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) >= Math.abs(e.deltaY) || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft += e.deltaY;
    e.preventDefault();
  }, {passive: false}));
  $('copy-view-link').addEventListener('click', event => copyFrom(event.currentTarget, viewLink({...currentView(), to: shownEnd()})));
  $('banner-csv').addEventListener('click', () => downloadIntervalCSV());
  $('reset-all-filters').addEventListener('click', () => {
    $('filter-selects').classList.remove('mobile-open');
    $('mobile-filter-toggle').setAttribute('aria-expanded', 'false');
    showAll();
  });

  // Black Sea Maritime Escalation ("When Things Took a Dark Turn") Listeners
  const BANNER_KEY = 'drone-events-banner-collapsed';
  function setBannerCollapsed(collapsed, remember = true) {
    $('maritime-turn-banner').classList.toggle('collapsed', collapsed);
    const toggle = $('toggle-maritime-banner');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.textContent = collapsed ? '+' : '▾';
    if (!remember) return;
    try { localStorage.setItem(BANNER_KEY, collapsed ? '1' : ''); } catch { /* It opens again next time. */ }
  }
  try { if (localStorage.getItem(BANNER_KEY)) setBannerCollapsed(true, false); } catch { /* Start open. */ }
  $('toggle-maritime-banner').addEventListener('click', () => {
    setBannerCollapsed(!$('maritime-turn-banner').classList.contains('collapsed'));
  });
  $('focus-maritime-btn').addEventListener('click', () => focusMaritimeEscalation(false));
  $('replay-maritime-btn').addEventListener('click', () => focusMaritimeEscalation(true));
  $('open-maritime-modal-btn').addEventListener('click', () => {
    pause();
    $('maritime-dialog').showModal();
  });
  $('maritime-turn-btn').addEventListener('click', () => {
    pause();
    $('maritime-dialog').showModal();
  });
  $('close-maritime').addEventListener('click', () => $('maritime-dialog').close());
  $('modal-filter-maritime-btn').addEventListener('click', () => {
    $('maritime-dialog').close();
    focusMaritimeEscalation(false);
  });
  $('modal-replay-maritime-btn').addEventListener('click', () => {
    $('maritime-dialog').close();
    focusMaritimeEscalation(true);
  });
  $('maritime-vessel-list').addEventListener('click', event => {
    const btn = event.target.closest('[data-maritime-event]');
    if (!btn) return;
    $('maritime-dialog').close();
    selectEvent(btn.dataset.maritimeEvent, true);
  });

  // Mobile View Tabs (Unified 3-tab bar: Incidents, News, Map & Replay)
  $('mob-tab-feed').addEventListener('click', () => setMobileView('feed', 'incidents'));
  $('mob-tab-news').addEventListener('click', () => setMobileView('feed', 'news'));
  $('mob-tab-map').addEventListener('click', () => setMobileView('map'));

  // Studio & Playback Listeners
  $('toggle-studio-btn').addEventListener('click', () => {
    if (window.innerWidth <= 860) setMobileView('map');
    setStudioOpen(!studioOpen);
    requestAnimationFrame(renderMonthLabels);
  });
  $('open-studio-pill').addEventListener('click', () => {
    setStudioOpen(true);
    requestAnimationFrame(renderMonthLabels);
  });
  $('close-studio-btn').addEventListener('click', () => setStudioOpen(false));
  $('quick-play-btn').addEventListener('click', () => {
    setStudioOpen(true);
    requestAnimationFrame(renderMonthLabels);
    playing ? pause() : play();
  });
  $('play').addEventListener('click', () => playing ? pause() : play());

  $('sound').addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    updateSoundButton();
    if (audioOutput) audioOutput.gain.setTargetAtTime(soundEnabled ? REPLAY_VOLUME : 0, audioContext.currentTime, 0.005);
    if (!soundEnabled) stopVoices();
    if (soundEnabled && playing) prepareAudio();
  });

  $('timeline-range').addEventListener('input', event => setDay(Math.round(Number(event.target.value))));
  $('timeline-range').addEventListener('keydown', event => {
    const steps = {ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1, PageDown:-7, PageUp:7};
    let day;
    if (Object.hasOwn(steps, event.key)) day = currentDay + steps[event.key];
    else if (event.key === 'Home') day = intervalStartDay;
    else if (event.key === 'End') day = intervalEndDay;
    else return;
    event.preventDefault();
    setDay(Math.max(intervalStartDay, Math.min(intervalEndDay, day)));
  });

  $('previous').addEventListener('click', () => stepEvent(-1));
  $('next').addEventListener('click', () => stepEvent(1));
  $('show-all').addEventListener('click', showAll);
  $('fit-map').addEventListener('click', () => { closeDetail(); fitEvents(visibleEvents.length ? visibleEvents : intervalEvents()); });

  // Time Interval Date Pickers & Presets
  for (const edge of ['start', 'end']) {
    const input = $(`interval-${edge}`);
    input.addEventListener('change', () => readIntervalInput(edge, false));
    input.addEventListener('blur', () => readIntervalInput(edge, true));
    input.addEventListener('keydown', event => { if (event.key === 'Enter') readIntervalInput(edge, true); });
  }
  document.querySelectorAll('.preset-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const p = chip.dataset.preset;
      if (p === 'maritime') { focusMaritimeEscalation(false); return; }
      // Leaving the ship preset also leaves the ship filter it switched on.
      if (currentPreset() === 'maritime') selectedCategories = new Set();
      const {start, end} = presetIntervals().find(preset => preset.name === p);
      applyInterval(start, end, p);
    });
  });

  // Video Recording & Export Listeners
  $('record-video-btn').addEventListener('click', startVideoRecording);
  $('export-snapshot-btn').addEventListener('click', downloadSnapshotPNG);
  $('export-format').addEventListener('change', event => { exportFormat = event.target.value; });
  $('export-data-btn').addEventListener('click', () => downloadIntervalCSV(intervalEvents(), intervalEndDay));

  // Feed Card Button Click Listener
  $('event-list').addEventListener('click', event => {
    const selectBtn = event.target.closest('[data-select-id]');
    if (selectBtn) selectEvent(selectBtn.dataset.selectId, true, selectBtn.dataset.section);
  });

  // News Stream Incident Jump Listener
  $('news-list').addEventListener('click', event => {
    const btn = event.target.closest('[data-jump-event]');
    if (btn) selectEvent(btn.dataset.jumpEvent);
  });

  // Dialogs (with light-dismiss fallback per modern-web-guidance `light-dismiss-a-dialog`)
  function openTrend() {
    pause();
    $('trend-dialog').showModal();
    // On a phone the months run off the right edge, and the latest are the point.
    $('trend-chart').scrollLeft = $('trend-chart').scrollWidth;
  }
  $('trend-pill-button').addEventListener('click', openTrend);
  $('mobile-trend-btn').addEventListener('click', openTrend);
  $('close-trend').addEventListener('click', () => $('trend-dialog').close());

  $('about-button').addEventListener('click', () => { pause(); $('about-dialog').showModal(); });

  // Press & media: reuse terms, a copyable credit line and screenshot helpers.
  $('press-button').addEventListener('click', () => { pause(); $('press-dialog').showModal(); });
  $('close-press').addEventListener('click', () => $('press-dialog').close());
  $('about-press-link').addEventListener('click', () => { $('about-dialog').close(); $('press-dialog').showModal(); });
  $('copy-credit').addEventListener('click', async () => {
    const button = $('copy-credit');
    try {
      await navigator.clipboard.writeText(t('press.creditLine'));
      button.textContent = t('press.copied');
    } catch {
      getSelection().selectAllChildren($('press-credit-text'));
      button.textContent = t('press.copyManual');
    }
    setTimeout(() => { button.textContent = t('press.copy'); }, 2000);
  });
  $('press-snapshot').addEventListener('click', downloadSnapshotPNG);
  $('press-data').addEventListener('click', () => downloadIntervalCSV());
  $('press-video').addEventListener('click', () => {
    $('press-dialog').close();
    if (window.innerWidth <= 860) setMobileView('map');
    setStudioOpen(true);
    requestAnimationFrame(renderMonthLabels);
  });
  function setCleanMode(on) {
    document.body.classList.toggle('press-mode', on);
    $('press-overlay').hidden = !on;
    if (on) {
      $('press-dialog').close();
      closeDetail();
      setStudioOpen(false);
      if (window.innerWidth <= 860) setMobileView('map');
      $('announcer').textContent = t('press.cleanAnnounce');
      $('exit-clean-mode').focus({preventScroll: true});
    } else if (window.innerWidth > 860) {
      $('press-button').focus({preventScroll: true});
    }
    requestAnimationFrame(() => {
      map.invalidateSize({animate: false});
      fitEvents();
    });
  }
  $('press-clean-mode').addEventListener('click', () => setCleanMode(true));

  // ---- A card for one record -------------------------------------------------------
  // The record's own headline and TL;DR, in full: a shortened sentence could lose the
  // words that say what is not confirmed.
  let cardEvent = null;
  let cardFormat = 'square';
  let cardToken = 0;
  // English readers get the record page; others the map in their language, where the
  // translated copy is.
  const recordLink = event => lang === 'en' && event.page ? `https://droneincidents.eu/${event.page}` : `https://droneincidents.eu/${lang === 'en' ? '' : `?lang=${lang}`}#${slugOf(event)}`;

  function recordCardModel(event) {
    const copy = pageCopyFor(event);
    const spread = event.positions.some(position => position.precision === 'region') ? 1.6 : 1;
    const precision = event.positions[0].precision;
    return {
      format: cardFormat, brand: 'droneincidents.eu',
      eyebrow: `${event.endDate && event.endDate !== event.startDate ? dateRange(event.startDate, event.endDate) : longDate(event.startDate)} · ${allCountriesOf(event).map(countryLabel).join(', ')}`.toLocaleUpperCase(locale),
      category: {label: categoryLabel(event.category), color: colors[event.category]},
      flags: [event.recordClass === 'candidate' ? recordClassLabel(event.recordClass) : '', hasCasualties(event) ? t('revamp.casualtyBadge') : ''].filter(Boolean),
      headline: copy.headline, text: copy.description,
      // The status line exists only in the register's English.
      status: lang === 'en' ? event.status : '',
      map: {
        bounds: CHARTS.mapBounds(event.positions, 2 * spread, 3.4 * spread), outline: window.DRONE_GEO,
        labels: COUNTRY_LABELS.map(label => ({...label, text: mapLabel(label)})),
        points: event.positions.map(({lat, lng, precision}) => ({lat, lng, region: precision === 'region'}))
      },
      place: t(precision === 'locality' ? 'tooltip.locality' : precision === 'offshore' ? 'tooltip.offshore' : 'tooltip.region'),
      credit: t('press.creditLine'),
      meta: `${event.id} · ${t('detail.sources', {n: event.sources.length})}`
    };
  }

  async function renderRecordCard() {
    const token = ++cardToken;
    const buttons = ['record-download', 'record-native'].map($);
    buttons.forEach(button => { button.disabled = true; });
    const scratch = document.createElement('canvas');
    const model = recordCardModel(cardEvent);
    await CHARTS.drawRecordCard(scratch, model);
    if (token !== cardToken) return;
    const canvas = $('record-canvas');
    canvas.width = scratch.width;
    canvas.height = scratch.height;
    canvas.getContext('2d').drawImage(scratch, 0, 0);
    canvas.setAttribute('aria-label', `${model.eyebrow}. ${model.headline}. ${model.text}`);
    canvas.parentElement.dataset.format = cardFormat;
    document.querySelectorAll('[data-record-format]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.recordFormat === cardFormat)));
    buttons.forEach(button => { button.disabled = false; });
  }

  const cardFile = () => new Promise(resolve => $('record-canvas').toBlob(blob => resolve(new File([blob], `droneincidents-eu-${cardEvent.id}-${cardFormat}.png`, {type: 'image/png'})), 'image/png'));
  function openRecordCard(event) {
    cardEvent = event;
    // Phones hand the picture straight to WhatsApp or Instagram; elsewhere it downloads.
    $('record-native').hidden = !navigator.canShare?.({files: [new File([''], 'card.png', {type: 'image/png'})]});
    $('record-dialog').showModal();
    renderRecordCard();
  }
  $('close-record').addEventListener('click', () => $('record-dialog').close());
  $('record-dialog').addEventListener('click', async event => {
    const formatButton = event.target.closest('[data-record-format]');
    if (formatButton) { cardFormat = formatButton.dataset.recordFormat; renderRecordCard(); return; }
    if (event.target.closest('#record-link')) copyFrom($('record-link'), recordLink(cardEvent));
    else if (event.target.closest('#record-download')) { const file = await cardFile(); downloadBlob(file, file.name); }
    else if (event.target.closest('#record-native')) {
      navigator.share({files: [await cardFile()], title: pageCopyFor(cardEvent).headline, url: recordLink(cardEvent)}).catch(() => { /* The reader closed the share sheet. */ });
    }
  });

  // Charts & figures
  $('press-charts').addEventListener('click', () => { $('press-dialog').close(); openCharts(); });
  $('press-charts-link').addEventListener('click', () => { $('press-dialog').close(); openCharts(); });
  $('trend-parts-list').addEventListener('click', event => {
    const part = event.target.closest('[data-view]');
    if (part) showFigureRecords(JSON.parse(part.dataset.view));
  });
  $('trend-charts-link').addEventListener('click', () => { $('trend-dialog').close(); openCharts(); });
  $('feed-charts-link').addEventListener('click', openCharts);
  $('about-charts-link').addEventListener('click', () => { $('about-dialog').close(); openCharts(); });
  $('near-btn').addEventListener('click', openNear);
  $('near-feed-btn').addEventListener('click', openNear);
  $('pick-cancel').addEventListener('click', () => pickPlace(false));
  $('skip-to-map').addEventListener('click', () => {
    if (window.innerWidth <= 860) setMobileView('map');
    $('map').focus();
  });
  document.querySelector('.brand').addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    showAll();
  });
  $('close-stats').addEventListener('click', () => $('stats-dialog').close());
  $('stats-dialog').addEventListener('close', () => {
    $('stats-tip').hidden = true;
    if (location.hash !== '#stats') return;
    if (!chartsHashBefore && history.state?.panel) stepBack();
    else setHash(chartsHashBefore);
  });
  $('stats-scope').addEventListener('change', event => {
    setChartsScope(event.target.value);
  });
  new ResizeObserver(() => { if ($('stats-dialog').open) requestAnimationFrame(drawCharts); }).observe($('stats-body'));

  // Copy a figure's sentence; falls back to selecting it.
  function copySentence(button) {
    const sentence = button.closest('.figure-tile, .ask-answer').querySelector('.figure-sentence');
    copyFrom(button, sentence.textContent, sentence);
  }
  $('press-figures').addEventListener('click', event => {
    const button = event.target.closest('[data-copy-sentence]');
    if (button) copySentence(button);
    const records = event.target.closest('[data-view]');
    if (records) showFigureRecords(JSON.parse(records.dataset.view));
  });
  $('stats-body').addEventListener('click', event => {
    const copy = event.target.closest('[data-copy-sentence]');
    if (copy) { copySentence(copy); return; }
    const figure = event.target.closest('[data-view]');
    if (figure) { showFigureRecords(JSON.parse(figure.dataset.view)); return; }
    const link = event.target.closest('[data-copy-link]');
    if (link) { copyFrom(link, viewLink(askView())); return; }
    const tool = event.target.closest('[data-chart-act]');
    if (tool) { chartAction(tool.closest('[data-chart]').dataset.chart, tool.dataset.chartAct, tool); return; }
    const formatButton = event.target.closest('[data-share-format]');
    if (formatButton) {
      shareFormat = formatButton.dataset.shareFormat;
      $('stats-body').querySelectorAll('[data-share-format]').forEach(button => button.setAttribute('aria-pressed', String(button === formatButton)));
      renderShareCard();
      return;
    }
    if (event.target.closest('#share-download')) {
      if ($('share-download').disabled) return;
      const canvas = $('share-canvas');
      const filename = `droneincidents-eu-${scopeSlug()}-${$('share-period').value === 'year' ? dataYear : $('share-period').value}-${shareFormat}.png`;
      canvas.toBlob(blob => blob && downloadBlob(blob, filename), 'image/png');
      return;
    }
    const target = event.target.closest('.hit');
    if (target && (target.dataset.day || target.dataset.month || target.dataset.event || target.dataset.country || target.dataset.only)) {
      // Without a hover to read the value first, a finger's first tap shows it and the
      // second one goes to the map.
      if (event.pointerType === 'touch' && target.dataset.tip && tappedMark !== target) {
        tappedMark = target;
        statsTip.textContent = `${target.dataset.tip}. ${t('charts.tapAgain')}`;
        statsTip.hidden = false;
        moveStatsTip(event);
        return;
      }
      tappedMark = null;
      showChartRecordsOnMap({day: target.dataset.day, month: target.dataset.month, country: target.dataset.country, event: target.dataset.event, only: target.dataset.only});
    }
  });
  $('stats-body').addEventListener('change', event => {
    const {id, value} = event.target;
    if (id === 'share-period') { sharePeriod = value; renderShareCard(); }
    else if (id === 'ask-what') { ask.what = value; renderAsk(); }
    else if (id === 'ask-country') { setChartsScope(value); $('ask-country').focus({preventScroll: true}); }
    else if (id === 'ask-from' || id === 'ask-to') readAskDate(id === 'ask-from' ? 'start' : 'end', event.target, false);
  });
  $('stats-body').addEventListener('focusout', event => {
    if (event.target.id === 'ask-from' || event.target.id === 'ask-to') readAskDate(event.target.id === 'ask-from' ? 'start' : 'end', event.target, true);
  });
  function readAskDate(edge, input, finished) {
    const next = window.DRONE_VIEW.typedInterval(edge, input.value, {start: ask.from, end: ask.to}, {start: firstDateStr, end: cutoff}, finished);
    if (next) { ask.from = next.start; ask.to = next.end; renderAsk(); }
    if (finished) { $('ask-from').value = ask.from; $('ask-to').value = ask.to; }
  }
  $('stats-body').addEventListener('click', event => {
    if (event.target.id === 'ask-csv') downloadRecordsCSV(askRecords(), ask.from, ask.to, ['eu-drone-incidents', scopeSlug(), ask.what].join('-'));
  });
  // One tooltip for every chart mark; tables carry the same values.
  let tappedMark = null;
  const statsTip = $('stats-tip');
  function moveStatsTip(event) {
    const box = statsTip.getBoundingClientRect();
    const x = Math.min(window.innerWidth - box.width - 8, Math.max(8, event.clientX - box.width / 2));
    const y = event.clientY - box.height - 14 < 8 ? event.clientY + 18 : event.clientY - box.height - 14;
    statsTip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  $('stats-body').addEventListener('pointerover', event => {
    const target = event.target.closest('[data-tip]');
    if (!target || event.pointerType === 'touch') return;
    statsTip.textContent = target.dataset.tip;
    statsTip.hidden = false;
    moveStatsTip(event);
  });
  $('stats-body').addEventListener('pointermove', event => { if (!statsTip.hidden) moveStatsTip(event); });
  $('stats-body').addEventListener('pointerout', event => {
    if (event.pointerType !== 'touch' && event.target.closest('[data-tip]') && !event.relatedTarget?.closest?.('[data-tip]')) statsTip.hidden = true;
  });
  $('stats-body').addEventListener('scroll', () => { statsTip.hidden = true; }, {passive: true});
  $('exit-clean-mode').addEventListener('click', () => setCleanMode(false));
  $('sidebar-scope-btn').addEventListener('click', () => { pause(); $('about-dialog').showModal(); });
  $('close-about').addEventListener('click', () => $('about-dialog').close());

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    document.querySelectorAll('dialog').forEach(dialog => {
      dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const isDialogContent = (
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width
        );
        if (isDialogContent) return;
        dialog.close();
      });
    });
  }

  document.addEventListener('keydown', event => {
    // An open dialog closes itself; the briefing under it stays for the next Escape.
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (pickingPlace) { pickPlace(false); return; }
    if (document.body.classList.contains('press-mode')) setCleanMode(false);
    else if (!$('detail').hidden) {
      // From a record opened out of a list, Escape goes back to the list first.
      if (listPanel && selectedId) openListPanel(listPanel);
      else dismissDetail();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (isRecordingVideo) {
      if (document.hidden) suspendVideoRecording();
      else resumeVideoRecording();
    } else if (document.hidden) pause();
  });

  // Let translated/wrapped headers and the studio determine the usable map area.
  const header = document.querySelector('.topbar');
  const mobileNav = document.querySelector('.mobile-view-switcher');
  const headerObserver = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--header-height', `${header.getBoundingClientRect().height}px`);
    document.documentElement.style.setProperty('--mobile-nav-height', `${mobileNav.getBoundingClientRect().height}px`);
  });
  headerObserver.observe(header);
  headerObserver.observe(mobileNav);

  // Long languages get a simpler one-row top bar instead of a wrapped one: each
  // level hides a little more (see styles.css), and the stats move to a second
  // row only when even the simplest row does not fit.
  const TOPBAR_LEVELS = 6;
  function fitTopbar() {
    const bar = document.querySelector('.topbar');
    delete bar.dataset.layout;
    if (window.innerWidth <= 860) { bar.dataset.compact = '0'; return; }
    const overflows = () => [bar, ...bar.querySelectorAll('.topbar-pulse, .brand-title, .brand-sub')]
      .some(element => element.offsetParent !== null && element.scrollWidth > element.clientWidth + 1);
    for (let level = 0; level <= TOPBAR_LEVELS; level++) {
      bar.dataset.compact = String(level);
      if (!overflows()) return;
    }
    bar.dataset.compact = '1';
    bar.dataset.layout = 'stacked';
  }
  // A declaration, so render() and localize() can ask for a refit before this line runs.
  function scheduleTopbarFit() {
    if (scheduleTopbarFit.frame) return;
    scheduleTopbarFit.frame = requestAnimationFrame(() => { scheduleTopbarFit.frame = null; fitTopbar(); });
  }
  window.addEventListener('resize', scheduleTopbarFit);
  document.fonts?.ready.then(scheduleTopbarFit);
  const mapLayoutObserver = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--studio-height', `${$('timeline-drawer').offsetHeight}px`);
    map.invalidateSize({animate: false});
    if ((studioOpen || pendingMapFit) && $('map').clientHeight && !selectedId && !openAreaId) fitEvents(intervalEvents(), false);
  });
  mapLayoutObserver.observe($('map'));
  mapLayoutObserver.observe($('timeline-drawer'));
  new ResizeObserver(renderMonthLabels).observe(document.querySelector('.timeline-track'));
  $('brush-start').setAttribute('aria-valuemin', '0');
  $('brush-end').setAttribute('aria-valuemax', String(totalDays));
  initRangeBrush();

  // The address bar names what is open. Links, Back and Forward all come through here.
  function openFromHash() {
    const event = eventFromHash(), area = areaFromHash(), correction = excludedFromHash();
    if (correction) { location.replace(correction.page); return; }
    if (location.hash !== '#stats' && $('stats-dialog').open) $('stats-dialog').close();
    if (event) { if (event.id !== selectedId) selectEvent(event.id); }
    else if (area) { if (area.id !== openAreaId) openArea(area); }
    else if (location.hash === '#stats') { if (!$('stats-dialog').open) openCharts(); }
    else {
      if (location.hash) setRecordHash(null);
      if (selectedId || openAreaId) closeDetail(true);
    }
  }

  adoptView(window.DRONE_VIEW.fromParams(location.search, viewScope));
  syncIntervalInputs();
  localize();
  fitEvents();
  // Markers have no element to number until the map has its first view.
  numberStacks();
  openFromHash();
  startupDone = true;
  syncAddress();
  loadChanges();
  // Browsers send "hashchange" only when nothing but the hash differs, so a step that
  // also changes the filters is handled here in full.
  window.addEventListener('popstate', () => {
    if (keepView) { keepView = false; syncAddress(); }
    else {
      const {href} = location, {state} = history;
      if (!location.hash && !state?.panel && !$('detail').hidden) closeDetail(true);
      // Restoring closes the open record, which clears its hash; this step may name it.
      if (restoreViewFromAddress() && location.href !== href) history.replaceState(state, '', href);
    }
    openFromHash();
  });
  window.addEventListener('hashchange', openFromHash);

  // WebMCP API progressive enhancement
  const context = document.modelContext;
  if (context?.registerTool) {
    const lifecycle = new AbortController();
    const register = tool => {
      try { Promise.resolve(context.registerTool(tool, {signal:lifecycle.signal})).catch(() => {}); } catch { /* Optional browser API. */ }
    };
    register({
      name: 'navigate_drone_event',
      title: 'Open an event',
      description: 'Select a register record, reveal it on the map and open its source-backed details. Pauses replay.',
      inputSchema: {type:'object', properties:{id:{type:'string', pattern:'^[EN]\\d{3}$'}}, required:['id'], additionalProperties:false},
      annotations: {readOnlyHint:false, untrustedContentHint:true},
      execute(input) {
        if (!input || typeof input.id !== 'string' || !events.some(e => e.id === input.id)) throw new Error('Supply a valid E-series or N-series record ID from the register.');
        selectEvent(input.id);
        return {selectedId, visibleRecords: visibleEvents.length};
      }
    });
    register({
      name: 'set_drone_timeline_interval',
      title: 'Set the timeline interval',
      description: 'Filter the map and incident feed to a custom start and end date within the register coverage.',
      inputSchema: {type:'object', properties:{startDate:{type:'string', format:'date'}, endDate:{type:'string', format:'date'}}, required:['startDate','endDate'], additionalProperties:false},
      annotations: {readOnlyHint:false, untrustedContentHint:false},
      execute(input) {
        const isoDate = /^\d{4}-\d{2}-\d{2}$/;
        if (!input || typeof input.startDate !== 'string' || typeof input.endDate !== 'string'
            || !isoDate.test(input.startDate) || !isoDate.test(input.endDate)) {
          throw new Error(`Supply valid YYYY-MM-DD dates between ${firstDateStr} and ${cutoff}.`);
        }
        const sTime = dateValue(input.startDate);
        const eTime = dateValue(input.endDate);
        if (!Number.isFinite(sTime) || !Number.isFinite(eTime)
            || new Date(sTime).toISOString().slice(0, 10) !== input.startDate
            || new Date(eTime).toISOString().slice(0, 10) !== input.endDate
            || sTime < firstTime || eTime > lastTime || sTime > eTime) {
          throw new Error(`Supply valid YYYY-MM-DD dates between ${firstDateStr} and ${cutoff}.`);
        }
        applyInterval(dayOf(input.startDate), dayOf(input.endDate), '');
        return {startDate: dayToDate(intervalStartDay), endDate: dayToDate(intervalEndDay), visibleRecords: visibleEvents.length};
      }
    });
    window.addEventListener('pagehide', () => lifecycle.abort(), {once:true});
  }
})();
