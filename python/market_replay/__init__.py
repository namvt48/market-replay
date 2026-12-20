"""Market Replay notebook-v1. Python 3.10+, no network unless Client is called explicitly."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import re
import struct
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

FORMAT = "market-replay/notebook-v1"
RESULT = "market-replay/result-v1"
DEFAULT_ORIGIN = "http://127.0.0.1:18743"
PHASES = ("Discovery", "Validation", "Holdout", "Forward")
MAX_SAFE = 2**53 - 1
MAX_BYTES = 256 * 1024**2
Record = dict[str, Any]


def _require(ok: object, message: str) -> None:
    if not ok:
        raise ValueError(message)


def _number(value: object) -> bool:
    return (type(value) is int and abs(value) <= MAX_SAFE) or (type(value) is float and math.isfinite(value))


def _integer(value: object, minimum: int = -MAX_SAFE, maximum: int = MAX_SAFE) -> bool:
    return type(value) is int and minimum <= value <= maximum


def _text(value: object, maximum: int = 4000) -> bool:
    return isinstance(value, str) and bool(value.strip()) and len(value.encode("utf-16-le")) <= maximum * 2


def _unique(items: list[tuple[str, Any]]) -> Record:
    result = dict(items)
    _require(len(result) == len(items), "Duplicate JSON key")
    return result


def _decode(raw: bytes) -> Any:
    _require(len(raw) <= MAX_BYTES, "Dataset exceeds 256 MiB; narrow the selection")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)


def _json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def canonical(value: Any) -> str:
    """Hash input: compact UTF-8 JSON, UTF-16 key order, #binary64-be-hex outside safe integers."""
    if isinstance(value, dict):
        keys = sorted(value, key=lambda k: k.encode("utf-16-be"))
        return "{" + ",".join(_json(k) + ":" + canonical(value[k]) for k in keys) + "}"
    if isinstance(value, list):
        return "[" + ",".join(map(canonical, value)) + "]"
    if type(value) in (float, int):
        _require(_number(value), "Non-finite number or unsafe integer")
        if int(value) == value and abs(value) <= MAX_SAFE:
            return str(int(value))
        return "#" + struct.pack(">d", value).hex()
    return _json(value)


def _hash(data: Record) -> str:
    snapshot = {k: v for k, v in data.items() if k != "datasetHash"}
    return hashlib.sha256(canonical(snapshot).encode("utf-8")).hexdigest()


def _origin(base: str) -> str:
    match = re.fullmatch(r"(https?://)(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?/?", base)
    if not match or not 1 <= int(match[3] or 80) <= 65535:
        raise ValueError("Expected a loopback HTTP origin without credentials, query or path")
    return base.rstrip("/").replace("localhost", "127.0.0.1")


def _link(session: str, trade: str) -> str:
    return "/research?" + urlencode({"session": session, "trade": trade}, safe="*").replace("~", "%7E")


def trade_url(row: Record, origin: str = DEFAULT_ORIGIN) -> str:
    """Open this fill in Strategy Lab; build from identifiers, never imported URLs."""
    return _origin(origin) + _link(row["sessionId"], row["id"])


def _context(item: Record, symbol: str, at: int) -> None:
    _require(isinstance(item, dict) and item.get("symbol") == symbol and _integer(item.get("at"), 1, at),
             "Missing or future market context")
    labels, values, path = item.get("labels"), item.get("values"), item.get("path")
    _require(isinstance(labels, dict) and all(isinstance(label, str) for label in labels.values()), "Invalid labels")
    _require(isinstance(values, dict) and all(map(_number, values.values())), "Invalid market values")
    for key in ("barEnd", "vixBarEnd"):
        _require(values.get(key, 0) <= item["at"], "Market context includes a later bar")
    _require(isinstance(path, list) and all(map(_integer, path)), "Expected integer tick path")
    _require(_integer(item.get("gaps"), 0) and _text(item.get("feed")) and isinstance(item.get("digest"), str),
             "Invalid context provenance")


