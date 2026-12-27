"""Chia cột RBR1 theo tháng UTC và dựng lại lịch phiên của Go trong thư mục mới."""
import hashlib
import json
import mmap
import operator
import re
import sqlite3
import struct
import sys
from array import array
from bisect import bisect_left
from collections.abc import Iterator
from contextlib import ExitStack, closing, contextmanager
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from fractions import Fraction
from itertools import groupby, repeat
from pathlib import Path
from time import time_ns
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

_HEADER = struct.Struct("<4sHHIiiI")
_TYPES = "IiiiiI"
_SYMBOL = r"[A-Za-z0-9][A-Za-z0-9_-]*"
_TF = r"[1-9][0-9]*[smh]"
_MONTH = r"[0-9]{4}-(?:0[1-9]|1[012])"
_KEY = re.compile(rf"bars/({_SYMBOL})/({_MONTH})/({_TF})\.rbr")
_DAY = timedelta(days=1)
_DELTA = {"NQ", "ES"}


def _start(month: str) -> date:
    if not re.fullmatch(_MONTH, month):
        raise ValueError(f"Tháng UTC không hợp lệ: {month}")
    return date.fromisoformat(month + "-01")


def _months(first: str, last: str) -> Iterator[tuple[str, int, int]]:
    start, end = _start(first), _start(last)
    if start > end:
        raise ValueError(f"Khoảng tháng ngược: {first} → {last}")
    # Timestamp RBR1 là uint32. Không duyệt những thế kỷ ngoài miền này.
    epoch = date(1970, 1, 1)
    start = max(start, epoch)
    while start <= end and (start - epoch).days * 86400 < 2**32:
        following = (start + timedelta(days=32)).replace(day=1)
        yield start.strftime("%Y-%m"), (start - epoch).days * 86400, (following - epoch).days * 86400
        start = following


def _metadata(path: Path) -> dict[str, dict]:
    records = json.loads(path.read_bytes())
    if not isinstance(records, list):
        raise ValueError(f"{path}: cần danh sách symbol")
    result = {}
    for record in records:
        symbol = record.get("symbol") if isinstance(record, dict) else None
        if not isinstance(symbol, str) or not re.fullmatch(_SYMBOL, symbol) or symbol in result:
            raise ValueError(f"{path}: symbol không hợp lệ hoặc trùng: {symbol!r}")
        result[symbol] = record
    return result


@dataclass(frozen=True)
class _Frame:
    path: Path
    tick: tuple[int, int]
    cols: tuple[memoryview, ...]

    @property
    def times(self) -> memoryview:
        return self.cols[0]

    def header(self, count: int) -> bytes:
        return _HEADER.pack(b"RBR1", 1, 1, count, *self.tick, 0)


def _header(path: Path | str, data: bytes | mmap.mmap) -> tuple[int, int, int]:
    if len(data) < _HEADER.size:
        raise ValueError(f"{path}: thiếu header RBR1")
    magic, version, flags, count, num, den, reserved = _HEADER.unpack_from(data)
    if ((magic, version, flags, reserved) != (b"RBR1", 1, 1, 0) or min(num, den, count) < 1
            or len(data) != _HEADER.size + 24 * count):
        raise ValueError(f"{path}: header hoặc độ dài RBR1 sai")
    return count, num, den


@contextmanager
def _frame(path: Path, meta: dict) -> Iterator[_Frame]:
    if sys.byteorder != "little":
        raise ValueError("RBR1 yêu cầu máy little-endian")
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"{path}: cần tệp RBR1 thông thường")
    before = path.stat()
    if before.st_size < _HEADER.size:
        raise ValueError(f"{path}: thiếu header RBR1")
    with path.open("rb") as source, mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data, ExitStack() as stack:
        count, num, den = _header(path, data)
        tick = meta.get("tickSize")
        if type(tick) not in (int, float) or Fraction(str(tick)) != Fraction(num, den):
            raise ValueError(f"{path}: tick {num}/{den} khác symbols.json ({tick})")
        body = stack.enter_context(memoryview(data)[_HEADER.size:])
        width = count * 4
        cols = tuple(stack.enter_context(body[i * width:(i + 1) * width].cast(kind))
                     for i, kind in enumerate(_TYPES))
        if cols[0][0] > cols[0][-1]:
            raise ValueError(f"{path}: thứ tự timestamp sai")
        yield _Frame(path, (num, den), cols)
        after = path.stat()
        if (before.st_ino, before.st_mtime_ns, before.st_size) != (after.st_ino, after.st_mtime_ns, after.st_size):
            raise ValueError(f"{path}: nguồn thay đổi trong lúc đọc")


