# Canonical event database

These JSON files are the source of truth for the map. They are maintained in Git;
no database server, credentials or third-party Python packages are required.

| File | Contents |
| --- | --- |
| `events.json` | Individual events, provisional/unidentified candidates and excluded records retained for correction pages. Includes approximate map anchors, outcome stages, uncertainty and source IDs. Ordered by stable ID for editing. |
| `sources.json` | Shared bibliography keyed by source ID: publisher, title, URL, audit notes and the publication-date label when known. |
| `contexts.json` | Non-additive aggregate/context records. Never counted or mapped as individual events. |
| `dataset.json` | Schema version, inclusive reporting cutoff and the filenames/SHA-256 hashes of archived research. |
| `pages.json` | Optional editorial copy for each record's page: URL slug, headline, search description, summary and the hash of the facts it was written from. See [Record page copy](#record-page-copy). |
| `page-urls.json` | Permanent URL slug for each event ID. The builder registers new URLs here; commit additions with the generated pages. Existing entries must not be changed. |
| `watchlist.md` | Editorial follow-up leads without an established drone connection, plus coverage gaps. Not an input to map counts, replay, event pages or trends. |

The original Markdown files at the repository root are research snapshots, not
editable database inputs. Keep them unchanged. The original supplement’s daily
reports and precautionary alerts remain in those snapshots and are not mapped.
Specifically selected later civil-protection alerts may be included under
Alert / other, with an explicit no-incursion finding where applicable. The
14 October northern Tulcea RO-Alert is included on that basis; it does not
restore previously excluded records or imply a confirmed foreign incursion.

Selected aftermath of foreign drone attacks can also be mapped when it reaches
Romania: MARIAM M's drift into Romanian waters and 16 November grounding is one
`drone_damaged_vessel_grounding` record under Alert / other. Date and position refer
to the documented Romanian occurrence; its September Ukrainian strike remains
background, with no new strike or transferred casualties counted. Subsequent
salvage updates belong to the same record. This type is included in the Black Sea
shipping replay, retaining its gray category.

The migration preserved all 112 mapped records, eight context records, 169 sources
and 114 anchors, including the reviewed Solca and Neptun Deep classifications.
Those are migration totals, not hard-coded limits. All browser record fields were
compared with the previous export; no research claims or locations changed.

## Incursion inclusion rule

A verified drone incursion into EU national airspace qualifies for publication
regardless of the intended target. Do not require proof that the drone intended
to attack an EU location or deliberately entered EU territory. Preserve
uncertainty about operator, intent and target in the record; it does not negate
a verified incursion. This does not broaden inclusion to ordinary lawful domestic
flights or replace the existing criteria for discoveries, alerts, candidates and
offshore incidents.

For this register, modern cruise missiles are included in the drone reporting scope and totals. Apply the same verified incursion rule to them, including when not deliberately aimed at an EU location. Preserve the precise cruise-missile identification and strength of the evidence. The Pyhäjärvi shoot-down (N277) is included on this basis. A recovery alone does not establish a qualifying incursion.

Cross-border balloon incursions and balloon-smuggling incidents also fall within the register’s drone reporting scope and mapped totals even without proven active guidance. Preserve balloon identity, unknown or alleged origin, payload, purpose, criminal versus military context, and confirmed outcome. Do not equate balloons with powered UAVs or confirmed attacks, or count ordinary lawful domestic balloon activity. Report individual dated and locatable cases separately; aggregate shipment tallies remain non-additive. The Romanian episode N254 and Kaunas airport episode N283 qualify under this rule.

Foreign military aircraft incursions into EU national airspace also fall within the expanded register scope, including crewed aircraft. Retain the exact aircraft identity and certainty of entry: official suspected violations are candidates until confirmed. These are mapped incident records, not a count of drones or attacks. Routine lawful military flights, international-airspace interceptions alone and unrelated exercises do not qualify. N284 (Porvoo) is a crewed-aircraft candidate. Earlier coverage under the narrower criteria is not exhaustive for this expanded scope.

## Make an update

1. Read the existing event and its source reports. A follow-up, recovery or disposal
   of the same drone usually updates the existing record rather than creating a
   second occurrence. Keep the event ID stable.
2. Add genuinely new source reports to `sources.json` using an unused stable ID.
   Link their IDs in the event's `sources` array. Reuse existing source IDs when
   citing the same report; unused bibliography entries are allowed.
