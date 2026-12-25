'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const records = JSON.parse(fs.readFileSync(path.join(__dirname, '../../drone-map/data/events.json'), 'utf8'));
const active = records.filter(e => e.recordClass !== 'excluded');
const replay = require('../replay-data.js');
function section(start, end) {
  const from = app.indexOf(start), to = app.indexOf(end, from);
  assert(from >= 0 && to > from, `${start} … ${end}`);
  return app.slice(from, to);
}
function elements() {
  const nodes = new Map();
  return id => {
    if (!nodes.has(id)) nodes.set(id, {textContent:'', innerHTML:'', hidden:false,
      classList:{toggle(){}}, setAttribute(){}});
    return nodes.get(id);
  };
}

test('the mobile homepage offers Map once per browser and falls back to Incidents if storage is blocked', () => {
  const saved = new Map();
  const storage = {getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value)};
  const openHome = localStorage => vm.runInNewContext(
    section('  function mobileHomeView()', '  function syncMobileTabs') + 'mobileHomeView();',
    {localStorage}
  );
  assert.equal(openHome(storage), 'map');
  assert.equal(openHome(storage), 'feed');
  assert.equal(openHome({getItem() { throw new Error('Storage disabled'); }}), 'feed');
  assert.equal(openHome({getItem() { return null; }, setItem() { throw new Error('Storage full'); }}), 'feed');
});

test('filtering a hidden mobile map defers framing until it is visible again', () => {
  const size = {clientWidth:390,clientHeight:700}, workspace = {dataset:{mobileView:'map'}};
  let pool = [active[0]], fits = [];
  const context = {window:{innerWidth:390}, document:{querySelector:()=>workspace},
    $:()=>size, intervalEvents:()=>pool, reducedMotion:true, mapPadding:()=>({}),
    selectedId:null,openAreaId:null, syncMobileTabs(){}, requestAnimationFrame:fn=>fn(),
    map:{invalidateSize(){},fitBounds(points){fits.push(points);}},mapPlaced:true,events:active};
  vm.createContext(context);
  vm.runInContext(section('  let pendingMapFit', '  // Media helpers')
    + section('  function setMobileView', '  function selectEvent')
    + 'this.fit=fitEvents;this.show=()=>setMobileView("map");', context);
  context.fit(); // The map is visible and framed at startup.
  context.show();
  assert.equal(fits.length, 1, 'opening the map tab preserves the initial framing');
  workspace.dataset.mobileView='feed'; size.clientWidth=size.clientHeight=0;
  pool=active.filter(e=>e.countries==='Greece');
  context.fit();
  assert.equal(fits.length, 1, 'hidden containers must never be fitted');
  size.clientWidth=390; size.clientHeight=700;
  context.show();
  assert.equal(fits.length, 2);
  assert.equal(fits[1].length,pool.reduce((n,e)=>n+e.positions.length,0));
  context.show();
  assert.equal(fits.length, 2, 'returning without a filter change preserves the view');
});

test('news shows only known source dates, never the linked incident date', () => {
  const $=elements();
  const context = {$,visibleEvents:[{id:'E001',startDate:'2026-01-28',title:'Incident',sources:['S01','S02']}],
    sources:{S01:{id:'S01',publisher:'Press',title:'Report from 2 February',url:'https://example.com/1'},
      S02:{id:'S02',publisher:'Press',title:'Dated report',dateLabel:'2026-02-03',url:'https://example.com/2'}},
    format:{number:{format:String}},feedMode:'news',searchQuery:'',lang:'en',renderedNewsKey:'',
    pageCopyFor:()=>({headline:'Incident'}),shortDate:()=> '28 Jan',escape:String,t:x=>x,colors:{}};
  vm.createContext(context);
  vm.runInContext(section('  function renderNewsList', '  function renderMarkers')+'renderNewsList();',context);
  const html=$('news-list').innerHTML;
  assert.match(html, /class="news-date">S01<\/span>/);
  assert.match(html, /class="news-date">2026-02-03 · S02<\/span>/);
  assert.match(html, /28 Jan/, 'incident dates remain on the explicitly linked incident');
});

