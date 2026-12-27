"""Chỉ vật chất hóa cửa sổ Replay đã yêu cầu; không sửa kho gốc."""
import fcntl
import json
import os
import re
import shutil
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TextIO

from . import store
from .sources import TABLES, no_links


class Cache:
    def __init__(self, root: Path):
        self.root = root
        self.objects = no_links(root / 'objects')
        no_links(self.objects / '.partial')
        self.objects.mkdir(mode=0o700, parents=True, exist_ok=True)

    def fetch(self, entries: store.Catalog) -> int:
        missing: set[str] = set()
        for key, entry in entries.items():
            store.validate(key, entry)
            h, size, _ = entry
            obj = self.objects / f'{h}.zst'
            if obj.is_symlink() or (self.objects / '.partial' / obj.name).is_symlink():
                raise ValueError('Không chấp nhận symlink trong cache')
            if not obj.is_file():
                if obj.exists():
                    raise ValueError(f'Không phải tệp cache: {obj}')
                missing.add(h)
            elif obj.stat().st_size != size or store.digest(obj.read_bytes()) != h:
                missing.add(h)
        if missing:
            store.transfer(self.objects, missing, upload=False)
        return len(missing)

    def trim(self, limit: int = 1 << 30, *, keep: set[str] | None = None) -> None:
        """Chỉ loại khối tải tạm có tên SHA-256; không đụng dữ liệu đang chạy."""
        files = []
        for obj in self.objects.glob('*.zst'):
            if store.DIGEST.fullmatch(obj.stem) and not obj.is_symlink() and obj.is_file():
                stat = obj.stat()
                files.append((stat.st_mtime_ns, stat.st_size, obj))
        total = sum(n for _, n, _ in files)
        for _, size, obj in sorted(files):
            if total <= limit:
                break
            if not keep or obj.stem not in keep:
                obj.unlink()
                total -= size

    def read(self, entry: list) -> bytes:
        path = self.objects / f'{entry[0]}.zst'
        if path.is_symlink() or not path.is_file() or path.stat().st_size != entry[1]:
            raise ValueError(f'Khối cache không hợp lệ: {entry[0]}')
        return store.decode(path.read_bytes(), entry)


_BARS = re.compile(r'bars/([a-zA-Z0-9_-]+)/(\d{4}-\d{2})/(5s|1m)\.rbr')
_FLOW = re.compile(r'flow/([a-zA-Z0-9_-]+)/(\d{4}-\d{2})/\d{2}\.json')
_META = 'meta/symbols.json'


def select(files: store.Catalog, symbols: set[str], start: str, end: str, *, flow: bool | None) -> store.Catalog:
    """flow=None chọn cả hai loại partition trong cùng catalog."""
    result = {}
    monthly = flow is None and any(key.startswith('econ-month/') for key in files)
    for key, entry in files.items():
        store.validate(key, entry)
        # Chuẩn hóa ngay tại bước chọn; receipt ngoại tuyến chỉ chứa tệp đã chọn.
        if monthly and key.startswith(('econ/', 'econ-month/')):
            if key.startswith('econ-month/'):
                month = key.removeprefix('econ-month/').removesuffix('.jsonl')
                if not re.fullmatch(r'econ-month/\d{4}-(?:0[1-9]|1[0-2])\.jsonl', key):
                    raise ValueError(f'Sai tên tháng lịch: {key}')
                if start <= month <= end:
                    result[f'econ/{month}.jsonl'] = entry
            continue
        if not flow and (key == _META or re.fullmatch(r'econ/[\w.-]+\.jsonl', key)):
            result[key] = entry
            continue
        is_flow = key.startswith('flow/')
        if flow is not None and flow != is_flow:
            continue
        match = (_FLOW if is_flow else _BARS).fullmatch(key)
        if match and match[1] in symbols and start <= match[2] <= end:
            result[key] = entry
    return result