3. Edit the event directly in `events.json`. Update its uncertainty, attribution,
   classification notes and provenance as needed; add/update `reviewedOn` with the
   review date. There is no overrides file. Git records the change and author.
4. For a new event, use an unused `E###` or `N###` ID. Do not renumber existing
   records or fill gaps without checking the research: some N IDs belong to
   excluded daily reports and alerts. Add an explicit approximate anchor and
   review the outcome stages. Do not copy the previous event's `matchKey`,
   `importAction`, `normalizedLocality` or `sourceFile`; these are optional legacy
   research metadata, not required for a new directly sourced record.
5. Advance `dataset.json.cutoff` if the reporting window has grown. Dates must
   remain between 2026-01-01 (the original register start) and that cutoff,
   including later calendar years. Preserve the earlier records and URLs. For new research snapshots,
   add a new Markdown file at the repository root and register its filename/hash;
   do not replace or rehash an old snapshot to accommodate an accidental edit.
6. Set `casualties: true` on any new or updated record whose sources report deaths,
   injuries or missing people. For a ship incident off Romania or Bulgaria, use one
   of the ship record types listed under the schema below so the Black Sea
   escalation includes it.
7. Write reviewed copy for new records in `pages.json` (see below);
   `python3 drone-map/scripts/pages.py` lists the records still on automatic copy.
8. Translate every new or changed record into all 23 other languages, following
   [translations/README.md](translations/README.md). Visitors who read the map in
   another language see English cards for any record left untranslated.
   `python3 drone-map/scripts/translations.py status` must show `0 stale, 0 missing`
   for every language before you commit.
9. From the repository root, run:

   ```sh
   python3 drone-map/scripts/build-data.py
   python3 -m unittest discover -s drone-map/tests -v
   python3 drone-map/scripts/build-data.py --check
   python3 drone-map/scripts/translations.py check
   ```

10. Review and commit the JSON changes (including new `page-urls.json` entries) with the generated `drone-map/dist/events.js` and
   `drone-map/dist/events/`, `sitemap.xml` and `robots.txt`. Also commit the refreshed
   summaries, copied assets and event pages in `drone-map-revamp/`, which is the
   production folder served by GitHub Pages. The same build command refreshes both.
   It also refreshes `drone-map-revamp/asset-manifest.json` and the asset URLs in
   `drone-map-revamp/index.html`; commit these tracked outputs too. Cache versions
   are automatic, including translated summaries, so the daily updater needs no
   additional command or manual version bump.
   For routine data and editorial updates, local browser preview is optional and is not a publication gate. All automated validation remains required; verify deployment for the exact commit and the live published pages after pushing. Pull requests run the checks;
   a validated push to `main` also publishes to GitHub Pages.

To compute a new research file's hash: `shasum -a 256 filename.md`.
To validate without building: `python3 drone-map/scripts/database.py`.
`--check` never writes files and fails if any generated export/download is stale.
All inputs are validated before the builder writes its outputs.

## Record page copy

Every mapped record gets a page at `/events/<slug>/`. `pages.json` holds the reviewed copy
for those pages, keyed by event ID:

```json
"E006": {
  "slug": "2026-03-25-drone-hits-auvere-power-station-estonia",
  "headline": "Stray drone hits Auvere power station chimney in Estonia",
  "description": "The 120–160 character search snippet…",
  "summary": ["First paragraph…", "Second paragraph…"],
  "basis": "3f1c0d9e2b7a4c51"
}
```

- Write copy only from the record's own fields and keep attribution exactly as strong as
  the record. Pages show the record's status and attribution next to the summary.
- `slug` is the page URL. Never change a published slug; links and search results point
  to it. On the first build, a new record gets a slug from its date, title and country
  (or the slug in its reviewed copy). The builder saves it in `page-urls.json` even
  when no reviewed copy exists. Later date, title, country or attribution corrections
  keep that address, including on clean builds. When adding reviewed copy, use the
  registered slug; the build rejects a mismatch. Retain reservations for retired
  records so another event cannot inherit their address.
- `basis` hashes the entire record, including date explanations, title, counts and
  source IDs, plus the entries for its cited sources. Only the `reviewedOn` timestamp
  is excluded. Changing any of these facts switches to copy assembled from the record
  until someone reviews the summary. Unrelated source edits do not invalidate it.
