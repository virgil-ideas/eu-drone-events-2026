"""Integrity and publishing regressions for the file database (standard library)."""
import copy
import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
from database import DataError, DESCRIPTIVE, browser_data, load_database, read_json, validate_database, validate_source_groups

spec = importlib.util.spec_from_file_location('build_data', SCRIPTS / 'build-data.py')
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.data_dir = self.root / 'data'
        self.data_dir.mkdir()
        self.output_dir = self.root / 'dist'
        research = b'# Original research\n'
        (self.root / 'research.md').write_bytes(research)
        event = {key: 'Research note' for key in sorted(DESCRIPTIVE)}
        event.update(id='E001', startDate='2026-01-02', dateLabel='2026-01-02', title='Example',
                     countries='Romania', recordClass='event', category='crash',
                     stages=['crash', 'flight', 'recovery'], sources=['S01'],
                     classificationNote='', sourceFile='research.md',
                     positions=[{'lat': 47.7, 'lng': 25.85, 'precision': 'locality', 'label': 'Solca'}])
        self.database = {
            'dataset': {'schemaVersion': 1, 'cutoff': '2026-09-24', 'researchFiles': [
                {'name': 'research.md', 'sha256': hashlib.sha256(research).hexdigest()}]},
            'events': [event],
            'contexts': [{'id': 'A001', 'dateLabel': 'January–September', 'countries': 'Romania',
                          'status': 'Aggregate', 'vehicle': 'Several', 'attribution': '',
                          'uncertainty': '', 'deduplication': 'Do not add to event totals', 'sources': ['S01']}],
            'sources': {'S01': {'id': 'S01', 'publisher': 'Example', 'title': 'Report',
                               'audit': '', 'url': 'https://example.org/report'}},
        }

    def save(self):
        for name, value in self.database.items():
            (self.data_dir / f'{name}.json').write_text(json.dumps(value), encoding='utf-8')

    def validate(self):
        return validate_database(self.database, self.root)

    def build(self, check=False):
        return builder.build(self.data_dir, self.output_dir, self.root, check=check)

    def published(self):
        return {path.relative_to(self.output_dir).as_posix(): path.read_bytes()
                for path in self.output_dir.rglob('*') if path.is_file()}

    def test_current_repository_is_valid(self):
        load_database()

    def test_additions_and_reviewed_corrections_need_no_overrides(self):
        event = self.database['events'][0]
        event['response'] = 'Reviewed correction'
        event['reviewedOn'] = '2026-09-25'  # A review may be later than the occurrence cutoff.
        added = copy.deepcopy(event)
        added.update(id='N064', startDate='2026-01-01')
        del added['sourceFile']  # Directly sourced records do not need a new research snapshot.
        self.database['events'].append(added)
        self.validate()
        exported = browser_data(self.database)
        self.assertEqual([e['id'] for e in exported['events']], ['N064', 'E001'])
        self.assertEqual(exported['events'][1]['response'], 'Reviewed correction')
        self.assertEqual(len(exported['contexts']), 1)

    def test_new_year_keeps_archive_and_publishes_january(self):
        self.save()
        self.build()
        old_urls = json.loads((self.data_dir / 'page-urls.json').read_text())
        self.database['dataset']['cutoff'] = '2027-01-04'
        added = copy.deepcopy(self.database['events'][0])
        added.update(id='N064', startDate='2027-01-01', dateLabel='2027-01-01')
        self.database['events'].append(added)
        self.save()
        self.validate()
        self.build()
        self.build(check=True)
        urls = json.loads((self.data_dir / 'page-urls.json').read_text())
        self.assertEqual(urls['E001'], old_urls['E001'])
        self.assertTrue(urls['N064'].startswith('2027-01-01'))
        index = self.published()['events/index.html'].decode()
        self.assertIn("January &#39;27", index)
        self.assertIn("January &#39;26", index)
        self.assertLess(index.index("January &#39;27"), index.index("January &#39;26"))
        self.assertEqual([e['id'] for e in browser_data(self.database)['events']], ['E001', 'N064'])
        added['startDate'] = '2027-01-05'
        with self.assertRaises(DataError):
            self.validate()

    def test_duplicate_record_ids_and_match_keys_fail(self):
        event = self.database['events'][0]
        self.database['events'].append(copy.deepcopy(event))
        with self.assertRaisesRegex(DataError, 'duplicate record ID'):
            self.validate()
        self.database['events'][1]['id'] = 'E002'
        for record in self.database['events']:
            record['matchKey'] = 'same-research-occurrence'
        with self.assertRaisesRegex(DataError, 'duplicate research match key'):
            self.validate()

    def test_strike_can_be_published_without_inferred_explosion(self):
        event = self.database['events'][0]
        event.update(category='strike', stages=['strike'], reported_UAVs=3,
                     impact='Vessel damaged; all 15 crew rescued.')
        self.save()
        self.build()
        exported = browser_data(load_database(self.data_dir, self.root))['events']
        self.assertEqual(len(exported), 1)
        self.assertEqual(exported[0]['category'], 'strike')
        self.assertEqual(exported[0]['stages'], ['strike'])
        self.assertEqual(exported[0]['reported_UAVs'], 3)
        self.build(check=True)

    def test_source_groups_only_join_sources_of_their_own_record(self):
        first = self.database['events'][0]
        first['sources'] = ['S01', 'S02']
        self.database['sources']['S02'] = {**self.database['sources']['S01'], 'id': 'S02', 'url': 'https://example.com/2'}
        group = {'statement': 'Ministry: one drone', 'issuer': 'Ministry', 'date': '2026-01-02', 'original': 'S01', 'sources': ['S01', 'S02']}
        def check(record=first['id'], **changes):
            self.database['sourceGroups'] = {'schemaVersion': 1, 'groups': {record: [{**group, **changes}]}}
            validate_source_groups(self.database)
        check()
        self.assertEqual(browser_data(self.database)['sourceGroups'][first['id']][0]['original'], 'S01')
        check(date=None, original=None)
        for changes, message in [({'record': 'E999'}, 'unknown record'), ({'sources': ['S01']}, 'at least two'),
                                 ({'sources': ['S01', 'S01']}, 'at least two'), ({'sources': ['S01', 'S99']}, 'not among'),
                                 ({'original': 'S99'}, 'one of the sources'), ({'statement': ' '}, 'empty')]:
            with self.subTest(changes), self.assertRaisesRegex(DataError, message):
                check(**changes)

    def test_source_references_cannot_dangle_or_repeat(self):
        for collection in ('events', 'contexts'):
            for refs, message in [([], 'non-empty array'), (['S99'], 'unknown source'),
                                  (['S01', 'S01'], 'duplicate values')]:
                with self.subTest(collection=collection, refs=refs):
                    self.database[collection][0]['sources'] = refs
                    with self.assertRaisesRegex(DataError, message):
                        self.validate()
            self.database[collection][0]['sources'] = ['S01']

    def test_source_identity_and_links_are_validated(self):
        source = self.database['sources']['S01']
        source['id'] = 'S02'
        with self.assertRaisesRegex(DataError, 'must match the source key'):
            self.validate()
        source['id'] = 'S01'
        for url in ['javascript:alert(1)', '/relative', 'https://', 'https://example.org/a b',
                    'https://user:password@example.org', 'https://example.org:bad', 'https://[broken']:
            with self.subTest(url=url):
                source['url'] = url
                with self.assertRaisesRegex(DataError, 'HTTP'):
                    self.validate()

    def test_invalid_dates_and_ranges_fail(self):
        event = self.database['events'][0]
        for value in ['2026-02-30', '2026-2-01', '2025-12-31', '2026-09-25']:
            with self.subTest(value=value):
                event['startDate'] = value
                with self.assertRaises(DataError):
                    self.validate()
        event['startDate'] = '2026-01-02'
        event['endDate'] = '2026-01-01'
        with self.assertRaisesRegex(DataError, 'dates must be ordered'):
            self.validate()
        event['endDate'] = '2026-09-25'
        with self.assertRaisesRegex(DataError, 'cutoff'):
            self.validate()

    def test_coordinate_ranges_and_types_fail(self):
        position = self.database['events'][0]['positions'][0]
        for key, values in [('lat', [91, -91, True, '47', float('nan'), float('inf')]),
                            ('lng', [181, -181])]:
            previous = position[key]
            for value in values:
                with self.subTest(key=key, value=value):
                    position[key] = value
                    with self.assertRaisesRegex(DataError, 'finite number'):
                        self.validate()
            position[key] = previous

    def test_multiple_anchors_count_as_one_record(self):
        event = self.database['events'][0]
        event['positions'].append({'lat': 48, 'lng': 26, 'precision': 'region', 'label': 'Second region'})
        self.validate()
        self.assertEqual(len(browser_data(self.database)['events']), 1)
        event['positions'].append(copy.deepcopy(event['positions'][0]))
        with self.assertRaisesRegex(DataError, 'duplicate anchor'):
            self.validate()

    def test_excluded_records_are_retained_but_never_exported_to_the_map(self):
        record = self.database['events'][0]
        record.update(recordClass='excluded', exclusionReason='Identified as domestic.',
                      reviewedOn='2026-09-25')
        self.validate()
        self.assertEqual(browser_data(self.database)['events'], [])
        self.assertEqual(self.database['events'][0]['id'], 'E001')

    def test_exclusion_requires_a_reason_and_review_date(self):
        record = self.database['events'][0]
        record['recordClass'] = 'excluded'
        with self.assertRaisesRegex(DataError, 'exclusionReason'):
            self.validate()
        record['exclusionReason'] = 'Identified as domestic.'
        with self.assertRaisesRegex(DataError, 'reviewedOn'):
            self.validate()
        record['reviewedOn'] = '2026-09-25'
        record['importAction'] = 'ADD_EVENT'
        with self.assertRaisesRegex(DataError, 'legacy import action'):
            self.validate()
        del record['importAction']
        record['recordClass'] = 'event'
        with self.assertRaisesRegex(DataError, 'only excluded'):
            self.validate()

    def test_reported_counts_are_optional_and_do_not_multiply_events(self):
        exported = browser_data(self.validate())['events']
        self.assertNotIn('reported_UAVs', exported[0])
        counts = {'reported_UAVs': 1, 'reported_airspace_violations': 2,
                  'reported_FIR_infractions': 1}
        self.database['events'][0].update(counts)
        exported = browser_data(self.validate())['events']
        self.assertEqual(len(exported), 1)
        self.assertEqual({key: exported[0][key] for key in counts}, counts)
        self.database['events'][0]['reported_FIR_infractions'] = 0
        self.validate()  # An explicit zero is distinct from an unreported count.

    def test_reported_counts_reject_invalid_values(self):
        event = self.database['events'][0]
        for key in ('reported_UAVs', 'reported_airspace_violations', 'reported_FIR_infractions'):
            for value in (-1, 1.5, 1.0, '1', True, False, None, 2**53):
                with self.subTest(key=key, value=value):
                    event[key] = value
                    with self.assertRaisesRegex(DataError, key + ': expected a non-negative safe integer'):
                        self.validate()
            del event[key]

    def test_outcome_stages_and_record_classes_are_consistent(self):
        event = self.database['events'][0]
        for key, value in [('category', 'unknown'), ('stages', []), ('stages', ['flight']),
                           ('stages', ['crash', 'unknown']), ('stages', ['crash', 'crash']),
                           ('recordClass', 'daily'), ('positions', []), ('importAction', 'ADD_ALERT')]:
            with self.subTest(key=key, value=value):
                original = copy.deepcopy(event)
                event[key] = value
                with self.assertRaises(DataError):
                    self.validate()
                event.clear()
                event.update(original)

    def test_unknown_or_missing_fields_fail(self):
        event = self.database['events'][0]
        event['startDtae'] = '2026-01-02'
        with self.assertRaisesRegex(DataError, 'unknown fields'):
            self.validate()
        del event['startDtae']
        del event['uncertainty']
        with self.assertRaisesRegex(DataError, 'missing fields'):
            self.validate()

    def test_json_reader_rejects_duplicate_keys_and_nonfinite_numbers(self):
        path = self.data_dir / 'sources.json'
        for text in ['{"S01": {}, "S01": {}}', '{"S01": {"url": "a", "url": "b"}}',
                     '{"x": NaN}', '{"x": Infinity}', '{broken']:
            with self.subTest(text=text):
                path.write_text(text)
                with self.assertRaises(DataError):
                    read_json(path)

    def test_schema_version_and_research_reference_are_checked(self):
        self.database['dataset']['schemaVersion'] = 2
        with self.assertRaisesRegex(DataError, 'unsupported schema version'):
            self.validate()
        self.database['dataset']['schemaVersion'] = 1
        self.database['events'][0]['sourceFile'] = 'missing.md'
        with self.assertRaisesRegex(DataError, 'unknown research file'):
            self.validate()

    def test_build_is_deterministic_and_preserves_research_bytes(self):
        self.save()
        self.build()
        before = self.published()
        self.build()
        self.build(check=True)
        self.assertEqual(before, self.published())
        self.assertEqual(before['research.md'], (self.root / 'research.md').read_bytes())
        data = json.loads(before['events.js'].decode()[len('window.DRONE_DATA = '):-2])
        self.assertEqual(data['events'][0]['sourceReferences'], '[S01][S01]')

    def test_check_detects_stale_output_without_writing(self):
        self.save()
        with self.assertRaisesRegex(DataError, 'stale'):
            self.build(check=True)
        self.assertFalse(self.output_dir.exists())
        self.build()
        output = self.output_dir / 'events.js'
        before = output.read_bytes()
        self.database['events'][0]['impact'] = 'Reviewed impact'
        self.save()
        with self.assertRaisesRegex(DataError, 'stale'):
            self.build(check=True)
        self.assertEqual(output.read_bytes(), before)

    def test_invalid_input_never_overwrites_published_files(self):
        self.save()
        self.build()
        before = self.published()
        self.database['events'][0]['sources'] = ['S99']
        self.save()
        with self.assertRaisesRegex(DataError, 'unknown source'):
            self.build()
        self.assertEqual(before, self.published())

    def test_changed_or_missing_research_blocks_build(self):
        self.save()
        (self.root / 'research.md').write_text('Accidental research edit')
        with self.assertRaisesRegex(DataError, 'archived research changed'):
            self.build()
        self.assertFalse(self.output_dir.exists())
        (self.root / 'research.md').unlink()
        with self.assertRaisesRegex(DataError, 'research file missing'):
            self.build()


if __name__ == '__main__':
    unittest.main()