def _validate_times(path: Path | str, t: memoryview, tf: str, lo: int, hi: int) -> None:
    step = int(tf[:-1]) * {"s": 1, "m": 60, "h": 3600}[tf[-1]]
    if (not lo <= t[0] <= t[-1] < hi or not all(map(operator.lt, t, t[1:]))
            or any(map(operator.mod, t, repeat(step)))):
        raise ValueError(f"{path}: timestamp trùng, đảo, lệch lưới {tf} hoặc sai tháng UTC")


def _validate(frame: _Frame, tf: str, left: int, right: int, lo: int, hi: int) -> None:
    # So sánh trực tiếp cột mmap, không tạo tuple Python cho từng nến lịch sử.
    with ExitStack() as stack:
        t, o, h, low, c = (stack.enter_context(col[left:right]) for col in frame.cols[:5])
        _validate_times(frame.path, t, tf, lo, hi)
        if any(not all(map(operator.le, a, b)) for a, b in ((low, o), (low, c), (o, h), (c, h))):
            raise ValueError(f"{frame.path}: OHLC không hợp lệ")


def _partition_times(key: str, raw: bytes) -> Iterator[int]:
    match = _KEY.fullmatch(key)
    if not match or sys.byteorder != 'little':
        raise ValueError(f'Sai partition RBR1: {key}')
    _, month, tf = match.groups()
    bounds = next(_months(month, month), None)
    if not bounds:
        raise ValueError(f'{key}: tháng ngoài miền timestamp RBR1')
    count, _, _ = _header(key, raw)
    times = memoryview(raw)[_HEADER.size:_HEADER.size + count * 4].cast('I')
    _validate_times(key, times, tf, *bounds[1:])
    return iter(times)


def _slice(frame: _Frame, tf: str, lo: int, hi: int, suffix: tuple[array, ...] | None) -> bytes | None:
    t = frame.times
    left = bisect_left(t, lo)
    right = bisect_left(t, hi, left)
    if left < right:
        _validate(frame, tf, left, right, lo, hi)
    n = right - left + (len(suffix[0]) if suffix else 0)
    if not n:
        return None
    if suffix and left < right and t[right - 1] >= suffix[0][0]:
        raise ValueError(f"{frame.path}: delta chồng lên dữ liệu gốc")
    pieces: list[bytes | memoryview | array] = [frame.header(n)]
    for i, col in enumerate(frame.cols):
        pieces.append(col[left:right])
        if suffix:
            pieces.append(suffix[i])
    return b"".join(pieces)


