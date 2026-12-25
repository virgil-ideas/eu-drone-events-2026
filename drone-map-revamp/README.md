# Europe Foreign Drone Events · 2026 (Revamped Edition)

This folder (`drone-map-revamp/`) is the production interface served at `droneincidents.eu`. The previous interface remains in `drone-map/dist/` for comparison and rollback; the canonical database remains in `drone-map/data/`.

## Run locally

```sh
python3 -m http.server 4174 --bind 127.0.0.1 --directory drone-map-revamp
```

Then open <http://127.0.0.1:4174/>.

To refresh the exported editorial headlines and TL;DR summaries (`pages-data.js`) and sync static assets from `drone-map/`:

```sh
python3 drone-map-revamp/build-pages-data.py
python3 drone-map-revamp/build-pages-data.py --check
```

The usual `python3 drone-map/scripts/build-data.py` command also refreshes this
folder, and its `--check` mode verifies both outputs without writing. The check
verifies summaries, copied event data, media, and
every static event page. CI validates both interfaces and publishes
`drone-map-revamp/` to GitHub Pages on validated pushes to `main`.

The same build also generates `asset-manifest.json` and updates local script and
stylesheet URLs in `index.html` using hashes of their contents. No manual date
or cache-version changes are needed. Each page load checks a small uncached
manifest, then loads the versioned records, news sources, summaries and media.
Lazy language files use the same manifest, so a previously cached page can still
load new daily data and discard outdated translations. `--check` rejects stale
manifests or HTML asset URLs. Commit these generated changes with the data update.

## Filters, date range, press and about

- **Outcome toggle.** Above the feed, *Strikes & crashes* shows strikes,
  explosions, shoot-downs, armed engagements and crashes; *Flights, alerts &
  finds* shows the rest. Together they cover every record exactly once. The
  *Types* chips below toggle single outcomes (and ship incidents), and the
  *Countries* chips toggle countries. Several chips can be on at once. Each count
  shows what that chip would add given the other filters.
- **Date range.** In the timeline studio, drag either handle on the running-total
  chart to change the range, or drag the shaded window to move it. Arrow keys,
  Page Up/Down, Home and End work on a focused handle. The month presets follow
  the coverage cutoff (the current month so far and the previous month). A preset
  is lit while its dates (and, for ship incidents, its type) are the ones on
  screen, whichever control set them (`view.js`).
- **Search** ignores case and accents and also covers source IDs, publishers and
  the country and type names of the current language.
- **Links to a view.** The address follows the filters, dates and search, so any
  selection can be sent, cited or reopened: `?country=RO,BG`, `?type=crash`,
  `?from=2026-10-01&to=2026-12-24`, `?q=galati`, `?tab=news` and `?only=`. The last
  one holds the narrower questions behind the figures (`casualties`, `unconfirmed`,
  `daily`, `no-daily`, `alerts`, `rest`, `with-shotdown` and the other stages; see
  `FACETS` in `app.js`). `view.js` reads and writes them and ignores what it does not
  know. A link with a search also names its language, since “Rumänien” finds nothing in
  English. Every figure, chart row and part of the 90-day change opens the records it
  counts through such a view, and a test compares the two numbers.
- **Several records on one point.** Dots that cover each other form one group. The
  top dot shows how many records it holds, and a click lists them.
- **Near me.** Records within 25, 50 or 100 km of the reader or of a point picked on
  the map. The position is not stored, sent or put in the address. The panel says
  that this is not a warning service and how many records are placed only by region.
- **Back button.** Opening a record or the charts adds one history entry, so Back
  closes it. On a phone it returns to the list where the record was opened.
- **Press.** The *Press* button explains that everything is CC BY 4.0 and gives a
  copyable credit line. It also offers a clean screenshot mode (controls hidden,
  credit badge shown, Esc to leave), the PNG snapshot, the summary card, the
  video recorder and the CSV.
- **About** opens with the project's authors and licence.
- **Top bar.** On desktop, `fitTopbar()` in `app.js` hides lower-priority
  details step by step until the bar fits one row in the current language
  (`data-compact` levels in `styles.css`). It stacks the stats under the brand
  only if even the most compact row is too wide.
- **Casualty badges** come from `casualties: true` on records in
  `drone-map/data/events.json`, not from a list in the interface.

## Charts & figures

*Charts & figures* (from Press, from the trend dialog, or at `/#stats`) holds the
register's numbers for reporters. Everything is computed in the browser from the
same records as the map, so it updates with every data commit.

