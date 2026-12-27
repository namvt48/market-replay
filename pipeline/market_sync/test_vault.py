"""Dùng lệnh publish thật trên thư mục riêng; không chạy ssh, rsync hoặc player."""
import fcntl
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing, redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from pipeline.trtrade.store import archive, database, ingest

from . import __main__ as cli, store
from .test_bars import binary, ts


class VaultTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.addCleanup(os.umask, os.umask(0o077))
        self.remote = self.root / 'remote'
        self.source = self.root / 'collector'
        self.cache = self.root / 'cache'
        self.source.mkdir()
        data = self.root / 'metadata'
        (data / 'meta').mkdir(parents=True)
        records = [dict(symbol=s, tickSize=0.25, kind='future', name=s, sessionTz='America/New_York')
                   for s in ('NQ', 'ES')]
        (data / 'meta/symbols.json').write_text(json.dumps(records))
        self.db = self.source / 'market.sqlite3'
        self.downloads = set()
        self.uploads = set()
        for target, key, value in [(store, 'ROOT', str(self.remote)), (store, 'remote', self.shell),
                                   (store, 'transfer', self.transfer), (cli, 'DEFAULT_CACHE', self.root / 'fxr'),
                                   (cli, 'TRTRADE_CACHE', self.root / 'default-trtrade'), (cli, 'DATA', data)]:
            change = patch.object(target, key, value)
            change.start()
            self.addCleanup(change.stop)

    def shell(self, command, payload=b'', timeout=10):
        self.assertIn(str(self.remote), command)
        return subprocess.run(['sh', '-c', 'set -eu; umask 077; ' + command], input=payload, check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout).stdout

    def transfer(self, folder, hashes, *, upload):
        source, dest = folder, self.remote / 'objects'
        if not upload:
            source, dest = dest, source
        (self.uploads if upload else self.downloads).update(hashes)
        for h in hashes:
            shutil.copyfile(source / f'{h}.zst', dest / f'{h}.zst')

    def command(self, *args):
        output = StringIO()
        with patch.object(sys, 'argv', ['market_sync', *map(str, args)]), redirect_stdout(output):
            cli.main()
        return output.getvalue()

    def test_unified_offline_launch_and_explicit_refresh(self):
        stamp = ts('2026-02-02T15:00')
        key = 'bars/NQ/2026-02/1m.rbr'
        meta = ('meta/symbols.json', (cli.DATA / 'meta/symbols.json').read_bytes())
        first = binary([(stamp, 400, 400, 400, 400, 10)])
        second = binary([(stamp, 400, 400, 400, 400, 11)])
        store.push('unified', [meta, (key, first)])
        binary_path = self.root / 'bin/replay-server'
        binary_path.parent.mkdir()
        binary_path.touch()
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        args = ('run', '--unified', '--cache', self.cache, '--symbols', 'NQ', '--from', '2026-02', '--to', '2026-02')
        with patch.object(os, 'execve') as launch, patch.dict(os.environ, HOME=str(self.root), DB_PATH=''):
            self.command(*args)
            env = launch.call_args.args[-1]
            self.assertEqual(env['HTTP_ADDR'], '127.0.0.1:18743')
            self.assertFalse(env.get('DB_PATH'))
            self.assertEqual(env.get('DATA_DIR'), os.environ.get('DATA_DIR'))
            self.assertEqual(Path(env['MARKET_REPLAY_UNIFIED_DIR']), (self.cache / 'current').resolve())
            with patch.dict(os.environ, DB_PATH='local.db', DATA_DIR='quotes', CONFIG_FILE='player.yaml'):
                self.command(*args)
                custom = launch.call_args.args[-1]
                self.assertEqual((custom['DB_PATH'], custom['DATA_DIR'], custom['CONFIG_FILE']),
                                 ('local.db', 'quotes', 'player.yaml'))
            path = self.cache / 'current/bin/NQ.1m.bin'
            self.assertEqual(path.read_bytes(), first)
            store.push('unified', [meta, (key, second)])
            with patch.object(store, 'remote', side_effect=AssertionError('unexpected ssh')):
                self.command(*args)
                self.assertEqual(path.read_bytes(), first)
            self.command(*args, '--refresh')
            self.assertEqual(path.read_bytes(), second)
            path.write_bytes(b'broken')
            self.command(*args)
            self.assertEqual(path.read_bytes(), second)
            with self.assertRaises(ValueError):
                self.command(*args, '--symbols', 'QQQ')
            self.assertEqual(path.read_bytes(), second)

    def test_sparse_pages_preserve_existing_days_and_reject_conflicts(self):
        key = 'flow/NQ/2026-02/02.json'
        other = 'flow/NQ/2026-02/03.json'
        t = ts('2026-02-02T15:00')
        before = [t, [[400, 2, 3]]]
        after = [t + 60, [[401, 4, 1]]]
        old = [(key, json.dumps([after]).encode())]
        new = [(key, json.dumps([before]).encode()), (other, b'next')]
        merged = dict(cli.merge_flow(iter(old), iter(new)))
        self.assertEqual(json.loads(merged[key]), [before, after])
        self.assertEqual(merged[other], b'next')
        with self.assertRaises(ValueError):
            list(cli.merge_flow(iter(old), iter(old)))

    def test_unified_and_delta_refuse_disappearing_parts(self):
        for name in ('unified', 'fxdelta'):
            first = store.push(name, [('meta/first', b'a'), ('meta/last', b'b')])
            with self.assertRaises(ValueError):
                store.push(name, [('meta/first', b'c')])
            self.assertEqual(store.load(name)[0], first)

    def test_legacy_catalog_history_and_immutable_copy(self):
        legacy = b'{"version":1,"files":{}}'
        self.remote.mkdir()
        path = self.remote / 'sources.json'
        path.write_bytes(legacy)
        rev = store.push('sources', [('fxr/candles.sqlite3/00000000', b'abcd')])
        path.write_bytes(legacy)
        self.assertEqual(store.load('sources', revision=store.digest(legacy))[1], {})
        self.assertIn('fxr/candles.sqlite3/00000000', store.load('sources', revision=rev)[1])

    def test_symlink_remote_object_and_source_recovery_target(self):
        key = 'fxr/candles.sqlite3/00000000'
        store.push('sources', [(key, b'abcd')])
        h = store.load('sources')[1][key][0]
        obj = self.remote / 'objects' / f'{h}.zst'
        private = self.root / 'private'
        obj.rename(private)
        obj.symlink_to(private)
        with self.assertRaises(subprocess.CalledProcessError):
            self.command('status', '--kind', 'sources', '--verify')
        obj.unlink()
        private.rename(obj)
        target = self.root / 'target.sqlite3'
        target.with_name('target.sqlite3-wal').symlink_to(obj)
        with self.assertRaises(ValueError):
            self.command('source', 'candles.sqlite3', target)
        self.assertFalse(target.exists())

    def test_timestamp_containment_and_retrievable_revisions(self):
        start = ts('2026-01-02T00:00')
        for kind, key in [('flow', 'flow/NQ/2026-01/02.json'), ('replay', 'bars/NQ/2026-01/1m.rbr')]:
            def payload(minutes):
                stamps = [start + 60 * m for m in minutes]
                if kind == 'flow':
                    return json.dumps([[t, [[100, 1, 2]]] for t in stamps]).encode()
                return binary([(t, 100, 100, 100, 100, 3) for t in stamps])

            first = store.push(kind, [(key, payload([0, 1, 3]))])
            for missing in ([0, 3], [0, 2, 3], [0, 2, 3, 4]):
                with self.assertRaisesRegex(ValueError, 'timestamp'):
                    store.push(kind, [(key, payload(missing))])
                self.assertEqual(store.load(kind)[0], first)
            second = store.push(kind, [(key, payload([0, 1, 2, 3]))])
            self.assertNotEqual(first, second)
            revision, files = store.load(kind, revision=first)
            self.assertEqual(revision, first)
            entry = files[key]
            self.assertEqual(store.decode((self.remote / 'objects' / f'{entry[0]}.zst').read_bytes(), entry),
                             payload([0, 1, 3]))
            self.assertIn(first, self.command('history', '--kind', kind))
            with self.assertRaises(subprocess.CalledProcessError):
                store.publish(kind, first, {})
            self.assertEqual(store.load(kind)[0], second)

    def test_raw_revisions_survive_chunk_count_change_and_tamper_fails(self):
        key = 'fxr/candles.sqlite3/'
        rev = store.push('sources', [(key + '00000000', b'ab'), (key + '00000001', b'cd')])
        store.push('sources', [(key + '00000000', b'x')], replace_prefixes=('fxr/',))
        dest = self.root / 'old.db'
        self.command('source', 'candles.sqlite3', dest, '--revision', rev)
        self.assertEqual(dest.read_bytes(), b'abcd')
        self.command('source', 'candles.sqlite3', self.root / 'new.db')
        self.assertEqual((self.root / 'new.db').read_bytes(), b'x')
        (self.remote / 'history' / 'sources' / f'{rev}.json').write_bytes(b'{"version":1,"files":{}}')
        with self.assertRaises(ValueError):
            store.load('sources', revision=rev)

    def seed(self, stamp, symbol='NQ'):
        with closing(database(self.db)) as db, db:
            ingest(db, symbol, json.dumps(dict(feed=f'cme|{symbol}', tick=0.25,
                   ohlc=[[stamp, 100, 100, 100, 100, 10, 2]], flow=[[stamp, {'100': [4, 6]}]],
                   archives={})), stamp + 90)
            archive(db, symbol, 'big', f'[[{stamp}.1234567,100,2,1,1,0,100,100]]', stamp + 90)

    def push(self):
        return self.command('push', '--kind', 'trtrade', '--trtrade-root', self.source)

    def window(self, action='pull', symbols='NQ', *extra):
        return self.command(action, '--trtrade', '--symbols', symbols, '--from', '2026-02', '--to', '2026-02',
                            '--cache', self.cache, *extra)

    def test_incremental_full_history_utc_vs_ny_and_companion_without_bars(self):
        stamp = ts('2026-02-01T00:01')
        self.seed(stamp)
        self.seed(stamp + 60, 'ES')
        with closing(database(self.db)) as db, db:
            archive(db, 'QQQ', 'smile', '{"ticker":"QQQ","date":"2026-02-02","ts":"10:00","exps":[{}]}',
                    ts('2026-02-02T15:01'))
        original = self.db.read_bytes()
        self.push()
        first, old = store.load('trtrade')
        self.uploads.clear()
        self.assertIn('changed bytes=0', self.push())
        self.assertFalse(self.uploads)
        self.seed(ts('2026-05-01T15:00'))
        self.push()
        self.assertNotIn(old['bars/NQ/2026-02/1m.rbr'][0], self.uploads)
        self.downloads.clear()
        self.window()
        self.assertNotIn(old['bars/ES/2026-02/1m.rbr'][0], self.downloads)
        self.assertFalse(any(e[0] in self.downloads for k, e in old.items() if 'market.sqlite3' in k))
        view = self.cache / 'current'
        self.assertTrue((view / '.trtrade').is_file())
        self.assertEqual((view / 'bin/NQ.1m.bin').read_bytes(), binary([(stamp, 400, 400, 400, 400, 10)]))
        self.assertFalse((view / 'bin/ES.1m.bin').exists())
        self.assertFalse((view / 'bin/QQQ.1m.bin').exists())
        self.assertEqual(json.loads((view / 'flow/NQ/2026-02/01.json').read_bytes()), [[stamp, [[400, 4, 6]]]])
        index = (view / 'trtrade/index.json').read_text()
        self.assertIn(f'{stamp}.1234567', index)
        self.assertEqual([row[:3] for row in json.loads(index)],
                         [['NQ', 'big', '2026-01-31'], ['QQQ', 'smile', '2026-02-02']])
        self.assertTrue((view / 'trtrade/QQQ/smile/2026-02-02.json').is_file())
        coverage = json.loads((view / 'trtrade/coverage.json').read_bytes())
        self.assertTrue(any(r['symbol'] == 'NQ' and r['day'] == '2026-02-01' for r in coverage['rows']))
        self.assertFalse(any(r['symbol'] == 'ES' or r['day'].startswith('2026-05') for r in coverage['rows']))
        self.assertIn('big/NQ', self.command('status', '--kind', 'trtrade', '--verify'))
        self.assertIn('0 downloaded', self.window())
        self.window('pull', 'NQ,QQQ', '--revision', first)
        self.assertEqual((view / 'bin/NQ.1m.bin').read_bytes(), binary([(stamp, 400, 400, 400, 400, 10)]))
        self.command('source', 'market.sqlite3', self.root / 'restored.db', '--revision', first)
        self.assertEqual((self.root / 'restored.db').read_bytes(), original)

    def test_auto_pull_run_sets_real_view_and_isolates_cache(self):
        self.seed(ts('2026-02-02T15:00'))
        self.push()
        binary_path = self.root / 'bin/replay-synced'
        binary_path.parent.mkdir()
        binary_path.touch()
        previous = Path.cwd()
        self.addCleanup(os.chdir, previous)
        os.chdir(self.root)
        with patch.object(os, 'execve') as launch, patch.dict(os.environ, DB_PATH=str(self.root / 'player.db')):
            self.command('run', '--trtrade', '--symbols', 'NQ', '--from', '2026-02', '--to', '2026-02')
        env = launch.call_args.args[-1]
        self.assertTrue((Path(env['DATA_DIR']) / 'trtrade/NQ/big/2026-02-02.json').is_file())
        self.assertEqual(env['DB_PATH'], str(self.root / 'player.db'))
        with patch.object(store, 'remote', side_effect=AssertionError('unexpected ssh')), patch.object(os, 'execve') as play, \
                patch.dict(os.environ, DB_PATH=str(self.root / 'player.db')):
            self.command('run', '--trtrade')
            self.assertEqual(play.call_args.args[-1]['DATA_DIR'], env['DATA_DIR'])
        self.assertFalse(cli.DEFAULT_CACHE.exists())

    def test_multipart_and_boundary_coverage(self):
        stamp = ts('2026-02-01T00:00')
        self.seed(stamp - 60)
        self.seed(stamp)
        with patch('pipeline.trtrade.snapshots.MAX_PART', 105):
            self.push()
        day = '2026-01-31'
        prefix = f'trtrade/NQ/big/{day}'
        self.window()
        view = self.cache / 'current'
        part = json.loads((view / (prefix + '.1.json')).read_bytes())
        self.assertEqual(part[0]['observed'], stamp + 90)
        index, = json.loads((view / 'trtrade/index.json').read_bytes())
        self.assertEqual(index[:3], ['NQ', 'big', day])
        self.assertEqual(index[5], 2)
        coverage = json.loads((view / 'trtrade/coverage.json').read_bytes())['rows']
        row, = (r for r in coverage if r['kind'] == 'footprint')
        self.assertNotEqual(row['status'], 'COMPLETE')
        before = view.resolve()
        head, manifest = store.load('trtrade')
        manifest.pop(prefix + '.1.json')
        store.publish('trtrade', head, manifest)
        with self.assertRaisesRegex(ValueError, 'snapshot'):
            self.window()
        self.assertEqual(view.resolve(), before)

    def test_calendar_files_follow_trtrade_view(self):
        from pipeline.trtrade.news import capture
        stamp = ts('2026-02-02T15:00')
        self.seed(stamp)
        event = json.dumps({'ts': stamp, 'currency': 'USD', 'title': 'PMI'}).encode() + b'\n'
        key = 'econ/forexfactory-20260201-20260207.jsonl'
        (cli.DATA / 'econ').mkdir()
        (cli.DATA / key).write_bytes(event)
        (cli.DATA / 'econ/private.jsonl').write_bytes(b'private')
        payload = [dict(date='2026-02-03T15:00:00Z', country='USD', title='Jobs', impact='High')]
        with closing(database(self.db)) as db:
            capture(db, json.dumps(payload).encode(), stamp)
        self.push()
        self.window()
        self.assertEqual((self.cache / 'current' / key).read_bytes(), event)
        weekly = self.cache / 'current/econ/usd-weekly.jsonl'
        self.assertEqual(json.loads(weekly.read_bytes())['title'], 'Jobs')
        self.assertFalse((self.cache / 'current/econ/private.jsonl').exists())
        self.command('source', 'market.sqlite3', self.root / 'calendar.db')
        self.assertEqual((self.root / 'calendar.db').read_bytes(), self.db.read_bytes())

    def test_stream_lock_and_unknown_sqlite_tables(self):
        self.seed(ts('2026-02-02T15:00'))
        with (self.source / '.stream.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with self.assertRaises(BlockingIOError):
                self.push()
        with closing(database(self.db)) as db:
            db.execute('CREATE TABLE personal(id INTEGER)')
        with self.assertRaisesRegex(ValueError, 'chema'):
            self.push()
        self.assertFalse((self.remote / 'trtrade.json').exists())

    def test_unchanged_head_on_missing_day_and_staging_link(self):
        self.seed(ts('2026-02-02T15:00'))
        self.push()
        head, _ = store.load('trtrade')
        with closing(database(self.db)) as db, db:
            db.execute('UPDATE minutes SET ladder=NULL')
        with self.assertRaisesRegex(ValueError, 'partition'):
            self.push()
        self.assertEqual(store.load('trtrade')[0], head)
        self.cache.mkdir()
        (self.cache / 'current').symlink_to(self.source)
        with self.assertRaises(ValueError):
            self.window()
        self.assertEqual((self.cache / 'current').resolve(), self.source)

    def test_private_sibling_in_trtrade_view_survives_rotation(self):
        self.seed(ts('2026-02-02T15:00'))
        self.push()
        self.window()
        old = (self.cache / 'current').resolve()
        note = old / 'trtrade/NQ/big/private.txt'
        note.write_bytes(b'private')
        self.window()
        self.assertEqual(note.read_bytes(), b'private')
        current = (self.cache / 'current').resolve()
        path = current / 'trtrade/index.json'
        path.unlink()
        path.symlink_to(note)
        with self.assertRaisesRegex(ValueError, 'symlink'):
            self.window()
        self.assertEqual(note.read_bytes(), b'private')

    def test_symlinks_and_active_writer_rejected_without_publication(self):
        self.seed(ts('2026-02-02T15:00'))
        with (self.source / '.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with self.assertRaises(BlockingIOError):
                self.push()
        victim = self.root / 'victim.db'
        self.db.rename(victim)
        self.db.symlink_to(victim)
        with self.assertRaises(ValueError):
            self.push()
        self.assertFalse((self.remote / 'trtrade.json').exists())
        self.db.unlink()
        victim.rename(self.db)
        self.push()
        self.cache.mkdir()
        (self.cache / 'objects').symlink_to(self.source)
        with self.assertRaises(ValueError):
            self.window()
        self.assertFalse(list(self.source.glob('*.zst')))
