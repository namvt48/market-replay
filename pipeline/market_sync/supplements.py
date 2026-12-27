"""Feed phụ của VPS. Không thay nến hoặc ladder của Unified bằng dữ liệu trtrade."""
import json
import re
from collections.abc import Iterator

from . import store, trtrade
from .pull import Cache

INDEX = 'trtrade/index.json'
COVERAGE = 'trtrade/coverage.json'
_FLOW = re.compile(r'reference/feed-flow/pack-v1/(?:bars|big|calendar|ethVwap|rthVwap|fp|tape)-[0-9]+\.b64')
_OPTIONS = re.compile(r'reference/feed-options/packs/nq-(\d{4})(\d{2})\d{2}-[a-z0-9]+-v1\.json')


def select(files: store.Catalog, symbols: set[str], start: str, end: str) -> store.Catalog:
    selected = {}
    first, last = trtrade._days(start, end)
    for key, entry in files.items():
        if key in (INDEX, COVERAGE):
            selected[key] = entry
        elif 'NQ' in symbols and _FLOW.fullmatch(key):
            # Một pack phiên có thể phụ thuộc các khối từ tháng trước.
            selected[key] = entry
        elif 'NQ' in symbols and (pack := _OPTIONS.fullmatch(key)):
            if start <= f'{pack[1]}-{pack[2]}' <= end:
                selected[key] = entry
        elif match := re.fullmatch(r'trtrade/(NQ|ES|QQQ)/([a-z]+)/(\d{4}-\d\d-\d\d)(?:\.[1-9]\d*)?\.json', key):
            symbol, kind, day = match.groups()
            if kind in trtrade._KINDS and trtrade._wanted(symbol, kind, symbols) and first <= day <= last:
                selected[key] = entry
    return selected


def fetch_list(symbols: set[str], start: str, end: str) -> store.Catalog:
    _, archive = store.load('trtrade')
    if not {INDEX, COVERAGE} <= archive.keys():
        raise ValueError('Thiếu index hoặc coverage trtrade')
    entries = select(archive, symbols, start, end)
    if 'NQ' in symbols:
        _, sources = store.load('sources')
        entries.update({k: v for k, v in select(sources, symbols, start, end).items() if k.startswith('reference/')})
    return entries


def reports(cache: Cache, entries: store.Catalog, symbols: set[str], start: str, end: str) -> Iterator[tuple[str, bytes]]:
    first, last = trtrade._days(start, end)
    output = []
    for row in trtrade._index(cache.read(entries[INDEX])):
        symbol, kind, day = row[:3]
        if not trtrade._wanted(symbol, kind, symbols) or not first <= day <= last:
            continue
        for key in trtrade._keys(row):
            if key not in entries:
                raise ValueError(f'Thiếu phần snapshot {key}')
        fields = [json.dumps(value) for value in row[:3]] + [str(value) for value in row[3:]]
        output.append('[' + ','.join(fields) + ']')
    yield INDEX, ('[' + ','.join(output) + ']').encode()
    report = json.loads(cache.read(entries[COVERAGE]))
    if not isinstance(report, dict) or report.get('version') != 1 or not isinstance(report.get('rows'), list):
        raise ValueError('Coverage trtrade không hợp lệ')
    rows = [r for r in report['rows'] if r['kind'] == 'premstrike' and first <= r['day'] <= last
            and trtrade._wanted(r['symbol'], 'premium', symbols)]
    yield COVERAGE, json.dumps({'version': 1, 'rows': rows}, separators=(',', ':')).encode()