def materialize(cache: Cache, entries: store.Catalog, stage: Path) -> None:
    from .bars import restore
    with tempfile.TemporaryDirectory(dir=stage) as work:
        parts = {}
        for key, entry in entries.items():
            folder = stage if key.startswith(('flow/', 'econ/', 'trtrade/', 'reference/')) else Path(work)
            dest = folder / key
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(cache.read(entry))
            if key.startswith('bars/'):
                parts[key] = dest
        restore(stage, parts, Path(work) / 'meta/symbols.json')


def current(root: Path, trtrade: bool, *, unified: bool = False) -> Path | None:
    link = root / 'current'
    if not link.is_symlink():
        if link.exists():
            raise ValueError('current phải là liên kết do market-sync quản lý')
        return None
    old = os.readlink(link)
    if not re.fullmatch(r'(?:window|unified)-[a-z0-9_]{8}', old):
        raise ValueError('Cửa sổ nằm ngoài cache')
    window = no_links(root / old)
    marker = no_links(window / '.trtrade')
    unified_marker = no_links(window / '.unified')
    if (not no_links(window / '.market-sync').is_file() or marker.exists() != trtrade
            or (trtrade and not marker.is_file()) or (trtrade and unified)
            or unified_marker.exists() != unified or (unified and not unified_marker.is_file())
            or old.startswith('unified-') != unified):
        raise ValueError('Cache không thuộc nguồn đã chọn; hãy dùng thư mục riêng')
    if trtrade and any(path.is_symlink() for path in window.rglob('*')):
        raise ValueError('Không chấp nhận symlink trong cửa sổ trtrade')
    return window


def activate(cache: Cache, entries: store.Catalog, *, trtrade: bool = False,
             start: str = '', end: str = '', unified: bool = False, all_symbols: bool = False) -> Path:
    root = cache.root
    link = root / 'current'
    previous = current(root, trtrade, unified=unified)
    if unified and previous and _managed_unified(previous) is None:
        previous = None
    if trtrade and previous:
        from pipeline.trtrade.publish import _managed
        if not _managed(previous, (previous / '.trtrade').read_bytes()):
            previous = None  # Thư mục có tệp ngoài danh sách; không dọn tự động.
    with tempfile.TemporaryDirectory(prefix='.prepare-', dir=root) as work:
        stage = Path(work) / 'data'
        stage.mkdir()
        manifest = json.dumps(entries, sort_keys=True, separators=(',', ':')).encode()
        (stage / '.market-sync').write_bytes(manifest)
        if unified:
            (stage / '.unified').write_bytes(_marker(manifest, start, end, all_symbols))
        if trtrade:
            from .trtrade import restore_view
            restore_view(cache, entries, stage, start, end)
        else:
            materialize(cache, entries, stage)
            if unified and 'trtrade/index.json' in entries:
                from .supplements import reports
                symbols = {symbol for symbol, _ in _groups(entries)}
                for key, data in reports(cache, entries, symbols, start, end):
                    (stage / key).write_bytes(data)
        name = ('unified-' if unified else 'window-') + Path(work).name.removeprefix('.prepare-')
        stage.rename(root / name)
        temp_link = Path(work) / 'current'
        temp_link.symlink_to(name)
        temp_link.replace(link)
    allowed = {'bin', 'meta', 'econ', 'flow', '.market-sync'}
    if unified:
        allowed.update({'.unified', 'trtrade', 'reference'})
    if trtrade:
        allowed.update({'trtrade', '.trtrade'})
    # Không xóa DB nếu người dùng từng chạy server trực tiếp trong cửa sổ cũ.
    if previous and all(p.name in allowed and not p.is_symlink() for p in previous.iterdir()):
        shutil.rmtree(previous)
    # Giữ đủ khối để đối chiếu ngoại tuyến, kể cả khi cửa sổ lớn hơn giới hạn.
    cache.trim(keep={entry[0] for entry in entries.values()} if unified else None)
    return link


def _marker(manifest: bytes, start: str, end: str, all_symbols: bool = False) -> bytes:
    selection = [2, start, end, all_symbols]
    checksum = store.digest(json.dumps(selection).encode() + store.digest(manifest).encode())
    return json.dumps([*selection, checksum]).encode()