- After writing or reviewing copy, stamp it and rebuild:

  ```sh
  python3 drone-map/scripts/pages.py accept E006
  python3 drone-map/scripts/build-data.py
  ```

`python3 drone-map/scripts/pages.py` lists every page using automatic copy and why.
Validation rejects unknown event IDs, missing fields, malformed or duplicate slugs and
empty summaries. A missing `pages.json` is valid; every page then uses automatic copy.

## Record schema (version 1)

The executable schema lives in `scripts/database.py`. Unknown fields are rejected
to catch misspelled keys. Change the schema deliberately when extending it.

Required event fields:

| Fields | Meaning |
| --- | --- |
| `id`, `title` | Stable ID and short map/list title. |
| `recordClass` | `event`, `candidate` or `excluded`. Excluded records retain correction pages but are absent from the active map and totals. Selected civil-protection alerts can be events without being incursions; unresolved discoveries can be candidates without established foreign origin. Daily summaries and the original supplement’s precautionary alerts remain outside the map. |
| `startDate`, `dateLabel`, `dateBasis` | ISO replay date, original human-readable date/range, and explanation of the date used. Optional ISO `endDate` preserves an explicit range. |
| `countries`, `location` | Original country names (semicolon-separated for multiple countries) and detailed location/scope. |
| `status`, `categories` | Research wording for status and incident types. These do not automatically determine the map color. |
| `category`, `stages` | Reviewed map color category and unique outcome stages; the first stage must equal `category`. |
| `positions` | One or more `{lat, lng, precision, label}` anchors. Precision is `locality`, `region` or `offshore`; all remain approximate. Multiple anchors still count as one event. |
| `vehicle`, `attribution`, `route`, `circumstances`, `payload` | Reported details; distinguish an observed route from operator or target attribution. |
| `impact`, `response`, `uncertainty` | Reported effects, response and limits of the evidence. Use explicit unknown/unconfirmed wording when appropriate. |
| `deduplication`, `provenance`, `classificationNote` | Counting rationale, origin/review notes and explanation of the outcome classification. `classificationNote` can be empty. |
| `sources` | Non-empty list of unique IDs present in `sources.json`. The browser's `sourceReferences` text is generated from this list, never maintained separately. |

Outcome values are `flight`, `shotdown`, `engaged`, `crash`, `strike`, `explosion`, `disposal`,
`recovery`, and `alert`. Controlled disposal is separate from an incident
explosion. A `strike` records a reported damaging drone attack without inferring
a confirmed explosion; it shares the red marker and replay note with `explosion`.
A fighter launch alone does not establish a shoot-down. Confidence and
attribution remain source-backed prose; the database does not infer them.

Optional event fields: `endDate`, `recordType`, `positionNote`, `reviewedOn`, `exclusionReason`,
`casualties`, `sourceFile`, and the retained research fields `importAction`, `normalizedLocality`,
`matchKey`. Research match keys must be unique when present. `reviewedOn` is an
editorial date and can be later than the event cutoff. `sourceFile`, when present,
must name a registered research snapshot.

`casualties: true` marks a record whose cited sources report deaths, injuries or
missing people. It shows the "Casualties / Missing" badge on the map's cards and in
the Black Sea vessel list. Leave it out otherwise; `false` is rejected. Remove it if a
correction removes every casualty. It is a display flag: adding or removing it does
not invalidate reviewed copy or translations, so give the figures themselves in
`impact`.

Ship incidents off Romania and Bulgaria join the map's Black Sea escalation (banner,
filter chip, preset and replay) automatically when `countries` starts with
`Romania` or `Bulgaria` and `recordType` is one of `reported_offshore_drone_strike`,
`reported_maritime_drone_strike`, `suspected_maritime_drone_attack`,
`unconfirmed_offshore_drone_strike` or `drone_damaged_vessel_grounding`. Use one of
these for a new ship incident rather than inventing a new type, or the escalation's
dates and counts will miss it. Only the explicit qualifier `(territorial waters)` in
`countries` labels a record as inside territorial waters. The list lives in
`drone-map-revamp/replay-data.js`.

