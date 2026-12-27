"""Chỉ nhận các kho FXReplay đã biết, không đồng bộ cả thư mục người dùng."""
import json
import sqlite3
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path

from .store import push

CHUNK = 16 << 20
TABLES = {
    'candles.sqlite3': {'streams', 'bars', 'scanned', 'imports'},
    'orderflow.sqlite3': {'pages', 'responses', 'footprint_cells', 'cvd_bars', 'cvd_resets', 'skipped_ranges'},
}


def paths(inventory: Path) -> tuple[Path, Path]:
    out = no_links(Path(json.loads(no_links(inventory).read_bytes())['output_root']))
    return out / 'candles.sqlite3', out.parent / 'order-flow' / 'orderflow.sqlite3'


def no_links(path: Path) -> Path:
    if path.is_symlink() or any(parent.is_symlink() for parent in path.absolute().parents):
        raise ValueError(f'Không chấp nhận symlink: {path}')
    return path


def sqlite_path(path: Path, *, inactive: bool = False) -> Path:
    if no_links(path).exists() and not path.is_file():
        raise ValueError(f'{path}: cần tệp SQLite thông thường')
    for suffix in ('-wal', '-journal', '-shm'):
        side = path.with_name(path.name + suffix)
        if side.is_symlink():
            raise ValueError(f'{side}: symlink')
        if inactive and suffix != '-shm' and side.exists() and side.stat().st_size:
            raise ValueError(f'{path.name}: còn {suffix}, đóng crawler trước khi sync nguồn')
    return path


def stamp(path: Path) -> tuple[int, int, int, int]:
    stat = sqlite_path(path, inactive=True).stat()
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns


def blocks(path: Path) -> Iterator[tuple[str, bytes]]:
    if path.name not in TABLES or path.is_symlink():
        raise ValueError('Sai nguồn FXReplay')
    before = stamp(path)
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        version = db.execute('PRAGMA data_version').fetchone()
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if tables != TABLES[path.name]:
            raise ValueError(f'{path.name}: schema không đúng, không xuất')
        yield from chunks(path, 'fxr', before)
        if version != db.execute('PRAGMA data_version').fetchone() or before != stamp(path):
            raise ValueError('SQLite đã thay đổi trong khi đồng bộ')


def chunks(path: Path, prefix: str, before: tuple[int, int, int, int]) -> Iterator[tuple[str, bytes]]:
    with path.open('rb') as source:
        for index, data in enumerate(iter(lambda: source.read(CHUNK), b'')):
            if stamp(path) != before:
                raise ValueError('SQLite đang thay đổi, dừng đồng bộ')
            yield f'{prefix}/{path.name}/{index:08d}', data
    if stamp(path) != before:
        raise ValueError(f'{path}: SQLite đã thay đổi trong khi đồng bộ')


def references() -> Iterator[tuple[str, bytes]]:
    folder = Path('web/src/replay/truevision')
    for pattern in ('feed-flow/pack-v1/*.b64', 'feed-flow/manifest.json', 'feed-flow/delta-path.json',
                    'feed-options/packs/*.json', 'reference/*.json', 'feed-local/installed/*/pack.json',
                    'feed-local/installed/*/meta.json'):
        for path in sorted(folder.glob(pattern)):
            yield 'reference/' + path.relative_to(folder).as_posix(), no_links(path).read_bytes()


def sync_sources(inventory: Path) -> str:
    candles, flow = paths(inventory)

    def stream() -> Iterator[tuple[str, bytes]]:
        yield from references()
        yield from blocks(candles)
        yield from blocks(flow)

    return push('sources', stream(), replace_prefixes=('fxr/',))