def _groups(entries: store.Catalog) -> dict[tuple[str, str], list[str]]:
    groups = {}
    for key in sorted(entries):
        match = _BARS.fullmatch(key)
        if match:
            groups.setdefault((match[1], match[3]), []).append(key)
    return groups


def _selection(window: Path, bounds: tuple[str, str] | None) -> store.Catalog | None:
    manifest = window / '.market-sync'
    marker = window / '.unified'
    if manifest.stat().st_size > store.MAX_CATALOG or marker.stat().st_size > 256:
        return None
    raw = manifest.read_bytes()
    try:
        entries = json.loads(raw)
        receipt = marker.read_bytes()
        _, start, end, all_symbols, _ = json.loads(receipt)
        if (not isinstance(entries, dict) or _META not in entries or not isinstance(start, str)
                or not isinstance(end, str) or (bounds and bounds != (start, end))
                or not isinstance(all_symbols, bool) or receipt != _marker(raw, start, end, all_symbols)):
            return None
        symbols = {key.split('/')[1] for key in entries if _BARS.fullmatch(key)}
        selected = select(entries, symbols, start, end, flow=None)
        if 'trtrade/index.json' in entries:
            from . import supplements
            if 'trtrade/coverage.json' not in entries:
                return None
            selected.update(supplements.select(entries, symbols, start, end))
        if not symbols or selected != entries:
            return None
    except (TypeError, ValueError, RecursionError):
        return None
    return entries


def _managed_unified(window: Path, bounds: tuple[str, str] | None = None) -> tuple[store.Catalog, list[Path]] | None:
    """Chỉ nhận đúng cây do materialize tạo; không xóa cả cây nếu lẫn tệp riêng."""
    entries = _selection(window, bounds)
    if entries is None:
        return None
    files = {window / key for key in entries if not key.startswith('bars/')}
    files.update((window / '.market-sync', window / '.unified'))
    sidecars = set()
    for symbol, tf in _groups(entries):
        bar = window / 'bin' / f'{symbol}.{tf}.bin'
        files.update((bar, bar.with_suffix('.idx')))
        if tf == '1m':
            sidecars.add(bar.with_suffix('.roll'))
    folders = {path.parent for path in files}
    for folder in tuple(folders):
        while folder != window:
            folder = folder.parent
            folders.add(folder)
    rolls = []
    pending = [window]
    while pending:
        for path in pending.pop().iterdir():
            if path.is_symlink():
                raise ValueError(f'Không chấp nhận symlink: {path}')
            if path in folders and path.is_dir():
                pending.append(path)
            elif path in files and path.is_file():
                files.remove(path)
            elif path in sidecars and path.is_file():
                with path.open('rb') as src:
                    if src.read(6) != b'RROL\x01\x00':
                        return None
                rolls.append(path)
            else:
                return None
    return None if files else (entries, rolls)


def _matches(path: Path, expected: bytes) -> bool:
    return path.stat().st_size == len(expected) and path.read_bytes() == expected


def _verify_series(cache: Cache, window: Path, entries: store.Catalog, keys: list[str],
                   meta: dict, tf: str) -> dict[str, int]:
    """Đối chiếu trực tiếp các cột mmap với từng khối đã kiểm SHA, không dựng lại bin."""
    from . import bars
    path = window / 'bin' / f"{meta['symbol']}.{tf}.bin"
    with bars._frame(path, meta) as frame:
        offset = 0
        for key in keys:
            raw = cache.read(entries[key])
            count, num, den = bars._header(key, raw)
            stop = offset + count
            if stop > len(frame.times) or (num, den) != frame.tick:
                raise ValueError(f'{key}: sai số nến hoặc tick')
            for i, col in enumerate(frame.cols):
                if not raw.startswith(col[offset:stop], bars._HEADER.size + 4 * i * count):
                    raise ValueError(f'{key}: dữ liệu thay đổi')
            offset = stop
        if offset != len(frame.times):
            raise ValueError(f'{path}: thừa nến')
        calendar = json.dumps(bars._calendar(meta, frame.times), separators=(',', ':')).encode()
        if not _matches(path.with_suffix('.idx'), calendar):
            raise ValueError(f'{path}: lịch phiên thay đổi')
        return {'from': frame.times[0], 'to': frame.times[-1]}