test('incident cards mark qualified dates while exact dates stay compact', () => {
  const $=elements(), window={DRONE_STATS:require('../stats.js')};
  const precise={...active[0],id:'E001',startDate:'2026-01-28',dateLabel:'2026-01-28',sources:[]};
  const approximate={...precise,id:'E002',dateLabel:'Late January 2026'};
  const written={...precise,id:'E003',dateLabel:'28 January 2026'};
  const context={$,window,visibleEvents:[precise,approximate,written],lang:'en',locale:'en-GB',renderedRecordKey:'',
    selectedId:null,allMode:true,colors:{},sources:{},pageCopyFor:()=>({headline:'Test',description:'Summary'}),
    shortDate:()=> '28 Jan',utcDate:date=>new Date(date),t:key=>key==='card.dateNotes'?'date notes':key,
    allCountriesOf:()=>['Romania'],countryName:x=>x,mediaFor:()=>[],isMaritimeVessel:()=>false,hasCasualties:()=>false,
    format:{monthYear:{format:()=> 'January'},monthLong:{format:()=> 'January'},number:{format:String}},categoryLabel:x=>x,escape:String};
  vm.createContext(context);
  vm.runInContext(section('  function renderList', '  // Render Dedicated News')+'renderList();',context);
  assert.match($('event-list').innerHTML,/28 Jan · date notes · Romania/);
  assert.equal(($('event-list').innerHTML.match(/date notes/g)||[]).length,1);
});

test('CSV preserves original date labels and basis, with an Excel UTF-8 signature', async () => {
  let blob;
  const context={visibleEvents:[{...active[0],dateLabel:'Late January 2026',dateBasis:'Discovery date; exact crash date unknown',sources:[]}],
    pageCopyFor:()=>({headline:'Sfântu Gheorghe',description:'Summary'}),sources:{},Blob,
    exportFileName:()=>'eu-drone-incidents',URL:{createObjectURL:b=>(blob=b,'blob:test'),revokeObjectURL(){}},
    document:{body:{append(){}},createElement:()=>({click(){},remove(){}})},setTimeout(){},
    dayToDate:()=> '2026-01-28',intervalStartDay:0,intervalEndDay:1,currentDay:1,allMode:true};
  vm.createContext(context);
  vm.runInContext(section('  function downloadIntervalCSV', '  // About & Legend')+'downloadIntervalCSV();',context);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0,3)],[0xef,0xbb,0xbf]);
  const text=await blob.text();
  assert.match(text,/startDate,endDate,dateLabel,dateBasis,countries/);
  assert.match(text,/"Late January 2026","Discovery date; exact crash date unknown"/);
  assert.match(text,/Sfântu Gheorghe/);
});

test('localization preserves News mode and the active recording action', () => {
  const $=elements(), context={$,feedMode:'news',isRecordingVideo:true,selectedId:null,openAreaId:null,listPanel:null,cutoff:'2026-10-23',
    document:{documentElement:{removeAttribute(){}}},t:key=>'translated:'+key,shortDate:x=>x,
    format:{number:{format:String}},countryCount:10,events:active,
    applyStaticText(){ $('list-title').textContent='Incidents';$('record-video-label').textContent='Record Video'; }};
  for (const name of ['populateFilterDropdowns','renderLegend','renderMonthLabels','renderAbout','renderMaritimeDialog',
    'renderTrend','renderCumulative','labelMarkers','labelAreas','updatePlayButton','updateSoundButton','render',
    'renderNewsList','syncMobileTabs','labelMonthPresets','renderContexts','syncAddress','renderBanner','renderUpdatesStrip','scheduleTopbarFit','renderChartsView']) context[name]=()=>{};
  vm.createContext(context);
  vm.runInContext(section('  function localize()', '  async function changeLanguage')
    + section('  function setFeedMode', "  $('tab-incidents').addEventListener")+'localize();',context);
  assert.equal($('list-title').textContent,'translated:revamp.listTitleNews');
  assert.equal($('record-video-label').textContent,'translated:revamp.stopSaveVideo');
  assert.equal($('news-list').hidden,false);
  context.feedMode='incidents';context.isRecordingVideo=false;
  vm.runInContext('localize();',context);
  assert.equal($('record-video-label').textContent,'translated:revamp.recordVideo');
});