def _minute(rows: list[tuple]) -> tuple:
    first, last = rows[0], rows[-1]
    volume = sum(r[5] for r in rows)
    if volume >= 2**32:
        raise ValueError(f"Volume phút vượt uint32 tại {first[0]}")
    return (first[0] // 60 * 60, first[1], max(r[2] for r in rows), min(r[3] for r in rows), last[4], volume)


def _pin(config: dict, symbol: str, frames: dict[str, _Frame]) -> tuple[str, str, int]:
    provider = f"CME_MINI:{symbol}1"
    pin = [e for e in config["series"] if e["symbol"] == provider or e["bin_file"] == f"{symbol}.5s.bin"]
    if len(pin) != 1 or not {"5s", "1m"} <= frames.keys():
        raise ValueError(f"{symbol}: cần đúng một pin FXReplay và hai tệp 5s, 1m")
    e = pin[0]
    base, minute = frames["5s"], frames["1m"]
    n = len(e.get("tail_ticks") or [])
    if not 1 <= n <= min(len(base.times), 11) or e.get("archive") is not None:
        raise ValueError(f"{symbol}: pin đuôi FXReplay không hợp lệ")
    tail = [[t * 1000, *values] for t, *values in zip(*(col[-n:] for col in base.cols))]
    first, last = base.times[0] * 1000, base.times[-1] * 1000
    fields = ("bin_file", "tf", "count", "first_ms", "last_ms", "tick_numerator", "tick_denominator",
              "volume_scale", "tail_ticks")
    facts = [base.path.name, "5S", len(base.times), first, last, *base.tick, 1, tail]
    if (e["symbol"] != provider or json.dumps([e.get(k) for k in fields]) != json.dumps(facts)
            or e.get("size_bytes", 24 + 24 * len(base.times)) != 24 + 24 * len(base.times)):
        raise ValueError(f"{symbol}: pin FXReplay khác tệp gốc")
    start = bisect_left(base.times, base.times[-1] // 60 * 60)
    _validate(base, "5s", start, len(base.times), 0, 2**32)
    actual = _minute(list(zip(*(col[start:] for col in base.cols))))
    if actual != tuple(col[-1] for col in minute.cols):
        raise ValueError(f"{symbol}: nến 1m cuối không khớp gốc 5s")
    # Giữ đúng thứ tự và dấu cách JSON của fxr-crawl/delta_store.initialize.
    key = [config["bin_root"], *facts, "rbr1-only"]
    return provider, hashlib.sha256(json.dumps(key).encode()).hexdigest(), last


def _closed_gap(start: int, end: int) -> bool:
    """Khoảng [start,end) không có biên nhận chỉ an toàn trong giờ nghỉ CME."""
    zone = ZoneInfo("America/New_York")
    local = datetime.fromtimestamp(start // 1000, zone)
    weekday = local.weekday()
    if (weekday < 4 and local.hour != 17) or (weekday == 4 and local.hour < 17):
        return False
    days = 6 - weekday if weekday >= 4 else 0
    reopen = datetime.combine(local.date() + timedelta(days=days), time(18), zone)
    return end <= int(reopen.timestamp()) * 1000


def _check_gap(db: sqlite3.Connection, symbol: str, start: int, end: int) -> None:
    if start >= end or _closed_gap(start, end):
        return
    query = "SELECT ts FROM bars WHERE symbol=? AND ts>=? AND ts<? ORDER BY ts"
    for (stamp,) in db.execute(query, (symbol, start, end)):
        if stamp > start and not _closed_gap(start, stamp):
            raise ValueError(f"{symbol}: thiếu nến và biên nhận FXReplay tại {start}")
        start = stamp + 5000
    if start < end and not _closed_gap(start, end):
        raise ValueError(f"{symbol}: thiếu nến và biên nhận FXReplay tại {start}")


def _coverage(db: sqlite3.Connection, provider: str, identity: str, last: int) -> None:
    info = db.execute("SELECT identity,api_ok FROM streams WHERE symbol=?", (provider,)).fetchall()
    if info != [(identity, 1)]:
        raise ValueError(f"{provider}: nguồn delta sai hoặc chưa được xác minh tại mốc nối")
    first, newest = db.execute("SELECT min(ts),max(ts) FROM bars WHERE symbol=?", (provider,)).fetchone()
    if (type(first) is not int or type(newest) is not int or first <= last or first % 5000 or newest % 5000
            or first // 60000 == last // 60000 or newest + 5000 > time_ns() // 1_000_000):
        raise ValueError(f"{provider}: delta rỗng, chưa đóng, lệch lưới hoặc chồng phút gốc")
    cursor = last + 5000
    scans = db.execute("SELECT lo,hi FROM scanned WHERE symbol=? ORDER BY lo,hi", (provider,))
    for lo, hi in scans:
        if (type(lo) is not int or type(hi) is not int or lo % 5000 or hi % 5000
                or not last < lo <= hi <= newest):
            raise ValueError(f"{provider}: biên nhận FXReplay không hợp lệ")
        _check_gap(db, provider, cursor, lo)
        cursor = max(cursor, hi + 5000)
    _check_gap(db, provider, cursor, newest + 5000)


def _rows(db: sqlite3.Connection, provider: str, lo: int, hi: int) -> Iterator[tuple]:
    query = "SELECT ts,o,h,l,c,v FROM bars WHERE symbol=? AND ts>=? AND ts<? ORDER BY ts"
    previous = lo * 1000 - 1
    for row in db.execute(query, (provider, lo * 1000, hi * 1000)):
        stamp, o, h, low, c, v = row
        if (not all(type(x) is int for x in row) or stamp % 5000 or stamp <= previous or stamp // 1000 >= 2**32
                or not -(2**31) <= low <= o <= h < 2**31 or not low <= c <= h or not 0 <= v < 2**32):
            raise ValueError(f"{provider}: nến FXReplay sai tại {stamp}")
        previous = stamp
        yield stamp // 1000, o, h, low, c, v


def _suffix(db: sqlite3.Connection, provider: str, lo: int, hi: int) -> dict[str, tuple[array, ...]]:
    cols = {tf: tuple(array(k) for k in _TYPES) for tf in ("5s", "1m")}
    for _, group in groupby(_rows(db, provider, lo, hi), key=lambda row: row[0] // 60):
        rows = list(group)
        for row in rows:
            for col, value in zip(cols["5s"], row):
                col.append(value)
        for col, value in zip(cols["1m"], _minute(rows)):
            col.append(value)
    return cols if cols["5s"][0] else {}


@contextmanager
def _snapshot(folder: Path, inventory: Path) -> Iterator[tuple[dict, sqlite3.Connection]]:
    config = json.loads(inventory.read_bytes())
    if (not isinstance(config, dict) or config.get("version") != 1 or config.get("archive_root", False) is not None
            or config.get("bin_root") != str(folder.resolve()) or not isinstance(config.get("output_root"), str)
            or not Path(config["output_root"]).is_absolute() or not isinstance(config.get("series"), list)
            or not all(isinstance(e, dict) and {"symbol", "bin_file"} <= e.keys() for e in config["series"])):
        raise ValueError(f"{inventory}: cần inventory RBR1-only trỏ đến đúng thư mục bin")
    from .sources import sqlite_path
    path = sqlite_path(Path(config["output_root"]) / "candles.sqlite3")
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            db.execute("PRAGMA query_only=ON")
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("BEGIN")
            yield config, db
    except sqlite3.Error as exc:
        raise ValueError(f"Không đọc được delta {path}: {exc}") from exc


def partitions(data: Path, symbols: set[str], from_month: str, to_month: str,
               inventory: Path | None) -> Iterator[tuple[str, bytes]]:
    """Chỉ nối delta nếu chỉ định inventory, và chỉ nối cho NQ/ES đã chọn."""
    meta = _metadata(data / "meta/symbols.json")
    if not symbols or not symbols <= meta.keys():
        raise ValueError(f"Danh sách symbol trống hoặc không xác định: {symbols - meta.keys()}")
    folder = data / "bin"
    selected = symbols & _DELTA if inventory else set()
    if inventory and selected:
        with _snapshot(folder, inventory) as snapshot:
            for symbol in sorted(selected):
                yield from _export(folder, meta[symbol], from_month, to_month, snapshot)
    for symbol in sorted(symbols - selected):
        yield from _export(folder, meta[symbol], from_month, to_month, None)


def _export(folder: Path, meta: dict, first: str, end: str,
            snapshot: tuple[dict, sqlite3.Connection] | None) -> Iterator[tuple[str, bytes]]:
    symbol = meta["symbol"]
    with ExitStack() as files:
        frames = {}
        for path in sorted(folder.glob(f"{symbol}.*.bin")):
            tf = path.name[len(symbol) + 1:-4]
            if not re.fullmatch(_TF, tf):
                raise ValueError(f"Khung thời gian không hợp lệ: {path}")
            frames[tf] = files.enter_context(_frame(path, meta))
        if not frames:
            raise ValueError(f"{symbol}: không tìm thấy RBR1")
        if snapshot:
            config, db = snapshot
            provider, identity, last = _pin(config, symbol, frames)
            _coverage(db, provider, identity, last)
        for month, lo, hi in _months(first, end):
            extra = _suffix(db, provider, lo, hi) if snapshot and hi * 1000 > last else {}
            for tf, frame in frames.items():
                block = _slice(frame, tf, lo, hi, extra.get(tf))
                if block:
                    yield f"bars/{symbol}/{month}/{tf}.rbr", block


def _calendar(meta: dict, stamps: memoryview) -> dict[str, dict[str, int]]:
    try:
        zone = ZoneInfo(meta.get("sessionTz") or "UTC")
    except (TypeError, ZoneInfoNotFoundError) as exc:
        raise ValueError(f"{meta['symbol']}: sessionTz không hợp lệ") from exc
    future = meta.get("kind") == "future"
    index = {}
    offset = 0
    while offset < len(stamps):
        local = datetime.fromtimestamp(stamps[offset], zone)
        session = local.date() + _DAY if future and local.hour >= 18 else local.date()
        # Tính lại giờ địa phương cho từng phiên thay vì cộng 86400 qua ngày DST.
        boundary = datetime.combine(session, time(18), zone) if future else datetime.combine(session + _DAY, time(), zone)
        stop = bisect_left(stamps, int(boundary.timestamp()), offset + 1)
        index[session.isoformat()] = {"offset": offset, "count": stop - offset}
        offset = stop
    return index


def _assemble(path: Path, tf: str, chunks: list[tuple[str, Path]], meta: dict) -> dict[str, int]:
    total = sum((part.stat().st_size - _HEADER.size) // 24 for _, part in chunks)
    if not 0 < total < 2**32:
        raise ValueError(f"{path}: tổng số nến không hợp lệ")
    offset = 0
    previous = -1
    with path.open("xb") as output:
        for month, part in sorted(chunks):
            bounds = next(_months(month, month), None)
            if bounds is None:
                raise ValueError(f"{part}: tháng ngoài miền timestamp RBR1")
            with _frame(part, meta) as frame:
                _validate(frame, tf, 0, len(frame.times), *bounds[1:])
                if not offset:
                    output.write(frame.header(total))
                    tick = frame.tick
                elif frame.tick != tick or frame.times[0] <= previous:
                    raise ValueError(f"{part}: tick khác nhau hoặc trùng timestamp giữa các tháng")
                for i, col in enumerate(frame.cols):
                    output.seek(_HEADER.size + 4 * (i * total + offset))
                    output.write(col)
                offset += len(frame.times)
                previous = frame.times[-1]
        if offset != total:
            raise ValueError(f"{path}: số nến thay đổi khi ghép")
    with _frame(path, meta) as result:
        index = _calendar(meta, result.times)
        with path.with_suffix(".idx").open("x") as f:
            json.dump(index, f, separators=(",", ":"))
        return {"from": result.times[0], "to": result.times[-1]}


def restore(target: Path, parts: dict[str, Path], metadata: Path) -> None:
    """Dựng lại đúng tập cột đã chọn, không sao chép khoảng thời gian của nguồn."""
    meta = _metadata(metadata)
    groups: dict[str, dict[str, list[tuple[str, Path]]]] = {}
    for key, path in parts.items():
        match = _KEY.fullmatch(key)
        if not match or match[1] not in meta:
            raise ValueError(f"Khóa bars không hợp lệ hoặc thiếu metadata: {key}")
        symbol, month, tf = match.groups()
        groups.setdefault(symbol, {}).setdefault(tf, []).append((month, path))
    if not groups:
        raise ValueError("Không có partition bars để khôi phục")
    folder = target / "bin"
    folder.mkdir(parents=True)
    (target / "meta").mkdir()
    selected = []
    for symbol in sorted(groups):
        ranges = {tf: _assemble(folder / f"{symbol}.{tf}.bin", tf, chunks, meta[symbol])
                  for tf, chunks in sorted(groups[symbol].items())}
        selected.append({**meta[symbol], "ranges": ranges})
    with (target / "meta/symbols.json").open("x") as f:
        json.dump(selected, f, indent=1, allow_nan=False)
        f.write("\n")