def _trade(row: Record, session: str) -> None:
    _require(isinstance(row, dict) and row.get("sessionId") == session and _text(row.get("id")), "Trade ID mismatch")
    _require(row.get("side") in ("long", "short") and _text(row.get("symbol")), "Invalid instrument or direction")
    _require(_integer(row.get("entryTs"), 1) and _integer(row.get("exitTs"), row["entryTs"]), "Invalid entry or exit")
    _require(_integer(row.get("qty"), 1), "Expected positive contract count")
    for key in ("realizedCents", "feesCents", "entryPriceTicks", "exitPriceTicks"):
        _require(_integer(row.get(key)), f"Expected an integer for {key}")
    _require("rMultiple" in row and (row["rMultiple"] is None or _number(row["rMultiple"])), "Invalid R")
    if "context" in row:
        _context(row["context"], row["symbol"], row["entryTs"])


def _sessions(data: Record) -> dict[str, Record]:
    if data.get("sealed") is not False:
        raise PermissionError("Missing disclosure or sealed sample")
    phase, experiment = data.get("phase"), data.get("experiment")
    _require(phase in PHASES and data.get("scope") in ("journal", "experiment"), "Unknown dataset scope")
    _require(isinstance(experiment, dict) or (experiment is None and data["scope"] == "journal"), "Missing study")
    study_id = experiment.get("id") if experiment is not None else None
    _require(experiment is None or _text(study_id, 100), "Invalid study ID")
    if phase == "Holdout" and (not study_id or data.get("revealId") != "reveal-" + study_id):
        raise PermissionError("Holdout has not been revealed")
    sessions = {}
    for session in data["sessions"]:
        if session.get("sealed") or (phase == "Holdout" and session.get("status") != "stopped"):
            raise PermissionError("Session is sealed or holdout is unfinished")
        key = session.get("id")
        _require(_text(key, 100) and key not in sessions, "Invalid or duplicate session ID")
        sessions[key] = session
    pin_ids = set()
    for pin in data["pins"]:
        key = pin.get("sessionId")
        _require(pin.get("experimentId") == study_id and pin.get("phase") == phase and key not in pin_ids, "Mixed pins")
        pin_ids.add(key)
    _require(sessions and (pin_ids == sessions.keys() if study_id else not pin_ids and phase == "Discovery"),
             "Missing or mismatched assignment")
    return sessions


def _validate(data: Record) -> None:
    _require(isinstance(data, dict) and data.get("format") == FORMAT, "Use the JSON snapshot from Notebook in Strategy Lab")
    _require(isinstance(data.get("dictionary"), dict) and data["dictionary"], "Missing data dictionary")
    for table in ("rows", "sessions", "decisions", "pins"):
        _require(isinstance(data.get(table), list) and all(isinstance(item, dict) for item in data[table]), f"Invalid {table}")
    sessions = _sessions(data)
    plans = {}
    for plan in data["decisions"]:
        key, session = plan.get("id"), sessions.get(plan.get("sessionId"))
        _require(_text(key, 100) and key not in plans and session and _integer(plan.get("cursorTs"), 1, session["cursorTs"]),
                 "Invalid decision ID or time")
        if "context" in plan:
            _context(plan["context"], plan["symbol"], plan["cursorTs"])
        plans[key] = plan
    seen = set()
    last_exit = 0
    for row in data["rows"]:
        sid = row.get("sessionId")
        _require(sid in sessions and "context" in row, "Unknown session or missing snapshot")
        _trade(row, sid)
        key = sid, row["id"]
        _require(key not in seen and row.get("link") == _link(*key), "Duplicate trade or invalid review link")
        seen.add(key)
        _require(row["exitTs"] >= last_exit, "Rows must be in exit order")
        last_exit = row["exitTs"]
        if row.get("decisionId") is not None:
            plan = plans.get(row["decisionId"])
            _require(plan and plan["sessionId"] == sid and plan["cursorTs"] < row["entryTs"] and
                     plan["symbol"] == row["symbol"] and plan["side"] == row["side"], "Decision mismatch")
    _require(_hash(data) == data.get("datasetHash"), "Dataset hash mismatch; re-export from Strategy Lab")


def _flatten(record: Record, prefix: str = "") -> Record:
    out = {}
    for key, value in record.items():
        if isinstance(value, dict):
            out.update(_flatten(value, prefix + key + "."))
        else:
            out[prefix + key] = _json(value) if isinstance(value, list) else value
    return out


def _csv_safe(value: Any) -> Any:
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def _settings(items: Mapping[str, Any], metrics: bool) -> None:
    for name, value in items.items():
        _require(re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.-]{0,63}", name) and name not in {"constructor", "prototype"},
                 "Use simple parameter and metric names")
        valid = value is None if metrics else isinstance(value, bool) or _text(value, 500)
        _require(_number(value) or valid, f"Invalid scalar: {name}")
    if metrics:
        _require(any(v is not None for v in items.values()), "Provide at least one finite metric")


