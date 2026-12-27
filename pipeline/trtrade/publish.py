"""Xuất cửa sổ đọc riêng cho Market Replay; không ghi vào data/ hoặc cache VPS."""
import fcntl
import json
import os
import re
import shutil
import sqlite3
import struct
import tempfile
from datetime import UTC, datetime
from itertools import groupby
from pathlib import Path

from pipeline.market_sync.bars import restore
from .snapshots import MAX_DAY, decompress, write_snapshots
from .store import FEEDS, SCALE
from .quality import write_coverage
from .news import export_news


def block(rows: list, scale: int) -> bytes:
    header = struct.pack('<4sHHIiiI', b'RBR1', 1, 1, len(rows), 1, scale, 0)
    return header + b''.join(struct.pack(f'<{len(rows)}{kind}', *column)
                             for kind, column in zip('IiiiiI', zip(*rows, strict=True), strict=True))


def write_flow(db: sqlite3.Connection, stage: Path, symbol: str, start: int) -> None:
    cursor = db.execute('SELECT t, ladder FROM minutes WHERE symbol=? AND t>=? '
                        'AND ladder IS NOT NULL ORDER BY t', (symbol, start))
    for day, group in groupby(cursor, lambda row: row[0] // 86400):
        key = datetime.fromtimestamp(day * 86400, UTC).strftime('%Y-%m/%d.json')
        path = stage / 'flow' / symbol / key
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('xb') as output:
            sep = b'['
            for ts, data in group:
                cells = decompress(data, MAX_DAY - output.tell())
                output.write(sep + b'[' + str(ts).encode() + b',' + cells + b']')
                sep = b','
            output.write(b']')
        if path.stat().st_size > MAX_DAY:
            raise ValueError('Quá giới hạn file Footprint của Replay')


def export(db: sqlite3.Connection, stage: Path, work: Path, meta: Path, *, full: bool = False) -> None:
    records = {r['symbol']: r for r in json.loads(meta.read_bytes())}
    selected = []
    parts = {}
    tails = {}
    for symbol in FEEDS:
        end, = db.execute('SELECT max(t) FROM minutes WHERE symbol=?', (symbol,)).fetchone()
        if end is None:
            continue
        # Kho SQLite giữ toàn bộ lịch sử. Chỉ dựng 45 ngày mới nhất của từng market.
        start = 0 if full else end - 45 * 86400
        tails[symbol] = end
        cursor = db.execute('SELECT t,o,h,l,c,v FROM minutes WHERE symbol=? AND t>=? ORDER BY t',
                            (symbol, start))
        for month, group in groupby(cursor, lambda row: datetime.fromtimestamp(row[0], UTC).strftime('%Y-%m')):
            key = f'bars/{symbol}/{month}/1m.rbr'
            parts[key] = work / key
            parts[key].parent.mkdir(parents=True)
            parts[key].write_bytes(block(list(group), SCALE[symbol]))
        write_flow(db, stage, symbol, start)
        record = records[symbol]
        note = ' · quotes' if symbol == 'QQQ' else ''
        selected.append({**record, 'marketSource': 'trtrade', 'name': record['name'] + ' · trtrade' + note})
    source = work / 'metadata.json'
    source.write_text(json.dumps(selected))
    restore(stage, parts, source)
    write_snapshots(db, stage / 'trtrade', tails, full=full)
    write_coverage(db, stage / 'trtrade', tails, full=full)
    if meta.parent.name == 'meta':
        export_news(db, meta.parent.parent / 'econ', stage)
    (stage / '.trtrade').write_text(json.dumps(_contents(stage)))


def _contents(view: Path) -> list[str]:
    marker = view / '.trtrade'
    return sorted(str(path.relative_to(view)) for path in view.rglob('*')
                  if path != marker and not _rollup(view, path))


def _rollup(view: Path, path: Path) -> bool:
    # Go tạo sidecar sau khi publish. Không bỏ qua tệp lạ chỉ vì có đuôi .roll.
    if path.suffix != '.roll' or path.parent != view / 'bin' or path.name not in {
            'NQ.1m.roll', 'ES.1m.roll', 'QQQ.1m.roll'}:
        return False
    if path.is_symlink() or not path.is_file() or not path.with_suffix('.bin').is_file():
        return False
    with path.open('rb') as source:
        return source.read(6) == b'RROL\x01\x00'


def _managed(view: Path, manifest: bytes) -> bool:
    if manifest:
        return manifest == json.dumps(_contents(view)).encode()
    # Bản cũ có marker rỗng và không sở hữu thư mục trtrade.
    legacy = re.compile(r'bin(?:/(?:NQ|ES|QQQ)\.1m\.(?:bin|idx))?|meta(?:/symbols\.json)?|'
                        r'flow(?:/(?:NQ|ES|QQQ)(?:/[0-9]{4}-[0-9]{2}(?:/[0-9]{2}\.json)?)?)?')
    return all(legacy.fullmatch(name) for name in _contents(view))


def publish(db: sqlite3.Connection, root: Path, meta: Path) -> None:
    current = root / 'current'
    previous = os.readlink(current) if current.is_symlink() else ''
    if (current.exists() and not previous) or (previous and not re.fullmatch(r'view-[a-z0-9_]{8}', previous)):
        raise ValueError('Không thay thế thư mục không thuộc trtrade')
    with tempfile.TemporaryDirectory(dir=root, prefix='.stage-') as tmp:
        work = Path(tmp)
        stage = work / 'view'
        stage.mkdir()
        export(db, stage, work, meta)
        name = 'view-' + work.name.removeprefix('.stage-')
        stage.rename(root / name)
        link = work / 'current'
        link.symlink_to(name)
        link.replace(current)
    for old in root.glob('view-????????'):
        if old.name == name or old.is_symlink() or not re.fullmatch(r'view-[a-z0-9_]{8}', old.name):
            continue
        lock = old / '.trtrade'
        if lock.is_symlink() or not lock.is_file():
            continue
        with lock.open('rb') as marker:
            try:
                fcntl.flock(marker, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                continue  # Binary đang dùng cửa sổ này.
            if _managed(old, marker.read(1 << 20)):
                shutil.rmtree(old)
