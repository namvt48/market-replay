#!/usr/bin/env python3
"""Normalize and ingest VIX spot 5-minute data into market-replay (RBR1).

market-replay routes every non-seconds display timeframe (5m, 15m, 1h, 1d, ...)
and TrueVision's TV_ER study through the symbol's `1m` base dataset
(`data/bin/<SYMBOL>.1m.bin` + `.idx` + `ranges["1m"]` in `symbols.json`).
RBR1 only requires strictly monotonic Unix-second timestamps, so storing
native 5-minute bars (300s spacing, no synthetic 1m interpolation) in
`VIX.1m.bin` lets 5m/15m/1h/4h/1d/1w/1M charts and TV_ER work natively.

Sources merged (in precedence order):
  1. TradingKB_VIX_index_5m_source.csv       (2020-01-02 -> 2025-10-16)
  2. VIX_spot_5m_NY_regular.csv (verified v3)(2025-01-02 -> 2026-12-09)

Normalization rules:
  - Timestamps converted to America/New_York and UTC epoch seconds (uint32).
  - Session clipped uniformly to NYSE cash hours [09:30, 16:00) ET, and
    early-close sessions (where last observed bar <= 13:15 ET) clipped to
    [09:30, 13:00) ET so pre-2025 TradingKB matches 2025+ verified sessions.
  - Deduplicated on UTC timestamp (v3 takes precedence on overlap), sorted
    strictly ascending.
  - OHLC validated: finite, > 0, high >= max(open, close), low <= min(open, close),
    quantized to exact 0.01 ticks (tickNum=1, tickDen=100).
  - Cross-checked against official Cboe daily VIX_History.csv when provided.
"""

from __future__ import annotations

import argparse
import csv
import datetime
import json
import math
import os
import struct
import sys
from collections import defaultdict
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

NY_TZ = ZoneInfo("America/New_York")

RBR1_MAGIC = b"RBR1"
RBR1_VERSION = 1
RBR1_FLAG_PRICE_AS_TICKS = 1 << 0
RBR1_HEADER_SIZE = 24

TICK_NUM = 1
TICK_DEN = 100
TICK_SIZE = 0.01


def _parse_ny_ts(raw: str) -> tuple[int, datetime.datetime]:
    dt = datetime.datetime.fromisoformat(raw.strip())
    if dt.tzinfo is None:
        raise ValueError(f"Timestamp missing timezone offset: {raw!r}")
    dt_ny = dt.astimezone(NY_TZ)
    return int(dt_ny.timestamp()), dt_ny


def _to_ticks(val: float, field: str, ts_str: str) -> int:
    if not math.isfinite(val) or val <= 0:
        raise ValueError(f"Invalid {field}={val} at {ts_str}")
    scaled = val * TICK_DEN
    ticks = int(round(scaled))
    if abs(ticks - scaled) > 1e-4:
        raise ValueError(f"Price {field}={val} at {ts_str} not aligned to {TICK_SIZE}")
    return ticks