test('maritime dates, focus counts and vessel list share the latest shipping records', () => {
  const $=elements(), labels=['revamp.presetMaritime','revamp.darkTurnReplayBtn','revamp.darkTurnPhase2Title','revamp.darkTurnBody']
    .map(key=>({dataset:{maritimeI18n:key},textContent:''}));
  const context={$,events:active,cutoff:'2026-11-15',window:{DRONE_REPLAY:replay},
    document:{querySelectorAll:()=>labels},
    pageCopyFor:()=>({headline:'Ship'}),shortDate:x=>x,shortDateYear:x=>x,escape:String,colors:{},categoryLabel:x=>x,countryName:x=>x,
    t:(key,vars)=>`${key}:${vars?.n ?? vars?.range ?? ''}`};
  vm.createContext(context);
  vm.runInContext(section('  const maritimeEscalation','  const loadScript')
    +section('  function renderMaritimeDialog','  // Replay the same dated')+'renderMaritimeDialog();',context);
  assert.equal($('focus-maritime-label').textContent,'revamp.darkTurnFocusBtn:13');
  assert.equal($('modal-filter-maritime-label').textContent,$('focus-maritime-label').textContent);
  assert.match($('maritime-vessel-list').innerHTML,/data-maritime-event="N124"/);
  assert.match($('maritime-vessel-list').innerHTML,/N168 · 2026-11-14 – 2026-11-15/);
  assert.match(labels[1].textContent,/2026-10-05 – 2026-11-15/);
  // One list, newest first: the summer precursors close it instead of following December.
  const listed=[...$('maritime-vessel-list').innerHTML.matchAll(/data-maritime-event="(\w+)"/g)].map(match=>match[1]);
  const dates=listed.map(id=>active.find(event=>event.id===id).startDate);
  assert.deepEqual(dates,[...dates].sort().reverse());
  assert.deepEqual(listed.slice(-3),['E053','E034','E033']);
  assert.equal(new Set(listed).size,16);
});

test('maritime replay uses the last ship date and includes CONTSHIP JET through the actual filter', () => {
  const $=elements();
  const summary=replay.maritimeEscalation(active,'2026-10-30');
  const context={$,maritimeEscalation:summary,DARK_TURN_DATE:summary.startDate,
    window:{innerWidth:1200},dayOf:date=>Date.parse(date)/86400000,
    requestAnimationFrame:fn=>fn(),intervalStartDay:0,intervalEndDay:0,currentDay:0,playbackDay:0,
    allMode:false,selectedCountries:new Set(['Romania']),selectedCategories:new Set(['crash']),searchQuery:'old search'};
  context.clearFilters=()=>{context.selectedCountries=new Set();context.selectedCategories=new Set();context.searchQuery='';};
  for(const fn of ['pause','closeDetail','syncIntervalInputs','updatePresetChips','renderCumulative',
    'render','setMobileView','fitEvents','setStudioOpen','renderMonthLabels','play']) context[fn]=()=>{};
  vm.createContext(context);
  vm.runInContext(section('  function focusMaritimeEscalation','  // ---- Links to a view')+'focusMaritimeEscalation(true);',context);
  assert.equal(context.intervalEndDay,Date.parse('2026-10-28')/86400000);
  assert.equal(context.intervalStartDay,Date.parse('2026-10-05')/86400000);
  assert.deepEqual([...context.selectedCategories],['maritime']);
  assert.equal(context.selectedCountries.size,0);
  assert.equal(context.searchQuery,'');
  const ids=new Set(summary.ships.map(e=>e.id));
  const visible=replay.intervalEvents(active,summary.startDate,summary.endDate).filter(e=>ids.has(e.id));
  assert.equal(visible.length,9);
  assert(visible.some(e=>e.id==='N124'));
});

