"""Bảo vệ lịch sử khi thay partition: so từng timestamp, không chỉ đếm hay so hai biên."""
import json
import re
from collections.abc import Iterator
from datetime import UTC, datetime

from . import bars


def _flow_times(key: str, raw: bytes) -> Iterator[int]:
    _, _, month, day = key.split('/')
    first = int(datetime.strptime(month + '-' + day, '%Y-%m-%d.json').replace(tzinfo=UTC).timestamp())
    # Giải mã từng phút để không giữ toàn bộ ladder trong bộ nhớ.
    text = raw.decode().strip()
    if not text.startswith('[') or not text.endswith(']'):
        raise ValueError(f'Sai partition Footprint: {key}')
    decoder = json.JSONDecoder()
    space = re.compile(r'[ \r\n\t]*')
    previous = first - 1
    pos = 0
    while True:
        row, end = decoder.raw_decode(text, space.match(text, pos + 1).end())
        if (not isinstance(row, list) or len(row) != 2 or not isinstance(row[1], list) or not row[1]
                or type(row[0]) is not int or row[0] % 60 or not previous < row[0] < first + 86400):
            raise ValueError(f'Sai timestamp Footprint: {key}')
        previous = row[0]
        yield previous
        pos = space.match(text, end).end()
        if pos == len(text) - 1:
            return
        if text[pos:pos + 1] != ',':
            raise ValueError(f'Sai cấu trúc Footprint: {key}')


def require_containment(key: str, previous: bytes, incoming: bytes) -> None:
    """Cho phép sửa giá và bổ sung khoảng trống, không cho mất phút ở giữa."""
    times = bars._partition_times if key.startswith('bars/') else _flow_times
    old = times(key, previous)
    expected = next(old)
    for stamp in times(key, incoming):
        if expected is not None and stamp > expected:
            break
        if stamp == expected:
            expected = next(old, None)
    if expected is not None:
        raise ValueError(f'{key}: mất timestamp {expected}, không công bố')
