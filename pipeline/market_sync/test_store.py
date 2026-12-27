import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import zstandard as zstd

from . import store
from .sources import TABLES, blocks


class StoreTest(unittest.TestCase):
    def test_ssh_host(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict('os.environ', {'HOME': tmp, 'MARKET_REPLAY_SSH_HOST': ''}):
            with self.assertRaises(FileNotFoundError):
                store.ssh_host()
            path = Path(tmp) / '.config/market-replay/ssh-host'
            path.parent.mkdir(parents=True)
            path.write_text('reader@market.example\n')
            self.assertEqual(store.ssh_host(), 'reader@market.example')
            with patch.dict('os.environ', {'MARKET_REPLAY_SSH_HOST': 'data-alias'}):
                self.assertEqual(store.ssh_host(), 'data-alias')
            for bad in ('-oProxyCommand=bad', 'host:path', 'user@-option', 'one\ntwo', 'user@two words'):
                with patch.dict('os.environ', {'MARKET_REPLAY_SSH_HOST': bad}), self.assertRaises(ValueError):
                    store.ssh_host()

    def test_bad_payload_and_paths(self):
        blob = zstd.ZstdCompressor().compress(b'hello')
        entry = [store.digest(blob), len(blob), 5]
        self.assertEqual(store.decode(blob, entry), b'hello')
        with self.assertRaises(ValueError):
            store.decode(blob[:-1] + b'z', entry)
        for key in ('../state', '/state', 'flow/NQ/../state', 'bars/.git/foo', 'bars/a;cat'):
            with self.assertRaises(ValueError):
                store.validate(key, entry)

    def test_failed_validation_keeps_manifest_and_noop_skips_transfer(self):
        with patch.object(store, 'load', return_value=('new', {})) as load, \
             patch.object(store, 'transfer') as transfer, patch.object(store, 'publish') as publish, \
             patch.object(store, 'check_remote', side_effect=ValueError) as check:
            parts = [('meta/symbols.json', b'[]')]
            with self.assertRaises(ValueError):
                store.push('replay', parts)
            publish.assert_not_called()
            check.side_effect = None
            store.push('replay', parts)
            load.return_value = ('a'*64, publish.call_args.args[2])
            transfer.reset_mock()
            store.push('replay', parts)
            self.assertEqual(publish.call_count, 1)
            self.assertFalse(transfer.call_args.args[1])

    def test_sqlite_source_excludes_other_tables_and_live_wal(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'candles.sqlite3'
            with closing(sqlite3.connect(path)) as conn:
                for table in TABLES[path.name]:
                    conn.execute(f'create table {table} (id integer)')
                conn.commit()
                self.assertEqual(b''.join(row[1] for row in blocks(path)), path.read_bytes())
                conn.execute('pragma journal_mode=wal')
                conn.execute('insert into bars values(1)')
                conn.commit()
                with self.assertRaisesRegex(ValueError, 'wal'):
                    list(blocks(path))
                conn.execute('create table personal(id integer)')
            with self.assertRaisesRegex(ValueError, 'schema'):
                list(blocks(path))