test('every interface language renders current maritime ranges and plural-aware counts', () => {
  const context={window:{}};vm.createContext(context);
  const keys=['revamp.presetMaritime','revamp.darkTurnReplayBtn','revamp.darkTurnPhase2Title','revamp.darkTurnBody','revamp.darkTurnPhase2Body'];
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  for(const key of keys) {
    assert(html.includes(`data-maritime-i18n="${key}"`));
    assert(!html.includes(`data-i18n="${key}"`),'static localization must not replace dynamic text');
  }
  for(const file of fs.readdirSync(path.join(__dirname,'../i18n')).filter(f=>f.endsWith('.js'))) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../i18n',file),'utf8'),context);
  }
  for(const [lang,strings] of Object.entries(context.window.DRONE_I18N)) {
    const short=new Intl.DateTimeFormat(lang,{day:'numeric',month:'short',timeZone:'UTC'});
    const end=short.format(new Date('2026-10-28'));
    const range=`${short.format(new Date('2026-10-05'))} – ${end}`;
    const count=strings['records.count'][new Intl.PluralRules(lang).select(9)].replace('{n}','9');
    for(const key of keys) {
      const text=strings[key].replace('{range}',range).replace('{rangeYear}',`${range} 2026`).replace('{count}',count);
      assert(!/\{\w+\}/.test(text),`${lang}: ${key} has an unfilled parameter`);
      if(/preset|Replay|Title/.test(key)) assert(text.includes(end),`${lang}: ${key} omits latest date`);
      else assert(text.includes(count),`${lang}: ${key} omits current count`);
    }
  }
});

test('interval tool rejects invalid, out-of-coverage and reversed dates without changing state', () => {
  const tools=[],calls=[],firstTime=Date.parse('2026-01-01'),lastTime=Date.parse('2026-10-23');
  const context={document:{modelContext:{registerTool:tool=>tools.push(tool)}},window:{addEventListener(){}},AbortController,
    events:active,firstDateStr:'2026-01-01',cutoff:'2026-10-23',firstTime,lastTime,
    dateValue:date=>Date.parse(date+'T00:00:00Z'),dayOf:date=>Math.round((Date.parse(date)-firstTime)/86400000),
    dayToDate:day=>new Date(firstTime+day*86400000).toISOString().slice(0,10),visibleEvents:[],
    applyInterval(start,end){calls.push([start,end]);context.intervalStartDay=start;context.intervalEndDay=end;}};
  vm.createContext(context);
  vm.runInContext(app.slice(app.indexOf('  // WebMCP API'),app.lastIndexOf('})();')),context);
  const tool=tools.find(t=>t.name==='set_drone_timeline_interval');
  for(const [startDate,endDate] of [
    ['2026-02-30','2026-03-05'],['2026-02-01','2026-02-29'],['2025-06-01','2026-10-23'],
    ['2026-01-01','2026-12-31'],['2026-10-23','2026-10-01'],['2026-00-01','2026-02-01'],
    [20260101,'2026-02-01']]) assert.throws(()=>tool.execute({startDate,endDate}));
  assert.equal(calls.length,0);
  for(const pair of [['2026-01-01','2026-10-23'],['2026-02-28','2026-02-28']]) {
    const result=tool.execute({startDate:pair[0],endDate:pair[1]});
    assert.equal(result.startDate,pair[0]);assert.equal(result.endDate,pair[1]);
  }
});

test('interval counts select locale-specific singular and plural forms', () => {
  const context={window:{}};vm.createContext(context);
  for (const file of fs.readdirSync(path.join(__dirname,'../i18n')).filter(name => name.endsWith('.js'))) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../i18n',file),'utf8'),context);
  }
  const strings=context.window.DRONE_I18N;
  const count=(lang,n)=>strings[lang]['revamp.recordsInInterval'][new Intl.PluralRules(lang).select(n)].replace('{n}',n);
  assert.equal(count('en',1),'1 record in interval');
  assert.equal(count('en',2),'2 records in interval');
  assert.equal(count('pl',1),'1 wpis w okresie');
  assert.equal(count('pl',2),'2 wpisy w okresie');
  assert.equal(count('pl',5),'5 wpisów w okresie');
  for (const lang of Object.keys(strings)) for(const n of [0,1,2,5,21,100]) assert(count(lang,n));
});

