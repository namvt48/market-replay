"""Install a separate NQTV/1m RBR1 reference instrument, never overwrite NQ.

python3 pipeline/truevision_reference.py --data data --archive /path/to/extracted/archive \
    --replay /path/to/truevision-replay.json
"""
import argparse
import gzip
import hashlib
import json
import os
import struct
import tempfile
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

NY = ZoneInfo('America/New_York')
SYMBOL = 'NQTV'


def read_rows(path: Path, key: str) -> list:
    opener = gzip.open if path.suffix == '.gz' else open
    with opener(path, 'rb') as src:
        payload = src.read(32 * 1024 * 1024 + 1)
    if len(payload) > 32 * 1024 * 1024:
        raise ValueError('Reference capture exceeds 32 MiB')
    record = json.loads(payload, parse_float=Decimal)
    if record.get('feed') != 'cme|NQ' or record.get('tick', Decimal('.25')) != Decimal('.25'):
        raise ValueError(f'{path}: expected cme|NQ tick 0.25')
    rows = record[key]
    if not rows or len(rows) > 200000:
        raise ValueError(f'{path}: invalid capture length')
    return rows


def compile_rows(chunks: list[list]) -> tuple[bytes, dict, list[int]]:
    by_time = {}
    for chunk in chunks:
        last = 0
        for t, o, h, low, c, volume, *_ in chunk:
            if type(t) is not int or t <= last or t % 60 or type(volume) is not int or volume < 0:
                raise ValueError(f'Invalid minute or volume at {t}')
            ticks = tuple(Decimal(p) * 4 for p in (o, h, low, c))
            if not all(p.is_finite() and p == int(p) for p in ticks) or not (0 < low <= min(o,c) <= max(o,c) <= h):
                raise ValueError(f'Invalid NQ OHLC at {t}')
            row = (t, *map(int, ticks), volume)
            if by_time.setdefault(t, row) != row:
                raise ValueError(f'Conflicting TrueVision OHLCV at {t}')
            last = t
    times = sorted(by_time)
    rows = [by_time[t] for t in times]
    hdr = struct.pack('<4sHHIiiI', b'RBR1', 1, 1, len(rows), 1, 4, 0)
    data = hdr + b''.join(struct.pack(f'<{len(rows)}i', *col) for col in zip(*rows, strict=True))
    index = {}
    for i, t in enumerate(times):
        local = datetime.fromtimestamp(t, NY)
        trading_day = local.date() + timedelta(days=int(local.hour >= 18))
        index.setdefault(trading_day.isoformat(), {'offset': i, 'count': 0})['count'] += 1
    return data, index, times


def publish(path: Path, content: bytes) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
            os.chmod(tmp, 0o644)
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def install(root: Path, data: bytes, index: dict, times: list[int]) -> None:
    meta = root / 'meta/symbols.json'
    original = meta.read_bytes()
    symbols = json.loads(original)
    nq = next(s for s in symbols if s['symbol'] == 'NQ' and s['tickSize'] == .25)
    entry = {**nq, 'symbol': SYMBOL, 'name': 'NQ · TrueVision replay (captured minutes)',
             'ranges': {'1m': {'from': times[0], 'to': times[-1]}}}
    existing = [s for s in symbols if s['symbol'] == SYMBOL]
    if existing and existing != [entry]:
        raise ValueError('NQTV already registered with different metadata; not overwriting')
    files = {root / 'bin/NQTV.1m.bin': data,
             root / 'bin/NQTV.1m.idx': json.dumps(index, separators=(',', ':')).encode()}
    for path, blob in files.items():
        if path.exists() and path.read_bytes() != blob:
            raise ValueError(f'{path}: conflicting reference dataset; not overwriting')
    for path, blob in files.items():
        if not path.exists():
            publish(path, blob)
    if not existing:
        if meta.read_bytes() != original:
            raise ValueError('Symbol inventory changed concurrently; retry')
        publish(meta, (json.dumps([*symbols, entry], ensure_ascii=False, indent=1) + '\n').encode())


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--archive', type=Path, required=True)
    p.add_argument('--replay', type=Path, required=True)
    p.add_argument('--data', type=Path, required=True)
    args = p.parse_args()
    custom = args.archive / 'verification/custom-input.json.gz'
    data, index, times = compile_rows([read_rows(args.replay, 'bars'), read_rows(custom, 'rows')])
    install(args.data, data, index, times)
    print(json.dumps({'symbol': SYMBOL, 'tf':'1m', 'rows':len(times), 'sessions':len(index),
                      'from':times[0], 'to':times[-1], 'rbr1Sha256':hashlib.sha256(data).hexdigest(),
                      'gaps':[[a,b] for a,b in zip(times,times[1:]) if b-a>60]}))


if __name__ == '__main__':
    main()