def _verified(cache: Cache, window: Path, entries: store.Catalog, start: str, end: str) -> bool:
    records = json.loads(cache.read(entries[_META]))
    if not isinstance(records, list) or any(not isinstance(r, dict) or not isinstance(r.get('symbol'), str)
                                            for r in records):
        return False
    metadata = {record['symbol']: record for record in records}
    if len(metadata) != len(records):
        return False
    selected = {}
    for (symbol, tf), keys in sorted(_groups(entries).items()):
        if symbol not in metadata:
            return False
        if symbol not in selected:
            selected[symbol] = {**metadata[symbol], 'ranges': {}}
        selected[symbol]['ranges'][tf] = _verify_series(cache, window, entries, keys, metadata[symbol], tf)
    output = json.dumps([selected[s] for s in sorted(selected)], indent=1, allow_nan=False) + '\n'
    if not _matches(window / _META, output.encode()):
        return False
    if 'trtrade/index.json' in entries:
        from .supplements import reports
        if not all(_matches(window / key, body) for key, body in reports(cache, entries, set(selected), start, end)):
            return False
    return all(_matches(window / key, cache.read(entry)) for key, entry in entries.items()
               if key.startswith(('flow/', 'econ/', 'trtrade/', 'reference/'))
               and key not in ('trtrade/index.json', 'trtrade/coverage.json'))


def _reuse(cache: Cache, window: Path, symbols: set[str], start: str, end: str,
           expected: store.Catalog | None = None, *, supplements: bool = False) -> Path | None:
    managed = _managed_unified(window, (start, end))
    if managed is None:
        return None
    entries, rolls = managed
    if expected is not None and entries != expected:
        return None
    all_symbols = symbols == {'@all'}
    if all_symbols != json.loads((window / '.unified').read_bytes())[3]:
        return None
    if supplements != ('trtrade/index.json' in entries):
        return None
    if not all_symbols and symbols != {key.split('/')[1] for key in entries if key.startswith('bars/')}:
        return None
    try:
        if not _verified(cache, window, entries, start, end):
            return None
    except (ValueError, FileNotFoundError):
        return None
    # Go tự tạo chỉ mục này; CRC không chứng minh nội dung xuất phát từ các nến đã kiểm.
    for roll in rolls:
        roll.unlink()
    return cache.root / 'current'


def reuse_unified_locked(root: Path, symbols: set[str], start: str, end: str, *,
                         supplements: bool = False) -> Path | None:
    """Chỉ dùng lại đúng cửa sổ đã kiểm ngoại tuyến khi đang giữ khóa độc quyền."""
    window = current(root, False, unified=True)
    if not window:
        return None
    return _reuse(Cache(root), window, symbols, start, end, supplements=supplements)


def pull_unified_locked(root: Path, symbols: set[str], start: str, end: str,
                        revision: str | None = None, *, supplements: bool = False) -> Path:
    """Tải nến và Footprint từ cùng revision khi đang giữ khóa độc quyền."""
    window = current(root, False, unified=True)
    _, files = store.load('unified', revision=revision)
    all_symbols = symbols == {'@all'}
    wanted = {m[1] for k in files if (m := _BARS.fullmatch(k)) and start <= m[2] <= end} if all_symbols else symbols
    entries = select(files, wanted, start, end, flow=None)
    missing = wanted - {key.split('/')[1] for key in entries if key.startswith('bars/')}
    if missing or not wanted:
        raise ValueError('Không có nến trong phạm vi: ' + ', '.join(sorted(missing)))
    if _META not in entries:
        raise ValueError('Thiếu metadata unified')
    if supplements:
        from .supplements import fetch_list
        entries.update(fetch_list(wanted, start, end))
    cache = Cache(root)
    link = _reuse(cache, window, symbols, start, end, entries, supplements=supplements) if window else None
    count = 0
    if not link:
        count = cache.fetch(entries)
        link = activate(cache, entries, unified=True, start=start, end=end, all_symbols=all_symbols)
    print(f'{len(entries)} partitions, {count} downloaded, DATA_DIR={link.absolute()}')
    return link