const stats=require('../stats.js');
test('outcome presets split records into strikes and crashes versus the rest, and chips combine', () => {
  const context={events:active,searchQuery:'',selectedCountries:new Set(),selectedCategories:new Set(),
    isMaritimeVessel:()=>false,matchesSearch:()=>true,selectedFacets:new Set(),t:key=>key,
    hasCasualties:event=>event.casualties===true,window:{DRONE_STATS:require('../stats.js')},
    allCountriesOf:event=>event.countries.replace(/\([^()]*\)/g,'').split(';').map(c=>c.trim()).filter(Boolean)};
  vm.createContext(context);
  vm.runInContext(section('  function matchesCategoryGroup','  function matchesSearch')
    +section('  const matchesCountries','  function intervalEvents')
    +section('  const CATEGORY_GROUPS','  const groupColor')
    +'this.OUTCOME_PRESETS=OUTCOME_PRESETS;this.FACETS=FACETS;this.filteredBy=filteredBy;',context);
  const {impact,quiet}=context.OUTCOME_PRESETS;
  context.selectedCategories=new Set(impact);
  const hits=context.filteredBy();
  assert(hits.length > 0);
  assert(hits.every(e=>['strike','explosion','shotdown','engaged','crash'].includes(e.category)));
  context.selectedCategories=new Set(quiet);
  const rest=context.filteredBy();
  assert(rest.every(e=>['flight','alert','recovery','disposal'].includes(e.category)));
  assert.equal(hits.length+rest.length,active.length,'the two presets cover every record exactly once');
  context.selectedCountries=new Set(['Romania','Bulgaria']);
  const coast=context.filteredBy();
  assert(coast.length > 0 && coast.every(e=>/Romania|Bulgaria/.test(e.countries)));
  assert(context.filteredBy({countries:false}).length===rest.length,'a row can be left out for its own chip counts');
  context.selectedCategories=new Set();context.selectedCountries=new Set();context.selectedFacets=new Set(['casualties','with-shotdown']);
  assert(context.filteredBy().every(e=>e.casualties===true&&stats.includesStage(e,'shotdown')),'narrower questions combine');
});

test('month presets cover the cutoff month so far and the whole month before it', () => {
  const firstTime=Date.parse('2026-01-01T00:00:00Z'),totalDays=330;
  const context={cutoff:'2026-11-27',firstDateStr:'2026-01-01',
    dayOf:date=>Math.round((Date.parse(date+'T00:00:00Z')-firstTime)/86400000),
    dayToDate:day=>new Date(firstTime+day*86400000).toISOString().slice(0,10)};
  vm.createContext(context);
  vm.runInContext(section('  function presetMonth','  function labelMonthPresets')+'this.presetMonth=presetMonth;',context);
  assert.deepEqual(Array.from(context.presetMonth('month'),context.dayToDate),['2026-11-01','2026-11-27']);
  assert.deepEqual(Array.from(context.presetMonth('prevmonth'),context.dayToDate),['2026-10-01','2026-10-31']);
  assert.equal(totalDays,context.dayOf('2026-11-27'));
  context.cutoff='2027-01-14';
  assert.deepEqual(Array.from(context.presetMonth('month'),context.dayToDate),['2027-01-01','2027-01-14']);
  assert.deepEqual(Array.from(context.presetMonth('prevmonth'),context.dayToDate),['2026-12-01','2026-12-31']);
});

test('casualty badges come from the database flag, not an ID list in the interface', () => {
  assert(!/CASUALTY_IDS/.test(app));
  const flagged=active.filter(e=>e.casualties===true).map(e=>e.id);
  for(const id of ['E033','N080','N112','N188']) assert(flagged.includes(id),`${id} reports casualties`);
});

test('a deliberate language switch clears a shared-link session override', async () => {
  const local = new Map(), session = new Map([['lang-key','de']]);
  const context = {
    lang:'de', addressLanguage:'de', LANGUAGES:{de:'Deutsch',en:'English'}, LANGUAGE_KEY:'lang-key',
    loadLanguage:async()=>true, localStorage:{setItem:(k,v)=>local.set(k,v)},
    sessionStorage:{removeItem:k=>session.delete(k)}, location:{href:'https://droneincidents.eu/?lang=de&from=2026-01-01'},
    URL, $:elements(), localize(){}, history:{replaceState(_state,_title,url){context.location.href=String(url);}},
    configureLanguage(code){context.lang=code;}
  };
  vm.createContext(context);
  vm.runInContext(section('  let languageRequest = 0;', '  // Event Listeners'),context);
  await vm.runInContext('changeLanguage("en")',context);
  assert.equal(local.get('lang-key'),'en');
  assert.equal(session.has('lang-key'),false);
  assert.equal(context.addressLanguage,null);
  assert.equal(context.location.href,'https://droneincidents.eu/?from=2026-01-01');
});