class Dataset:
    """Verified source snapshot. Cohorts are selections, not new claims about the original sample."""

    def __init__(self, data: Record) -> None:
        _validate(data)
        self._data = data
        self.rows: list[Record] = data["rows"]
        self.decisions: list[Record] = data["decisions"]
        self.pins: list[Record] = data["pins"]
        self.dictionary: dict[str, str] = data["dictionary"]
        self.experiment: Record | None = data["experiment"]
        self.phase: str = data["phase"]
        self.dataset_hash: str = data["datasetHash"]

    def cohort(self, predicate: Callable[[Record], bool] | None = None, **equals: Any) -> list[Record]:
        """Select rows by trade fields or market labels, optionally with a callable criterion."""
        def matches(row: Record) -> bool:
            labels = row["context"]["labels"]
            return all((k in row or k in labels) and row.get(k, labels.get(k)) == v for k, v in equals.items())

        return [r for r in self.rows if matches(r) and (predicate is None or predicate(r))]

    def to_json(self, path: str | Path) -> None:
        """Write a reloadable, full-fidelity snapshot."""
        _validate(self._data)
        Path(path).write_text(_json(self._data), encoding="utf-8")

    def _table(self, table: str) -> tuple[list[str], list[Record]]:
        _require(table in ("rows", "decisions", "sessions", "pins"), "Unsupported table")
        _validate(self._data)
        records = [{**_flatten(r), "datasetHash": self.dataset_hash, "format": FORMAT} for r in self._data[table]]
        _require(records, f"No records in {table}")
        return sorted({key for r in records for key in r}), records

    def to_csv(self, path: str | Path, table: str = "rows") -> None:
        """Flatten nested fields, keep arrays as JSON, escape formula-like spreadsheet text."""
        fields, records = self._table(table)
        with Path(path).open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerow(map(_csv_safe, fields))
            writer.writerows([_csv_safe(row.get(k)) for k in fields] for row in records)

    def to_parquet(self, path: str | Path, table: str = "rows") -> None:
        """Write local Parquet with all observed feature columns. Requires optional PyArrow."""
        try:
            import pyarrow as pa
            import pyarrow.parquet as pq
        except ImportError as exc:
            raise ImportError("Install pyarrow locally for Parquet, or use to_csv() or to_json()") from exc
        fields, records = self._table(table)
        columns = {key: [row.get(key) for row in records] for key in fields}
        with Path(path).open("wb") as stream:
            pq.write_table(pa.table(columns), stream)

    def save_result(self, path: str | Path, *, seed: int, hyperparameters: Record, method: str,
                    metrics: Mapping[str, float | int | None], cohort: Iterable[Record] | None = None) -> None:
        """Save finite metrics and up to 50 example links for review, never submit to the server."""
        experiment = self._data["experiment"]
        if experiment is None:
            raise ValueError("Use a snapshot enrolled in an experiment to import a result")
        _require(_integer(seed, 0, 2**32 - 1) and _text(method, 500), "Provide a uint32 seed and validation method")
        _settings(hyperparameters, False)
        _settings(metrics, True)
        _validate(self._data)
        source = {(r["sessionId"], r["id"]): r for r in self.rows}
        links = []
        observations = 0
        for row in self.rows if cohort is None else cohort:
            key = row["sessionId"], row["id"]
            _require(source.pop(key, None) == row, "Duplicate or unknown trade in cohort")
            observations += 1
            if observations <= 50:
                links.append({"sessionId": key[0], "tradeId": key[1]})
        _require(observations, "Empty cohort")
        result = {"format": RESULT, "datasetHash": self._data["datasetHash"], "experimentId": experiment["id"],
                  "phase": self._data["phase"], "rowCount": len(self.rows), "seed": seed, "hyperparameters": hyperparameters,
                  "validation": {"method": method, "observations": observations, "metrics": dict(metrics)}, "links": links}
        payload = _json(result).encode("utf-8")
        _require(len(payload) <= 30000, "Result exceeds 30,000 UTF-8 bytes")
        Path(path).write_bytes(payload)