- **By the numbers.** Headline figures, each with a sentence to quote that
  already names the source. The month figure compares the current month so far
  with the same days of the previous month. Four of them also appear in Press.
  The rules that keep the sentences true:
  - They count *records*, not incidents, attacks or drones, and say in how many no
    foreign drone has been confirmed: the `candidate` records, where the object or
    its foreign origin is unresolved, and the civil-protection warnings.
  - A country's records are “linked to this country”: some happened offshore or
    only passed through.
  - No percentage on fewer than ten earlier records (`MIN_BASE`); both counts are
    given instead.
  - The 90-day trend also states the change without the Greek military's daily
    reports, which start on 30 July and count one record a day.
  - The shoot-down figure and the *What happened* chart use the same count. The
    map's type filter can differ, because each record has one colour there.
- **Charts.** Records per month (by outcome), records by country, what happened
  (stages), Black Sea ship incidents, a calendar of every day, sources per record
  and the most cited publishers. Each chart has a one-line takeaway, a table, a
  CSV and a PNG download with title, notes and credit. Selecting a month, day or
  vessel shows those records on the map.
- **Country.** The selector at the top scopes every figure, chart and card.
- **Share cards.** Square (1080×1080) or story (1080×1920) images for any month
  or the year so far, drawn in the visitor's language.

**Ask the register**, in the charts dialog, counts any type of record in any country
and period, and gives the sentence, the records, a link and a CSV. **Share** in a
record draws a square or vertical card with its reviewed headline and full TL;DR.
Outside English the card leaves out the status line, which exists only in English.

Exported images and videos carry the active filters, the period and, when
something is filtered out, “8 of 324 records”. Video is MP4 where the browser can
record it and WebM elsewhere.

The code is split three ways: `stats.js` computes the figures (pure functions,
tested in `tests/test_stats.cjs`), `charts.js` lays charts out as scenes that it
draws as SVG on the page and onto a canvas for downloads, and `app.js` builds the
view and its sentences. Strings are the `charts.*` keys in `i18n/<lang>.js`.

## What changed, and feeds

`updates/` lists every record added, changed or withdrawn, by day and country, with
the withdrawn records and the reason. The map shows “Since your last visit: 8 new · 7
updated” above the list, and each record says when it was added and updated.

Nothing about this is maintained by hand. `node drone-map/scripts/history.js` compares
the successive versions of `drone-map/data/events.json` in git and writes
`changes.json` and one Atom feed per language and country, plus one for all records
and one for the ships: `feeds/ro/romania.xml`, `feeds/en/ships.xml`. The deploy job
runs it, so the files are not committed. Run it once to see them in a local copy;
without them the notes stay hidden. Fields that only serve the research, such as
review dates, are not announced (`ASPECTS` in the script). An entry always carries the
record's current text; when that changed after the entry's date, it begins with
“Updated: 19 December 2026”. `changes.js` reads the list.

## The Black Sea, ship by ship

`black-sea/` tells the escalation one record at a time while the reader scrolls. It
takes its steps from `maritimeEscalation()`, like the banner, so a new ship record
joins by itself. The map is drawn from `geo-outline.js`, without tiles. Every step has
an address: `black-sea/#N267`.

Both pages use `site.js` for the data, the language and the menu, and `locale.js`,
shared with the map, for texts, dates and plurals.

## Social preview image

The image shown when someone shares the site is drawn by `og/card.html` from
the same data files as the map. It shows the 90-day trend, a map of the
records and the latest incident. Event links use a separate neutral overview
with no incident headline or highlighted latest marker, so their thumbnails
cannot name a different incident from the linked page. The deploy job renders
both `og-image.png` and `og-overview.png` with headless Chrome before publishing.
Each data update that reaches `main` also updates the images; neither PNG is committed.

The build versions the `og:image` URLs on the homepage and every production
event page with a hash of the card's inputs. This gives image caches a new URL
once the data changes. `--check` also rejects stale versions on event pages.
Platforms may separately cache page metadata until they recrawl the link.
To preview the cards, open <http://127.0.0.1:4174/og/card.html> at 1200×630
(append `?view=overview` for the neutral card), or render both:

```sh
python3 drone-map-revamp/og/render.py
```

The script needs Chrome (`google-chrome`, `chromium` or the macOS app, or set
`CHROME`) and network access for the Google Fonts the cards use. It checks
that actual font faces loaded, and validates the DOM and screenshot from the
same navigation. Both cards must pass before either output is replaced.
`--out /tmp/og-image.png` writes both images in `/tmp` for local checks.