@contextmanager
def locked(root: Path, *, exclusive: bool) -> Iterator[TextIO]:
    no_links(root).mkdir(mode=0o700, parents=True, exist_ok=True)
    with no_links(root / '.lock').open('a') as lock:
        try:
            mode = fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH
            fcntl.flock(lock, mode | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise BlockingIOError('Dừng phiên sync-run hoặc chờ lượt pull đang chạy') from exc
        yield lock


def pull(root: Path, symbols: set[str], start: str, end: str, with_flow: bool, *,
         trtrade: bool = False, revision: str | None = None, flow_revision: str | None = None) -> Path:
    with locked(root, exclusive=True):
        return pull_locked(root, symbols, start, end, with_flow, trtrade=trtrade,
                           revision=revision, flow_revision=flow_revision)


def pull_locked(root: Path, symbols: set[str], start: str, end: str, with_flow: bool, *,
                trtrade: bool = False, revision: str | None = None, flow_revision: str | None = None) -> Path:
    current(root, trtrade)
    if trtrade:
        from .trtrade import select_view
        _, files = store.load('trtrade', revision=revision)
        entries = select_view(files, symbols, start, end)
    else:
        _, files = store.load('replay', revision=revision) if revision else store.load('replay')
        entries = select(files, symbols, start, end, flow=False)
        if with_flow:
            _, flow = store.load('flow', revision=flow_revision) if flow_revision else store.load('flow')
            entries.update(select(flow, symbols, start, end, flow=True))
    actual = {key.split('/')[1] for key in entries if key.startswith('bars/')}
    missing = symbols - actual
    if trtrade and 'NQ' in actual and any(k.startswith('trtrade/QQQ/') for k in entries):
        missing.discard('QQQ')
    if not actual or missing:
        raise ValueError('Không có nến trong phạm vi: ' + ', '.join(sorted(missing)))
    cache = Cache(root)
    count = cache.fetch(entries)
    link = activate(cache, entries, trtrade=trtrade, start=start, end=end)
    print(f'{len(entries)} partitions, {count} downloaded, DATA_DIR={link.absolute()}')
    for symbol in sorted(actual):
        days = sum(k.startswith(f'flow/{symbol}/') for k in entries)
        print(f'{symbol}: {days} UTC footprint files')
    return link


def restore_source(name: str, target: Path, *, revision: str | None = None) -> None:
    if (name not in TABLES and name != 'market.sqlite3') or no_links(target).exists():
        raise ValueError('Cần đích mới và tên nguồn hợp lệ')
    for suffix in ('-wal', '-shm', '-journal'):
        if no_links(target.with_name(target.name + suffix)).exists():
            raise ValueError('Đích đã có journal SQLite')
    catalog, prefix = ('trtrade', 'raw') if name == 'market.sqlite3' else ('sources', 'fxr')
    _, files = store.load(catalog, revision=revision) if revision else store.load(catalog)
    keys = sorted(k for k in files if k.startswith(f'{prefix}/{name}/'))
    if not keys or any(key != f'{prefix}/{name}/{i:08d}' for i, key in enumerate(keys)):
        raise ValueError('Thiếu khối SQLite')
    with tempfile.TemporaryDirectory(dir=target.parent) as workspace:
        output = Path(workspace) / name
        with output.open('xb') as f:
            for offset in range(0, len(keys), 16):
                with tempfile.TemporaryDirectory(dir=workspace) as tmp:
                    cache = Cache(Path(tmp))
                    batch = {key: files[key] for key in keys[offset:offset+16]}
                    cache.fetch(batch)
                    for entry in batch.values():
                        f.write(cache.read(entry))
        os.link(output, target)