def _load_source_csv(
    path: Path,
    ts_col: str,
    o_col: str,
    h_col: str,
    l_col: str,
    c_col: str,
    default_source: str,
) -> dict[int, tuple[int, int, int, int, datetime.datetime, str]]:
    out: dict[int, tuple[int, int, int, int, datetime.datetime, str]] = {}
    with path.open(newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            ts_str = row[ts_col]
            ts, dt_ny = _parse_ny_ts(ts_str)
            if ts % 300 != 0:
                raise ValueError(f"Timestamp not on 5m boundary: {ts_str} ({ts})")
            o = _to_ticks(float(row[o_col]), "open", ts_str)
            h = _to_ticks(float(row[h_col]), "high", ts_str)
            l = _to_ticks(float(row[l_col]), "low", ts_str)
            c = _to_ticks(float(row[c_col]), "close", ts_str)
            if h < max(o, c) or l > min(o, c):
                raise ValueError(
                    f"OHLC invariant violated at {ts_str}: O={o} H={h} L={l} C={c}"
                )
            src = row.get("source") or default_source
            out[ts] = (o, h, l, c, dt_ny, src)
    return out


def _clip_to_nyse_cash_hours(
    rows: dict[int, tuple[int, int, int, int, datetime.datetime, str]],
) -> tuple[dict[int, tuple[int, int, int, int, datetime.datetime, str]], int]:
    """Keep [09:30, 16:00) ET; on early closes (last bar <= 13:15), keep [09:30, 13:00)."""
    by_day: dict[str, list[int]] = defaultdict(list)
    for ts, (_, _, _, _, dt_ny, _) in rows.items():
        by_day[dt_ny.strftime("%Y-%m-%d")].append(ts)

    kept: dict[int, tuple[int, int, int, int, datetime.datetime, str]] = {}
    dropped = 0
    for day, ts_list in by_day.items():
        max_hm = max((rows[ts][4].hour, rows[ts][4].minute) for ts in ts_list)
        close_cutoff = (13, 0) if max_hm <= (13, 15) else (16, 0)
        for ts in ts_list:
            dt_ny = rows[ts][4]
            hm = (dt_ny.hour, dt_ny.minute)
            if (9, 30) <= hm < close_cutoff:
                kept[ts] = rows[ts]
            else:
                dropped += 1
    return kept, dropped


def _check_against_cboe_daily(
    rows: dict[int, tuple[int, int, int, int, datetime.datetime, str]],
    cboe_path: Path,
) -> tuple[int, int]:
    cboe: dict[str, tuple[float, float]] = {}
    with cboe_path.open(newline="") as f:
        for r in csv.DictReader(f):
            m, d, y = r["DATE"].split("/")
            cboe[f"{y}-{m}-{d}"] = (float(r["LOW"]), float(r["HIGH"]))

    day_hl: dict[str, list[int]] = {}
    for o, h, l, c, dt_ny, _ in rows.values():
        day = dt_ny.strftime("%Y-%m-%d")
        if day not in day_hl:
            day_hl[day] = [l, h]
        else:
            day_hl[day][0] = min(day_hl[day][0], l)
            day_hl[day][1] = max(day_hl[day][1], h)

    checked = 0
    outside = 0
    for day, (l_t, h_t) in sorted(day_hl.items()):
        if day not in cboe:
            continue
        checked += 1
        cl, ch = cboe[day]
        if h_t / TICK_DEN > ch + 0.011 or l_t / TICK_DEN < cl - 0.011:
            outside += 1
    return checked, outside


def _atomic_write_bytes(path: Path, chunks: list[bytes]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("wb") as f:
        for ch in chunks:
            f.write(ch)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def _atomic_write_text(path: Path, content: str) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    default_dl = Path("/home/namvt/Downloads/VIX_Cboe_TradingKB_jfj0gzn1")

    ap = argparse.ArgumentParser(description="Normalize & ingest VIX 5m into market-replay")
    ap.add_argument(
        "--tkb-csv",
        type=Path,
        default=default_dl / "TradingKB_VIX_index_5m_source.csv",
    )
    ap.add_argument(
        "--verified-csv",
        type=Path,
        default=default_dl / "VIX_5m_2025_latest__j7luhlj/VIX_spot_5m_NY_regular.csv",
    )
    ap.add_argument(
        "--cboe-daily",
        type=Path,
        default=default_dl / "Cboe_VIX_daily.csv",
    )
    ap.add_argument("--data-dir", type=Path, default=repo_root / "data")
    ap.add_argument("--symbol", default="VIX")
    ap.add_argument("--name", default="Cboe Volatility Index (5m)")
    args = ap.parse_args()

    print(f"[1/5] Loading TradingKB source: {args.tkb_csv}")
    tkb_raw = _load_source_csv(
        args.tkb_csv, "Date_NY", "Open", "High", "Low", "Close", "TradingKB_source_5m"
    )
    tkb, tkb_dropped = _clip_to_nyse_cash_hours(tkb_raw)
    print(f"      loaded {len(tkb_raw):,} bars, clipped {tkb_dropped:,} outside cash hours -> {len(tkb):,}")

    print(f"[2/5] Loading verified 2025+ source: {args.verified_csv}")
    v3_raw = _load_source_csv(
        args.verified_csv, "ts_ny", "open", "high", "low", "close", "verified_v3"
    )
    v3, v3_dropped = _clip_to_nyse_cash_hours(v3_raw)
    print(f"      loaded {len(v3_raw):,} bars, clipped {v3_dropped:,} outside cash hours -> {len(v3):,}")

    # Verify overlap consistency before merging
    shared = set(tkb) & set(v3)
    mismatches = sum(1 for ts in shared if tkb[ts][:4] != v3[ts][:4])
    print(f"[3/5] Merging: {len(shared):,} overlapping bars, {mismatches} OHLC mismatches")
    if mismatches > 0:
        raise RuntimeError(f"Unexpected {mismatches} OHLC mismatches in overlap")

    merged = dict(tkb)
    merged.update(v3)  # v3 takes precedence on overlap
    ordered_ts = sorted(merged)
    n_bars = len(ordered_ts)
    assert n_bars > 0

    if args.cboe_daily.exists():
        checked, outside = _check_against_cboe_daily(merged, args.cboe_daily)
        print(f"      Cboe daily check: {checked} sessions checked, {outside} outside daily [L, H]")
        if outside > 0:
            raise RuntimeError(f"{outside} sessions exceed Cboe daily [L, H]")

    # Save normalized CSV to data/raw/<SYMBOL>/
    raw_dir = args.data_dir / "raw" / args.symbol
    raw_dir.mkdir(parents=True, exist_ok=True)
    norm_csv = raw_dir / f"{args.symbol}_5m_normalized.csv"
    with norm_csv.with_suffix(".csv.tmp").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["ts_utc", "ts_ny", "open", "high", "low", "close", "volume", "source"])
        for ts in ordered_ts:
            o, h, l, c, dt_ny, src = merged[ts]
            w.writerow([
                ts,
                dt_ny.isoformat(),
                f"{o / TICK_DEN:.2f}",
                f"{h / TICK_DEN:.2f}",
                f"{l / TICK_DEN:.2f}",
                f"{c / TICK_DEN:.2f}",
                0,
                src,
            ])
    os.replace(norm_csv.with_suffix(".csv.tmp"), norm_csv)
    print(f"[4/5] Wrote normalized CSV: {norm_csv} ({n_bars:,} rows)")

    # Build RBR1 arrays + .idx session calendar
    col_ts = np.empty(n_bars, dtype="<u4")
    col_o = np.empty(n_bars, dtype="<i4")
    col_h = np.empty(n_bars, dtype="<i4")
    col_l = np.empty(n_bars, dtype="<i4")
    col_c = np.empty(n_bars, dtype="<i4")
    col_v = np.zeros(n_bars, dtype="<u4")

    session_counts: dict[str, int] = defaultdict(int)
    for i, ts in enumerate(ordered_ts):
        o, h, l, c, dt_ny, _ = merged[ts]
        col_ts[i] = ts
        col_o[i] = o
        col_h[i] = h
        col_l[i] = l
        col_c[i] = c
        session_counts[dt_ny.strftime("%Y-%m-%d")] += 1

    # Write RBR1 .bin
    bin_dir = args.data_dir / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    bin_path = bin_dir / f"{args.symbol}.1m.bin"

    header = bytearray(RBR1_HEADER_SIZE)
    header[0:4] = RBR1_MAGIC
    struct.pack_into("<H", header, 4, RBR1_VERSION)
    struct.pack_into("<H", header, 6, RBR1_FLAG_PRICE_AS_TICKS)
    struct.pack_into("<I", header, 8, n_bars)
    struct.pack_into("<i", header, 12, TICK_NUM)
    struct.pack_into("<i", header, 16, TICK_DEN)
    _atomic_write_bytes(
        bin_path,
        [
            bytes(header),
            col_ts.tobytes(),
            col_o.tobytes(),
            col_h.tobytes(),
            col_l.tobytes(),
            col_c.tobytes(),
            col_v.tobytes(),
        ],
    )

    # Write .idx
    idx_map: dict[str, dict[str, int]] = {}
    off = 0
    for day in sorted(session_counts):
        cnt = session_counts[day]
        idx_map[day] = {"offset": off, "count": cnt}
        off += cnt
    assert off == n_bars
    idx_path = bin_dir / f"{args.symbol}.1m.idx"
    _atomic_write_text(idx_path, json.dumps(idx_map, separators=(",", ":")))

    # Remove stale .roll cache if present so server rebuilds it cleanly
    roll_path = bin_dir / f"{args.symbol}.1m.roll"
    if roll_path.exists():
        roll_path.unlink()

    # Update meta/symbols.json
    meta_dir = args.data_dir / "meta"
    meta_dir.mkdir(parents=True, exist_ok=True)
    symbols_path = meta_dir / "symbols.json"
    existing = json.loads(symbols_path.read_text(encoding="utf-8")) if symbols_path.exists() else []
    existing = [e for e in existing if e.get("symbol") != args.symbol]
    existing.append(
        {
            "symbol": args.symbol,
            "name": args.name,
            "kind": "stock",
            "tickSize": TICK_SIZE,
            "pointValue": 1.0,
            "currency": "USD",
            "priceDecimals": 2,
            "sessionTz": "America/New_York",
            "rollRule": "volume",
            "commissionPerSide": 0.0,
            "defaultSlippageTicks": 1,
            "ranges": {
                "1m": {
                    "from": int(ordered_ts[0]),
                    "to": int(ordered_ts[-1]),
                }
            },
        }
    )
    existing.sort(key=lambda e: e["symbol"])
    _atomic_write_text(symbols_path, json.dumps(existing, indent=1) + "\n")

    print(
        f"[5/5] DONE: {args.symbol} -> {bin_path.name} ({n_bars:,} bars, "
        f"{bin_path.stat().st_size:,} bytes), {len(idx_map):,} sessions, "
        f"range {merged[ordered_ts[0]][4].isoformat()} -> {merged[ordered_ts[-1]][4].isoformat()}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
