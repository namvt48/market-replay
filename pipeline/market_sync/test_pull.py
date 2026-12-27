"""Khôi phục cửa sổ: đúng tháng, cache hỏng, khóa và công bố nguyên tử."""
import fcntl
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import zstandard as zstd

from . import store
from .pull import Cache, current, pull, pull_unified_locked, restore_source, reuse_unified_locked
from .test_bars import binary, ts


class PullTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.cache = Cache(self.root)
        self.files = {'replay': {}, 'flow': {}, 'sources': {}}
        self.original = binary([(ts('2025-01-31T23:59'), 100, 102, 99, 101, 9)])
        self.add('replay', 'bars/NQ/2025-01/1m.rbr', self.original)
        self.add('replay', 'bars/NQ/2025-02/1m.rbr', b'other month')
        self.add('replay', 'bars/ES/2025-01/1m.rbr', b'other symbol')
        self.add('replay', 'meta/symbols.json', b'[{"symbol":"NQ","tickSize":0.25,"kind":"future"}]')
        self.add('flow', 'flow/NQ/2025-01/31.json', b'[[1738367940,[[100,5,4]]]]')
        self.add('replay', 'econ/calendar.jsonl', b'{}\n')
        self.add('replay', 'private/app.db', b'private')
        self.files['unified'] = self.files['replay'] | self.files['flow']
        loader = patch.object(store, 'load', side_effect=lambda name, **kw: ('rev', self.files[name]))
        self.load = loader.start()
        self.addCleanup(loader.stop)

    def add(self, kind, key, data):
        blob = zstd.ZstdCompressor().compress(data)
        h = store.digest(blob)
        (self.cache.objects / f'{h}.zst').write_bytes(blob)
        self.files[kind][key] = [h, len(blob), len(data)]

    def fetch(self, with_flow=True):
        return pull(self.root, {'NQ'}, '2025-01', '2025-01', with_flow)

    def test_selective_resume_and_failed_replacement(self):
        link = self.fetch()
        before = link.resolve()
        self.assertEqual((link / 'bin/NQ.1m.bin').read_bytes(), self.original)
        self.assertEqual(json.loads((link / 'meta/symbols.json').read_bytes())[0]['ranges']['1m']['to'],
                         ts('2025-01-31T23:59'))
        self.assertFalse((link / 'bin/ES.1m.bin').exists())
        self.assertFalse((link / 'private').exists())
        self.assertTrue((link / 'flow/NQ/2025-01/31.json').exists())
        self.assertTrue((link / 'econ/calendar.jsonl').exists())
        self.add('replay', 'bars/NQ/2025-01/1m.rbr', b'bad header')
        with self.assertRaises(ValueError):
            self.fetch()
        self.assertEqual(link.resolve(), before)
        self.add('replay', 'bars/NQ/2025-01/1m.rbr', self.original)
        (before / 'app.db').write_bytes(b'journal')
        self.fetch(False)
        self.assertFalse((link / 'flow').exists())
        self.assertEqual((before / 'app.db').read_bytes(), b'journal')

    def test_reader_lock_and_cache_corruption(self):
        with (self.root / '.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            with self.assertRaises(BlockingIOError):
                self.fetch()
        h, length, _ = self.files['replay']['meta/symbols.json']
        (self.cache.objects / f'{h}.zst').write_bytes(b'X' * length)
        with patch.object(store, 'transfer') as transfer, self.assertRaises(ValueError):
            self.fetch()
        self.assertEqual(transfer.call_args.args[1], {h})
        self.assertFalse((self.root / 'current').exists())

    def unified(self, *, revision=None):
        return pull_unified_locked(self.root, {'NQ'}, '2025-01', '2025-01', revision=revision)

    def reuse(self):
        return reuse_unified_locked(self.root, {'NQ'}, '2025-01', '2025-01')

    def test_vps_window_uses_only_selected_snapshots_and_reference_data(self):
        from .pull import pull_unified_locked, reuse_unified_locked
        self.files['trtrade'] = {}
        self.files['sources'] = {}
        self.add('trtrade', 'trtrade/index.json', b'[["NQ","big","2025-01-31",1738367940,1738367941],'
                 b'["ES","big","2025-01-31",1738367940,1738367941]]')
        self.add('trtrade', 'trtrade/coverage.json', b'{"version":1,"rows":[]}')
        key = 'trtrade/NQ/big/2025-01-31.json'
        self.add('trtrade', key, b'[{"observed":1738367941,"data":[]}]')
        self.add('trtrade', 'bars/NQ/2025-01/1m.rbr', b'wrong feed')
        self.add('sources', 'fxr/orderflow.sqlite3/00000000', b'private')
        ref = 'reference/feed-options/packs/nq-20250131-options-v1.json'
        self.add('sources', ref, b'{"version":1}')
        args = self.root, {'NQ'}, '2025-01', '2025-01'
        link = pull_unified_locked(*args, supplements=True)
        self.assertEqual((link / 'bin/NQ.1m.bin').read_bytes(), self.original)
        self.assertEqual(json.loads((link / 'trtrade/index.json').read_bytes()),
                         [['NQ', 'big', '2025-01-31', 1738367940, 1738367941]])
        self.assertFalse((link / 'fxr').exists())
        self.assertEqual((link / ref).read_bytes(), b'{"version":1}')
        self.assertEqual(reuse_unified_locked(*args, supplements=True), link)
        self.assertIsNone(self.reuse())
        for name in (ref, key, 'trtrade/index.json'):
            target = link / name
            before = target.read_bytes()
            target.write_bytes(b'[]')
            self.assertIsNone(reuse_unified_locked(*args, supplements=True))
            pull_unified_locked(*args, supplements=True)
            self.assertEqual(target.read_bytes(), before)
        previous = link.resolve()
        del self.files['trtrade'][key]
        with self.assertRaisesRegex(ValueError, 'snapshot'):
            pull_unified_locked(*args, supplements=True)
        self.assertEqual(link.resolve(), previous)

    def test_unified_exact_offline_window_and_refresh(self):
        self.assertIsNone(self.reuse())
        link = self.unified(revision='a' * 64)
        self.load.assert_called_once_with('unified', revision='a' * 64)
        before = link.resolve()
        self.assertTrue((link / '.unified').is_file())
        self.assertFalse((link / '.trtrade').exists())
        self.assertFalse((link / 'private').exists())
        self.assertEqual((link / 'bin/NQ.1m.bin').read_bytes(), self.original)
        self.assertTrue((link / 'flow/NQ/2025-01/31.json').is_file())
        roll = link / 'bin/NQ.1m.roll'
        roll.write_bytes(b'RROL\x01\x00' + bytes(80))
        with patch.object(store, 'load', side_effect=AssertionError('unexpected ssh')), \
                patch.object(store, 'transfer', side_effect=AssertionError('unexpected rsync')):
            self.assertIsNone(reuse_unified_locked(self.root, {'NQ'}, '2024-12', '2025-01'))
            self.assertIsNone(reuse_unified_locked(self.root, {'NQ', 'ES'}, '2025-01', '2025-01'))
            self.assertTrue(roll.exists())
            self.assertEqual(self.reuse(), link)
            self.assertFalse(roll.exists())
        self.add('unified', 'bars/ES/2025-01/1m.rbr', b'not selected')
        self.assertEqual(self.unified().resolve(), before)
        for trtrade in (True, False):
            with self.assertRaises(ValueError):
                current(self.root, trtrade)
        with self.assertRaises(ValueError):
            self.fetch()
        self.assertEqual(link.resolve(), before)

    def test_calendar_selects_only_requested_month_without_loading_legacy_twice(self):
        for m in ('2024-12', '2025-01', '2025-02'):
            self.add('unified', f'econ-month/{m}.jsonl', json.dumps({'id': m}).encode())
        link = self.unified()
        self.assertEqual([p.name for p in (link / 'econ').iterdir()], ['2025-01.jsonl'])
        self.assertEqual(json.loads((link / 'econ/2025-01.jsonl').read_bytes()), {'id': '2025-01'})
        self.assertEqual(self.reuse(), link)
        del self.files['unified']['econ-month/2025-01.jsonl']
        self.unified()
        self.assertFalse((link / 'econ').exists())
        self.assertEqual(self.reuse(), link)

    def test_unified_cannot_relabel_legacy_cache(self):
        before = self.fetch().resolve()
        with self.assertRaises(ValueError):
            self.unified()
        self.assertEqual((self.root / 'current').resolve(), before)

    def test_unified_changed_missing_and_corrupt_blocks(self):
        link = self.unified()
        before = link.resolve()
        key = 'flow/NQ/2025-01/31.json'
        original = (link / key).read_bytes()
        updated = b'[[1738367940,[[100,6,3]]]]'
        self.add('unified', key, updated)
        h, size, _ = self.files['unified'][key]
        obj = self.cache.objects / f'{h}.zst'
        good = obj.read_bytes()
        obj.unlink()
        with patch.object(store, 'transfer', side_effect=OSError('offline')), self.assertRaises(OSError):
            self.unified()
        self.assertEqual(link.resolve(), before)
        self.assertEqual((link / key).read_bytes(), original)
        obj.write_bytes(b'X' * size)
        with patch.object(store, 'transfer') as transfer, self.assertRaises(ValueError):
            self.unified()
        self.assertEqual(transfer.call_args.args[1], {h})
        self.assertEqual(link.resolve(), before)
        obj.write_bytes(good)
        self.assertNotEqual(self.unified().resolve(), before)
        self.assertEqual((link / key).read_bytes(), updated)
        self.assertFalse(before.exists())
        obj.write_bytes(b'X' * size)
        self.assertIsNone(self.reuse())
        obj.unlink()
        self.assertIsNone(self.reuse())
        with patch.object(store, 'transfer', side_effect=lambda *a, **kw: obj.write_bytes(good)) as transfer:
            self.unified()
        self.assertEqual(transfer.call_args.args[1], {h})
        self.assertEqual(self.reuse(), link)

    def test_unified_tamper_rebuilds_verified_payloads(self):
        link = self.unified()
        for key in ('bin/NQ.1m.bin', 'bin/NQ.1m.idx', 'meta/symbols.json',
                    'econ/calendar.jsonl', 'flow/NQ/2025-01/31.json', '.market-sync', '.unified'):
            with self.subTest(key=key):
                path = link / key
                good = path.read_bytes()
                path.write_bytes(good[:-1] + bytes([good[-1] ^ 1]))
                self.assertIsNone(self.reuse())
                self.unified()
                self.assertEqual(path.read_bytes(), good)
        (link / 'bin/NQ.1m.idx').unlink()
        self.assertIsNone(self.reuse())
        self.assertTrue((self.unified() / 'bin/NQ.1m.idx').is_file())

    def test_unified_receipt_cannot_widen_selection_by_changing_dates(self):
        link = self.unified()
        marker = link / '.unified'
        marker.write_bytes(marker.read_bytes().replace(b'2025-01', b'2024-12', 1))
        self.assertIsNone(reuse_unified_locked(self.root, {'NQ'}, '2024-12', '2025-01'))

    def test_unified_rejects_linked_compressed_block(self):
        link = self.unified()
        before = link.resolve()
        key = 'flow/NQ/2025-01/31.json'
        digest = self.files['unified'][key][0]
        obj = self.cache.objects / f'{digest}.zst'
        private = self.root / 'private'
        obj.rename(private)
        obj.symlink_to(private)
        self.assertIsNone(self.reuse())
        with self.assertRaisesRegex(ValueError, 'symlink'):
            self.unified()
        self.assertEqual(link.resolve(), before)
        self.assertEqual(store.digest(private.read_bytes()), digest)

    def test_unified_staggered_series_ranges(self):
        self.add('unified', 'bars/NQ/2025-01/5s.rbr', self.original)
        del self.files['unified']['bars/NQ/2025-01/1m.rbr']
        row = (ts('2025-02-01T00:00'), 101, 105, 101, 104, 11)
        self.add('unified', 'bars/NQ/2025-02/1m.rbr', binary([row]))
        args = (self.root, {'NQ'}, '2025-01', '2025-02')
        link = pull_unified_locked(*args)
        self.assertEqual(reuse_unified_locked(*args), link)

    def test_unified_unknown_nested_files_and_symlinks(self):
        link = self.unified()
        previous = link.resolve()
        note = previous / 'flow/NQ/2025-01/private.db'
        note.write_bytes(b'journal')
        roll = previous / 'bin/NQ.1m.roll'
        roll.write_bytes(b'personal file')
        self.assertIsNone(self.reuse())
        self.unified()
        self.assertNotEqual(previous, link.resolve())
        self.assertEqual(note.read_bytes(), b'journal')
        self.assertEqual(roll.read_bytes(), b'personal file')
        (link / 'bin/NQ.1m.roll').symlink_to(note)
        with self.assertRaisesRegex(ValueError, 'symlink'):
            self.unified()
        self.assertEqual(note.read_bytes(), b'journal')

    def test_unified_multimonth_and_missing_symbol(self):
        second = (ts('2025-02-01T00:00'), 101, 105, 101, 104, 11)
        self.add('unified', 'bars/NQ/2025-02/1m.rbr', binary([second]))
        self.add('unified', 'bars/NQ/2025-02/5s.rbr', binary([second]))
        args = (self.root, {'NQ'}, '2025-01', '2025-02')
        link = pull_unified_locked(*args)
        first = (ts('2025-01-31T23:59'), 100, 102, 99, 101, 9)
        self.assertEqual((link / 'bin/NQ.1m.bin').read_bytes(), binary([first, second]))
        self.assertEqual((link / 'bin/NQ.5s.bin').read_bytes(), binary([second]))
        self.assertEqual(reuse_unified_locked(*args), link)
        before = link.resolve()
        with self.assertRaisesRegex(ValueError, 'QQQ'):
            pull_unified_locked(self.root, {'NQ', 'QQQ'}, '2025-01', '2025-02')
        self.assertEqual(link.resolve(), before)

    def test_restore_immutable_source_and_trim(self):
        for i in (1, 0):
            self.add('sources', f'fxr/candles.sqlite3/{i:08d}', str(i).encode())
        def copy(folder, hashes, *, upload):
            self.assertFalse(upload)
            for h in hashes:
                (folder / (h + '.zst')).write_bytes((self.cache.objects / (h + '.zst')).read_bytes())
        dest = self.root / 'source.db'
        with patch.object(store, 'transfer', side_effect=copy):
            restore_source('candles.sqlite3', dest)
            with self.assertRaises(ValueError):
                restore_source('candles.sqlite3', dest)
        self.cache.trim(0)
        self.assertEqual(dest.read_bytes(), b'01')
        self.assertFalse(list(self.cache.objects.iterdir()))
