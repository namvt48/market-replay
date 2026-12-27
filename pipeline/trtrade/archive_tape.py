"""Ghép tape theo giây trên đĩa; chỉ so khớp từng nhóm có cùng timestamp chính xác."""
import json
import re
import sqlite3
import tempfile
from collections import Counter
from collections.abc import Iterable, Iterator
from contextlib import closing
from decimal import Decimal
from itertools import chain, groupby
from pathlib import Path

Stamp = int | Decimal
Record = tuple[int, int, bytes]  # observed, count, payload
SPACE = re.compile(r'[ \r\n\t]*')


def _invalid_number(_: str) -> None:
    raise ValueError('Số không hữu hạn')


DECODER = json.JSONDecoder(parse_float=Decimal, parse_constant=_invalid_number)


def event(value: Stamp) -> Stamp:
    if type(value) not in (int, Decimal) or not 0 < value < 2**32:
        raise ValueError('Sai timestamp sự kiện')
    return value


def _rows(text: str, width: int) -> Iterator[tuple[Stamp, int, int]]:
    pos = SPACE.match(text).end()
    if text[pos:pos + 1] != '[':
        raise ValueError('Thiếu mảng tape')
    while True:
        start = SPACE.match(text, pos + 1).end()
        row, end = DECODER.raw_decode(text, start)
        if not isinstance(row, list) or len(row) != width:
            raise ValueError('Sai cấu trúc tape')
        yield event(row[0]), start, end
        pos = SPACE.match(text, end).end()
        if text[pos:pos + 1] != ',':
            break
    if text[pos:pos + 1] != ']' or SPACE.match(text, pos + 1).end() != len(text):
        raise ValueError('Sai kết thúc tape')


def _seconds(text: str, width: int, count: int, cutoff: int):
    # Một lượt qua payload. Lưu nguyên văn mỗi đoạn cùng giây thay vì một bản ghi SQL cho mỗi tick.
    for second, rows in groupby(_rows(text, width), lambda r: int(r[0])):
        first, start, end = next(rows)
        count -= 1
        last = first
        ordered = True
        for ts, _, end in rows:
            count -= 1
            ordered &= ts >= last
            last = ts
        if second >= cutoff:
            yield second, start, str(first) if ordered else None, str(last), text[start:end]
    if count:
        raise ValueError('Lệch số dòng tape')


def _key(row: list) -> tuple:
    # Decimal so sánh theo giá trị (100.0 = 100); heat có hai mảng nhiều mức.
    if len(row) == 3:
        return row[0], tuple(map(tuple, row[1])), tuple(map(tuple, row[2]))
    return tuple(row)


def _merge(previous: list[str], current: list[str]) -> list[str]:
    if previous == current:
        return previous
    # Tôn trọng thứ tự của buffer đầy đủ hơn, giữ số lần khớp lớn nhất của từng print.
    if len(current) > len(previous):
        previous, current = current, previous
    counts = Counter(_key(DECODER.decode(row)) for row in previous)
    for row in current:
        key = _key(DECODER.decode(row))
        if counts[key]:
            counts[key] -= 1
        else:
            previous.append(row)
    return previous


def _groups(segments: Iterable[tuple], width: int) -> Iterator[tuple]:
    merged: dict[Stamp, tuple[int, list[str]]] = {}
    for (_, observed), batch in groupby(segments, lambda r: (r[1], r[2])):
        by_stamp: dict[Stamp, list[str]] = {}
        for _, _, _, _, _, text in batch:
            text = '[' + text + ']'
            for ts, start, end in _rows(text, width):
                by_stamp.setdefault(ts, []).append(text[start:end])
        for ts, rows in by_stamp.items():
            prior = merged.get(ts)
            if prior is None:
                merged[ts] = observed, rows
                continue
            size = len(prior[1])
            result = _merge(prior[1], rows)
            if len(result) > size:
                merged[ts] = observed, result
    for ts in sorted(merged):
        observed, rows = merged[ts]
        yield ts, ts, observed, ','.join(rows).encode()


def _ordered(db: sqlite3.Connection, width: int, limit: int) -> Iterator[tuple]:
    cursor = db.execute('SELECT sec,seq,observed,lo,hi,body FROM batches ORDER BY sec,seq,pos')
    for _, group in groupby(cursor, lambda r: r[0]):
        first = next(group)
        second = next(group, None)
        # Không giải mã lại JSON khi giây này đã sắp thứ tự và không có chồng lấn.
        if second is None and first[3] is not None and len(first[5]) + 64 <= limit:
            yield Decimal(first[3]), Decimal(first[4]), first[2], first[5].encode()
        else:
            seed = (first,) if second is None else (first, second)
            yield from _groups(chain(seed, group), width)


def canonical(folder: Path, records: Iterable[Record], width: int, cutoff: int, limit: int) -> Iterator[tuple]:
    """Sắp xếp cả các snapshot cũ không có biên; không ghi vào DB nguồn (có thể query_only)."""
    with tempfile.TemporaryDirectory(dir=folder) as work, closing(sqlite3.connect(Path(work) / 'events')) as db:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('''CREATE TABLE batches(sec INTEGER,seq INTEGER,observed INTEGER,pos INTEGER,
                      lo TEXT,hi TEXT,body TEXT,PRIMARY KEY(sec,seq,pos)) WITHOUT ROWID''')
        for seq, (observed, count, raw) in enumerate(records):
            chunks = _seconds(raw.decode(), width, count, cutoff)
            db.executemany('INSERT INTO batches VALUES (?,?,?,?,?,?,?)',
                           ((sec, seq, observed, pos, lo, hi, text) for sec, pos, lo, hi, text in chunks))
        yield from _ordered(db, width, limit)