Recording pauses automatically when its tab is hidden, including unfinished audio tails,
and resumes from the same date when the tab becomes visible again. Map framing accounts
for the open studio; event stepping follows the selected country, outcome and date filters.

Regression checks:

```sh
node --test drone-map-revamp/tests/*.cjs
python3 -m unittest discover -s drone-map-revamp/tests -v
node drone-map/scripts/check-i18n.js --dir drone-map-revamp/i18n
```

## Map outline for exports

Browsers cannot export the interactive map's tiles, so the PNG and video exports,
the share cards and the social preview draw their own land and borders from
`geo-outline.js`. `drone-map/scripts/build-geo-outline.js` bakes that file from
Natural Earth (public domain); its header has the commands. The result is
committed, so neither the site nor CI needs the packages. Natural Earth draws who
controls a territory, so the script corrects two places to the EU and UN
position: Crimea belongs to Ukraine, and Cyprus is one country. The labels in the
file are edited by hand.

## Key Changes in This Revamp

1. **Latest Incidents Visible Immediately Above the Fold**
   - Replaced the tall static sidebar header (`THE EVENT REGISTER`, `"A year in the air..."`, intro paragraph, and inline monthly bar chart) and redundant floating map title box with a **56px compact command bar** that shows live totals (`164 records · 10 EU countries · 23 Oct cutoff`), an interactive **90-Day Surge Pill (`▲ +336%`)** with a mini spark-bar that opens the full monthly breakdown modal on demand, and a **⚓ Black Sea Escalation** turning-point pill.
   - The left panel starts immediately with the latest incidents (`23 Oct 2026` at the top) plus instant search, country filter, and outcome-type filter.

2. **Spotlight: "When Things Took a Dark Turn" — Black Sea Maritime Escalation**
   - The banner, dialog, filter and replay share one selection of Romanian and Bulgarian shipping records from 5 October onward. Their end date is the latest included ship incident, and their count is the number of records, not drones or vessels. Dates and counts are localized in all interface languages.
   - New records using the database’s existing `reported_offshore_drone_strike`, `reported_maritime_drone_strike` or `suspected_maritime_drone_attack` types are included automatically. The three legacy summer shipping records (E033, E034, E053) remain in the dialog as precursors. Excluded records, offshore debris and platform incidents are omitted from this shipping selection.
   - The ordinary database build is sufficient; no interface ID, date or translated-text edits are needed for later shipping additions. Territorial-water labels still come only from the explicit jurisdiction qualifier. Existing casualty badges remain separately curated; inclusion as a ship incident does not imply casualties or establish an attacker.

3. **Headlines, TL;DR Summaries & News Articles Brought Forth**
   - Exported the reviewed editorial copy (`headline`, `description` TL;DR, and multi-paragraph `summary`) from `drone-map/data/pages.json` and `drone-map/data/events.json` into `pages-data.js` for all 164 mapped records.
   - **Feed Cards** show the full journalistic headline, a visible **TL;DR box**, outcome/maritime/casualty/unidentified-object badges, and **direct clickable news source chips (`📰 Publisher ↗`)** right on the card.
   - Added a **News Articles & Sources** tab in the feed (`230+` cited news reports) showing every article's headline, publisher, date, researcher verification/audit summary, and a one-click jump to the mapped incident.
   - **Redesigned Incident Briefing Drawer (`#detail`)**: Places the **Executive TL;DR Summary** and a **2×2 Key Facts Grid** (*What Happened*, *Drone / Vehicle*, *Impact & Damage*, *Response & Outcome*) at the very top, followed by an explicit **Attribution & Uncertainty Callout**, media/news articles with audit summaries, and a collapsible `<details>` section for the 16 raw technical register fields.

4. **Relocated Time-Interval & Playable History Studio + Video Recording Export**
   - Moved the timeline scrubber out of the permanent 158px bottom row so the map and feed get 100% of the viewport height.
   - Placed a compact floating **Replay History & Studio** pill on the map (and a `History & Record` button in the header) that expands into the **Timeline & Recording Studio**.
   - **Custom Time Intervals**: Pick any `From` and `To` date or use quick presets (`Full Year`, `Last 30d`, `Last 90d`, `Aug–Oct Surge`, `October`, `⚓ Ship Strikes`) to filter the map, feed, and replay bounds.
   - **Download Your Own Recording**: Click **Record & Download Video** to render and download a self-contained `.mp4`/`.webm` video (landscape, square or vertical) recording of the selected interval replay (complete with animated markers, ripples, date counter, live latest-headline ticker, and pentatonic + metallic bell audio), or export a **PNG snapshot** or **CSV dataset** of the selected interval.