Optional numeric fields `reported_UAVs`, `reported_airspace_violations` and
`reported_FIR_infractions` retain source-reported counts within one event record.
Use non-negative integers (at most JavaScript's safe integer limit, 2^53 − 1).
Omit an unreported count; zero means an explicitly reported zero. These different
quantities must not be added together or expanded into event rows without
separately identified occurrences. Attribute the counts in the record's prose.

Sources require `id` (matching their object key), `publisher`, `title`, `url` and
`audit`. Optional `dateLabel` preserves a publication-date label, including ranges
and later updates. Missing publication dates are not guessed.

Contexts require `id` (`A###` or `NA###`), `dateLabel`, `countries`, `status`,
`vehicle`, `attribution`, `uncertainty`, `deduplication` and `sources`. They can also
carry the descriptive research fields, `sourceFile`, `reviewedOn` and legacy
`importAction`. They have no map positions or replay date.

## Excluding a resolved domestic or non-qualifying record

Keep its ID, discovery date and published slug. Set `recordClass` to `excluded`,
add a source-backed `exclusionReason` and `reviewedOn`, and review its status,
attribution and page copy. Remove any legacy `importAction`. The reason is required
for an excluded record and forbidden on active records, to prevent contradictory
publication state. This is an additive extension of schema version 1.

The builder keeps the correction page at the same URL, with an explicit exclusion
notice and its sources, and keeps it in the sitemap. It omits the record from
`dist/events.js`, the active record index, country totals and active-page navigation.
Therefore the map, replay and trends cannot count it. The correction page links
back to the current register rather than offering a map marker that no longer
exists. New evidence can restore the record under its existing ID and URL after
removing `exclusionReason` and reviewing its class and copy again.

N081 (Karwia) is the first excluded record: Poland identified the discovery as a
domestic test drone. Its earlier provisional inclusion remains traceable in Git
and the correction page. A lead without an established qualifying connection
belongs in `watchlist.md` until evidence supports adding a mapped record. WINE
TRADER illustrates this progression: initially a fire-only lead, it was promoted
to N090 on 16 October after later drone-strike reporting. Its dated watchlist note
remains as history and is not an additional record.

## Sources that repeat one statement

Thirteen links can still be one confirmation, when most of them quote the same press
release. `source-groups.json` joins such sources, and the record then says “3 of these
sources repeat one statement”. The file is optional: a record without an entry shows
its sources as before.

```json
"N271": [
  {
    "statement": "Romanian Defence Ministry: one drone entered national airspace and was shot down over the Black Sea",
    "issuer": "Romanian Defence Ministry",
    "date": "2026-12-19",
    "original": null,
    "sources": ["U614", "U616", "U617"]
  }
]
```

- Group sources only when their `audit` notes say that they carry the same statement
  or the same agency report. When in doubt, leave them apart.
- Leave out a source that adds reporting of its own.
- `original` is the statement itself, if the record cites it, otherwise `null`.

## Generated files and checks

`scripts/build-data.py` reads and validates the four files together, sorts events
by replay date and ID, generates `dist/events.js`, and copies archived research
byte for byte for download. The browser contract is unchanged. The media fetcher
also reads the canonical database, so it cannot silently use a stale map export.

Validation checks duplicate JSON keys and record IDs, required/unknown fields,
calendar dates/ranges/cutoff, category/stage consistency, finite coordinate ranges,
duplicate anchors within a record, source references and HTTP(S) URLs, and research
file hashes. It does not infer whether two differently identified reports describe
the same real-world incident, verify the truth of a claim, or fetch source URLs.
Editorial review is still required for those decisions.

## Latest research coverage

The 15 November review is a partial EU27 public-source check for 11–15 November with at least 72 hours of overlap. The earlier Saturday retrospective remains documented in watchlist.md. Inclusive cutoff is 15 November because one selected alert ended after midnight; this does not certify exhaustive coverage. Greek and other gaps remain open. Records include candidates, selected alerts and offshore context, not confirmed-attack totals.

### Civil-protection aircraft warning scope (31 December 2026)

Documented public air-warning episodes for suspected foreign aircraft of any type
(UAVs, balloons, cruise missiles, crewed aircraft or unidentified aerial objects)
qualify as warning records even without established national-airspace penetration.
Keep them separate from confirmed crossings and attacks. Group messages covering
multiple recipient areas when a common trigger is documented. When a distinct
trigger is unresolved, retain the documented warning as a candidate, not an
additional confirmed physical occurrence. Broad warned-area markers do not locate
an aircraft or establish its path. Ordinary lawful domestic aviation and unrelated
safety alerts remain outside scope.