def load(path: str | Path = "snapshot.json") -> Dataset:
    """Read and validate an offline Notebook JSON download without opening a network connection."""
    with Path(path).open("rb") as stream:
        return Dataset(_decode(stream.read(MAX_BYTES + 1)))


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        raise PermissionError("Refusing API redirect")


class Client:
    """Optional read-only local client. No proxies, redirects, credentials or arbitrary API paths."""

    def __init__(self, origin: str = DEFAULT_ORIGIN) -> None:
        self._origin = _origin(origin)
        self._opener = build_opener(ProxyHandler({}), _NoRedirect())

    def _read(self, route: str, points: list[Record] | None = None) -> Any:
        body = _json(points).encode("utf-8") if points is not None else None
        req = Request(self._origin + "/api/v1/" + route, data=body, headers={"Content-Type": "application/json"})
        with self._opener.open(req, timeout=10) as response:
            return _decode(response.read(MAX_BYTES + 1))

    def _visible(self) -> tuple[dict[str, Record], list[Record]]:
        records = self._read("research")
        summaries = self._read("sessions?summary=true")
        _require(isinstance(records, dict) and isinstance(summaries, list), "Invalid research catalog")
        pins = {}
        revealed = set()
        for key, record in records.items():
            _require(record.get("id") == key, "Invalid catalog key")
            if record.get("type") == "assignment":
                sid = record["sessionId"]
                _require(key == "session-" + sid and record["phase"] in PHASES, "Invalid assignment")
                pins[sid] = record
            if record.get("type") == "reveal" and key == "reveal-" + record["experimentId"]:
                revealed.add(record["experimentId"])
        sessions = {}
        for session in summaries:
            sid = session["id"]
            pin = pins.get(sid, {})
            holdout = session.get("studyPhase") == "Holdout" or pin.get("phase") == "Holdout"
            if session.get("sealed") or (holdout and (session.get("status") != "stopped" or
                    pin.get("phase") != "Holdout" or pin.get("experimentId") not in revealed)):
                continue
            sessions[sid] = session
        return sessions, list(records.values())

    def research(self) -> list[Record]:
        """List experiments, visible assignments and their decision logs. Opaque result payloads stay in Lab."""
        sessions, records = self._visible()
        return [r for r in records if r["type"] == "experiment" or
                (r["type"] in ("assignment", "opportunity") and r["sessionId"] in sessions and
                 r.get("cursorTs", 0) <= sessions[r["sessionId"]]["cursorTs"])]

    def trades(self, session_id: str) -> list[Record]:
        """Fetch active fills only after checking disclosure; normalize live ms to UTC seconds."""
        _require(_text(session_id, 100) and session_id not in (".", "..") and "/" not in session_id, "Invalid session ID")
        sessions, _ = self._visible()
        if session_id not in sessions:
            raise PermissionError("Session sealed or unavailable")
        rows = self._read("sessions/" + quote(session_id, safe="") + "/trades")
        _require(isinstance(rows, list), "Expected a trade list")
        if sessions[session_id]["kind"] == "live":
            rows = [dict(r, entryTs=r["entryTs"] // 1000, exitTs=r["exitTs"] // 1000) for r in rows]
        for row in rows:
            _trade(row, session_id)
        return [dict(row, link=_link(session_id, row["id"])) for row in sorted(rows, key=lambda r: r["exitTs"])]

    def contexts(self, rows: Iterable[Record]) -> list[Record]:
        """Use saved snapshots; reconstruct missing points via read-only POST of symbol/time only."""
        items = list(rows)
        if not items:
            return []
        sessions, _ = self._visible()
        result = []
        missing = []
        for index, row in enumerate(items):
            if row["sessionId"] not in sessions:
                raise PermissionError("Session sealed or unavailable")
            _trade(row, row["sessionId"])
            result.append(row.get("context"))
            if "context" not in row:
                missing.append(index)
        for offset in range(0, len(missing), 128):
            indexes = missing[offset:offset + 128]
            points = [{"symbol": items[i]["symbol"], "at": items[i]["entryTs"]} for i in indexes]
            values = self._read("market-context", points)
            _require(isinstance(values, list) and len(values) == len(points), "Missing market snapshots")
            for i, value, point in zip(indexes, values, points):
                _context(value, point["symbol"], point["at"])
                _require(value["at"] == point["at"], "Mismatched snapshot time")
                result[i] = value
        return result
