"""Lịch cổ phiếu Mỹ cho các feed ETF, tính theo ngày New York."""
from datetime import date, timedelta
from functools import lru_cache

OPEN = 9 * 60 + 30


def _good_friday(year: int) -> date:
    # Computus Gregorian (Meeus/Jones/Butcher), trừ hai ngày từ lễ Phục sinh.
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l_adj = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l_adj) // 451
    month, offset = divmod(h + l_adj - 7 * m + 114, 31)
    return date(year, month, offset + 1) - timedelta(days=2)


@lru_cache(maxsize=16)
def _holidays(year: int) -> frozenset[date]:
    def observed(month: int, day: int) -> date:
        holiday = date(year, month, day)
        return holiday + timedelta(days={5: -1, 6: 1}.get(holiday.weekday(), 0))

    def monday(month: int, first: int) -> date:
        start = date(year, month, first)
        return start + timedelta(days=-start.weekday() % 7)

    nov = date(year, 11, 22)
    return frozenset((
        observed(1, 1), monday(1, 15), monday(2, 15), _good_friday(year), monday(5, 25),
        observed(6, 19), observed(7, 4), monday(9, 1), nov + timedelta(days=(3 - nov.weekday()) % 7),
        observed(12, 25), date(2025, 1, 9),  # Quốc tang Jimmy Carter.
    ))


def session_close(day: date) -> int | None:
    """Phút đóng cửa RTH NY, không dùng lịch futures cho ETF."""
    if day.weekday() >= 5 or day in _holidays(day.year):
        return None
    after_thanksgiving = day.month == 11 and day.weekday() == 4 and 23 <= day.day <= 29
    if after_thanksgiving or (day.month, day.day) in ((7, 3), (12, 24)):
        return 13 * 60
    return 16 * 60


def clock(minute: int) -> str:
    return f'{minute // 60:02d}:{minute % 60:02d}'
