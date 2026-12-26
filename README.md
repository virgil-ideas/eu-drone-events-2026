# Europe Drone Events · 2026

[Open the interactive map](https://droneincidents.eu/) · [Browse every record](https://droneincidents.eu/events/)

A zoomable map and timeline replay of the EU foreign-drone research register, beginning 1 January 2026 and continuing across calendar years. The canonical [dataset metadata](drone-map/data/dataset.json) supplies the inclusive reporting cutoff. [Event records](drone-map/data/events.json), [sources](drone-map/data/sources.json) and [non-additive contexts](drone-map/data/contexts.json) remain accessible as data even if the map domain is unavailable. Selected alerts, candidates, excluded records and offshore context are distinguished from confirmed territorial incursions.

The 26 December 2026 review adds the 25 December Tulcea warning and backfills the 30 July and 20 November Polish cruise-missile episodes under the clarified inclusion rule. Modern cruise missiles and qualifying cross-border balloons, including smuggling balloons, count in this register; precise identification and uncertainty are retained. The 26 December scope review also reclassifies the 15 December Romanian balloon episode and adds the 19 December Kaunas Airport smuggling-balloon incident. The evening scope clarification also includes foreign military aircraft incursions, including crewed aircraft; N284 records the suspected 25 December Porvoo violation separately from N277. Mapped record totals are not a count of drones or confirmed attacks. Historical crewed-aircraft coverage remains incomplete. The reporting cutoff is 25 December; see the [watchlist](drone-map/data/watchlist.md) for the bounded country checks, corrections and outstanding gaps.

Every record has an individual marker with a minimum visible size. Colors distinguish flights (blue), shoot-downs or armed engagements (purple), crashes (orange), reported strikes or explosions (fire red), controlled disposal (slate teal), recoveries (yellow), and alerts or other outcomes (gray). A trend panel compares the last 90 calendar days with the preceding 90 days, and a running-total curve sits above the timeline. Selecting a record shows images or video from the linked reports, then its sources, uncertainty and counting notes. The interface is available in all 24 official EU languages; record fields stay in the original English. On phones, the first homepage visit opens the map. Later visits in the same browser open Incidents. Replay defaults to 2× (16 calendar days per second), with 1× and 4× also available. You can pause, scrub to a date, or step between event dates. New events ripple and play quiet pentatonic notes by type, combining into chords on shared dates. Strikes, explosions, shoot-downs and armed engagements have longer, textured bell sounds; the other categories retain their regular pings. Shoot-downs and armed engagements keep their original pitches. All sounds finish naturally and can overlap, with no delay to event timing. Sound can be muted.

Positions are approximate editorial anchors. These are record counts, not a count of confirmed attacks or unique drones. Aggregate/context records remain separate from the map count. Daily bulletins and their reported aircraft/crossing totals are not counted as individual events.

## Run locally

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory drone-map-revamp
```

Open <http://127.0.0.1:4173/>. No API key or package installation is required.

See the [interface guide](drone-map-revamp/README.md) for the production UI and [project documentation](drone-map/README.md) for data handling, colors, replay behavior and limitations. The [original Markdown register](eu_foreign_drone_events_2026_consolidated.md) and [deduplicated update](eu_foreign_drone_events_2026_final_update_deduped.md) are preserved unchanged in the repository.

## Update the data

The map's source of truth is a validated JSON database in [`drone-map/data`](drone-map/data/README.md). Events include their coordinates, classifications and reviewed corrections; sources and non-additive context records have their own files. The original Markdown files are preserved research snapshots. To update an event, edit its canonical JSON record and rebuild:

```sh
python3 drone-map/scripts/build-data.py
python3 -m unittest discover -s drone-map/tests -v
python3 drone-map/scripts/build-data.py --check
```

The [editing guide](drone-map/data/README.md) documents adding events, reviewing sources and publishing changes. Git preserves the edit history; no database server or additional packages are required.

## Publish

GitHub Actions runs integrity tests and checks the JavaScript and generated data on pull requests and pushes, then deploys `drone-map-revamp` to GitHub Pages on each push to `main`. The workflow can also be started manually from the Actions tab. The canonical database remains in `drone-map/data`; its build refreshes both interfaces. The previous interface remains in `drone-map/dist` and can be restored by changing the upload path in `.github/workflows/pages.yml`.

See the [latest coverage and source limitations](drone-map/data/watchlist.md). The inclusive data cutoff is not a certificate of complete EU-wide coverage. Original research archives remain unchanged.
