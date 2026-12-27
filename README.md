# market-replay

Self-hosted market replay and trading journal platform.

[![Go Version](https://img.shields.io/github/go-mod/go-version/namvt48/market-replay)](https://go.dev/)
[![Release](https://img.shields.io/github/v/release/namvt48/market-replay)](https://github.com/namvt48/market-replay/releases/latest)

market-replay replays pre-compiled bar data bar by bar on your own machine. Use local `.bin` files or stream historical data from a private market service over SSH. The journal stays in local SQLite. The server is a single static Go binary (CGO_ENABLED=0, pure-Go SQLite) with the React web UI embedded. It bundles a multi-chart replay workspace with drawing tools, a JavaScript indicator engine, a trading journal, analytics with trade simulations, and an economic calendar synced to the chart.

## Features

- **Bar-by-bar market replay** over pre-compiled OHLCV bar data, with no live feed. Local datasets work offline.
- **Multi-chart workspace** with an automatically saved Home snapshot for layout, pane timeframes, viewport, drawings, indicators, fill state, and replay cursor—without a named Session or Eval; named Session and Eval state remain separate.
- **Drawing tools** from a vendored fork of `lightweight-charts-drawing` (`web/vendor/lightweight-charts-drawing`, wired in as a `file:` dependency with its build output committed, so no extra build step).
- **Local replay indicators** run the TrueVision catalog in a dedicated browser Web Worker, using bar history from the server. There is no server-side script execution API.
- **Indicator input preferences** keep applied values per indicator script across hide, removal/re-add, and reload using local-first synchronized preferences; new or incompatible inputs use current descriptor defaults.
- **Sub-minute timeframes** from 5s to 55s in 5s steps, aggregated on request from the base dataset via `BaseTimeframe` routing (seconds-unit timeframes read the `5s` dataset; everything else rolls up from `1m`).
- **Workspace-level timezone** selection, including fixed UTC offsets alongside named zones.
- **Per-chart price style**: Candles (default) or a close-price Line; the ET timezone preset uses `America/New_York` and follows UTC−5/UTC−4 daylight-saving transitions.
- **Economic calendar synced to the chart**, fed by a DuckDB to JSONL export pipeline.
- **Trading journal**: sessions, trades, and a watchlist, with restore, delete, and permanent-delete lifecycle for sessions.
- **Analytics**: performance, drawdown, stop-loss / risk-reward / Monte-Carlo simulations, edge, and execution discipline.
- **Chart shortcuts**: `/` opens the indicator library; `Ctrl+K` (or `⌘K`) opens symbol search. Switch between ETH and RTH at the lower-left edge of the chart.
- **Zero-downtime data reload via SIGHUP**: copy new `.bin` files (and calendar data) in place, signal the process, and it reloads without restarting. A failed reload keeps serving the previously loaded data.
- **Single static binary** with the built web UI embedded via `go:embed`; the only runtime state is the data directory and the SQLite database.

## Getting Started

### Linux release

Verify the archive with `sha256sum -c SHA256SUMS` before extracting it. For a local dataset, supply `data/meta/symbols.json` and `data/bin/`, then run `HTTP_ADDR=127.0.0.1:18743 ./bin/replay-server` from the extracted directory. Use `./market-replay` for a configured private stream instead. The release includes no private dataset, SSH destination or journal.

### Restore a private data release (optional)

With access to `namvt48/market-replay-data`, sign in with `gh auth login` and run `make data-download` from this directory. Requires Git, GitHub CLI, Bash, jq and GNU coreutils. No LFS setup is needed. The Linux release archive also includes `deploy/download-data.sh`; run it with Bash if you do not have the source checkout.

On first use this clones the latest published data tag into `data/`. The private checkout holds the calendar, symbol catalog, indices, rollups and `manifest.json`. The downloader fetches missing `.bin` assets from the tags recorded in that manifest and checks sizes and SHA-256. Keep older releases: an unchanged asset may still live there. Rerunning verifies the existing snapshot, not an upgrade. It will not overwrite differing bars, personal databases or unrelated directories. To stage a newer snapshot separately, run `bash deploy/download-data.sh /path/to/new-directory` and verify it before switching `DATA_DIR`.

To publish from a writable private checkout, run `bash upload.sh prepare snapshot-YYYY-MM-DD` inside `data/` (use a new tag, e.g. append `.2` for another snapshot that day). Review and commit the manifest and related metadata on top of the current private `main`, then run `bash upload.sh publish`. It uploads only changed bars, checks GitHub asset digests and advances private `main`. Never put bar files or runtime state in the public release.

### Unified replay from private storage (Linux)

Go to date (Alt+G) recenters every pane on the selected replay time and fits its price scale. Reset chart view (Alt+R) restores the active pane at the current replay cursor without changing the clock, studies, or drawings. Step back retains the manual viewport.

Set `MARKET_REPLAY_SSH_HOST` to an authorized SSH alias or `user@host`, or put that destination alone in `~/.config/market-replay/ssh-host`. The environment variable takes precedence. The remote account needs access to `/run/market-stream/data.sock` and `nc`; verify the host key before use.

Run `./market-replay` or, from source, `make market-replay`. By default, the player opens the full private catalog via SSH. The shell starts immediately; the player requests candles and indicator history around the cursor, not entire months. It needs a connection at launch and on cache misses. Streaming pages stay in memory only (128 MiB cache). Stopping the local server releases them; closing a browser tab alone does not. Restart to switch snapshots. Missing observations are not reconstructed. VIX observations remain five minutes apart. QQQ prices round to cents and unavailable volume is encoded as zero.

Keep `config.yaml` and the local SQLite journal (normally `data/app.db`, including any WAL and SHM files). The player resolves the database path before switching market data. Sessions, layouts, settings, drawings and browser storage stay on http://127.0.0.1:18743. Stop the previous player first and reload the same URL in the same profile. Include every Home pane in an explicit selection. A saved time outside the window opens in preview without Home autosave.

```sh
./market-replay --symbols NQ,ES,VIX,QQQ --from 2026-09 --to 2026-10
make market-replay REPLAY_SYMBOLS=NQ,ES,VIX REPLAY_FROM=2026-11 REPLAY_TO=2026-12 REFRESH=1
```

The player uses Unified bars, signed ladders and calendar, plus the VPS trtrade archive and recorded NQ reference packs. These catalogs have independent coverage. The raw research archive and personal database are never transferred by the launcher. Include adjacent months for full calendar weeks at either edge.

Specifying symbols or months explicitly selects the fixed-window download instead. Stop the player before changing windows. This mode reuses the verified window in `~/.cache/market-replay/vps-shards` offline. Use `--refresh` with the selection to check for newer data. Months are inclusive. The 1 GiB compressed cache target excludes active blocks; the unpacked window needs additional space.

On the publishing machine, `python3 -m pipeline.market_sync push --kind unified --with-delta` exports the local Unified snapshot (DuckDB, NumPy) and captures committed NQ order flow pages beyond it from the configured FXReplay inventory. Only validated missing minutes can be added. Use `status --kind unified --verify` and `status --kind fxdelta --verify` with the same module. Neither catalog is updated by plain `push`. This does not start or stop a crawler.

### Private market sync (optional, Linux)

Run at the repository root with Python 3.12, `zstandard==0.25.0`, OpenSSH and rsync. The sync command uses the same SSH destination as the player and the storage root in `pipeline/market_sync/store.py`. Provision access and verify the host key first. Publishing storage alone does not update the running stream: prepare a fresh snapshot with `market-stream prepare NEW_DIRECTORY`, then activate it and restart the private service. The service listens only on a Unix socket and does not run a collector.

```sh
# On the workstation with the original data, with FXReplay writers stopped:
python3 -m pipeline.market_sync push
python3 -m pipeline.market_sync status --verify
# To update just a chart window and avoid rescanning the raw SQLite files:
python3 -m pipeline.market_sync push --kind replay --symbols NQ,ES --from 2026-12 --to 2026-12
python3 -m pipeline.market_sync push --kind flow --symbols NQ,ES --from 2026-12 --to 2026-12
# On the local player (no crawler checkout needed):
make sync-build
python3 -m pipeline.market_sync pull --symbols NQ,ES --from 2026-11 --to 2026-12
make sync-run
```

Open http://127.0.0.1:18744. This instance uses a separate journal at `~/.local/state/market-replay/synced.db` unless DB_PATH is set. Stop it before selecting another window. Pull includes the entire economic calendar, selected UTC months (inclusive), and available daily M1 footprints unless `--bars-only` is passed. Include the previous month for sessions crossing the boundary. Only one unpacked window is retained under `~/.cache/market-replay/shards` by default, plus up to 1 GiB of reusable compressed blocks after a successful pull. The original data directory is not modified.

Each of the replay, flow and sources manifests publishes independently after compressed block checks. Push transfers changed blocks only; interrupted uploads can be rerun. Full push reads pinned NQ/ES deltas from `../fxr-crawl/local-inventory.json` (override with `--inventory`), keeps the other symbols on base RBR1, and includes the complete two FXReplay SQLite sources plus recorded reference packs. `push --kind sources` refreshes those sources independently of chart windows; it reads both databases in full. Use `python3 -m pipeline.market_sync source orderflow.sqlite3 /new/path/orderflow.sqlite3` to reconstruct the original at a new path. Do not drop the original data or treat the sync store as a backup. Keep the manifests, history and objects together. Changes to existing bar or footprint partitions must retain every previously published timestamp. Older manifests remain available with `history --kind NAME` and `--revision SHA256`.

### Automatic local trtrade collection (Linux, optional)

With Python 3.12, `websockets==16.0`, one OMP Browser Relay and an authorized Brave workspace, run `make trtrade-install`. Keep the machine awake and Brave signed in. The collector opens and closes its own background tab. It never exports login data. All schedules use America/New_York:

- Stream NQ, ES and QQQ during the ETH week, excluding 17:00–18:00. A 15-minute timer restarts missed runs. Historical trades are paged backwards from the first print on connection; tick, grouped and depth buffers are merged without collapsing identical fills within a snapshot.
- During the ETF session, check QQQ premium each minute and Smile/IV Walls every five minutes. Keep the returned timestamps, not the requested slots. After hours, reconcile two ETF sessions, NQ/ES ladders and tape at 17:30 weekdays; check missed runs hourly at :05. The current Forex Factory USD week is schedule-only; it does not supply actuals or missing weeks.
- Backfill up to 64 requests at 17:05 weekdays and every two hours at :10 on weekends through Sunday 16:10. Queue starts: UW January 2024, GEX and spot August 2026, Smile and IV Walls December 11, 2026. These are search ranges, not guarantees. A closed-session batch can also be requested with `python3 -m pipeline.trtrade --backfill --from 2026-12-11 --to 2026-12-24 --budget 24`.

Inspect `systemctl --user list-timers 'market-replay-trtrade*'` and `status.json`, `history.json`, `stream.json` under `~/.local/state/market-replay/trtrade/`. Stop with `systemctl --user disable --now market-replay-trtrade{,-history,-stream}.timer`, then `systemctl --user stop market-replay-trtrade{,-history,-stream}.service` (Bash). Wait for running writes to finish before syncing. No automatic VPS upload or backup.

`make trtrade-build` then `make trtrade-run` opens the local 45-day view at http://127.0.0.1:18745 with a separate journal. Reopen after publication. Stream and scheduled backfill accumulate in SQLite until the next daily publication; `python3 -m pipeline.trtrade --publish` refreshes the view offline. See **Research home → Data quality & backups → Data Coverage** for per-feed New York sessions. A complete tape row means OHLC, volume and signed delta match stored M1 bars, not that every expected exchange minute exists. Quote-only QQQ volume, unknown publication times, late Levels and missing spot pairs are not silently replaced with other sources.

**Private trtrade sync:** With the collector idle, `make trtrade-sync` uploads a separate revision containing the closed market SQLite and optimized partitions, not the player journal. It is not included in plain `push`. Verify with `python3 -m pipeline.market_sync status --kind trtrade --verify`. Use `python3 -m pipeline.market_sync source market.sqlite3 /new/path/market.sqlite3` for a raw restore to a new file.

On the player, run `make sync-build`, then `make trtrade-open REPLAY_SYMBOLS=NQ,ES,QQQ REPLAY_FROM=2026-11 REPLAY_TO=2026-12`. This pulls on launch, not on chart pan. Defaults are the previous and current UTC months. The cache is `~/.cache/market-replay/trtrade-shards`, the journal is `synced-trtrade.db`, and port 18744 must be free. Stop the player before changing windows. Reopen offline with `python3 -m pipeline.market_sync run --trtrade`. A month containing only options and no chart bars cannot be opened as a standalone chart.

### Quick start with Docker Compose

```sh
docker compose up --build
```

Then open http://localhost:8080.

Two things to know before the first run:

- The container bind-mounts `./data` to `/srv/replay/data`, so it serves the same dataset as local development. That directory must already contain `data/meta/symbols.json` and your `data/bin/*.bin` bar files; the server fails fast at startup if `meta/symbols.json` is missing. `config.yaml` is bind-mounted read-only as well.
- The host port is overridable: `HOST_PORT=9090 docker compose up --build` maps port 9090 instead of the default 8080. The service runs as UID/GID 1000 to match host-owned `data/` files.

After dropping new bar files into `data/bin/`, hot-reload them without a rebuild or restart:

```sh
docker compose kill -s HUP app
```

### Local development

Prerequisites:

- Go 1.26+ (`go.mod` targets 1.26.1)
- Node.js 22.12+ with npm and pnpm; Electron is pinned in `desktop/package-lock.json`.

Build and run:

```sh
./market-replay # private VPS data, local journal; serves on 127.0.0.1:18743
make market-replay # equivalent project-scoped shortcut
make build      # builds web/dist, then embeds it into the Go binary
make run        # builds and serves on :8080
```

`./market-replay` runs the embedded frontend through the Go server, not the Vite development server. It is kept inside this repository and does not add a shell-wide alias.

The build order matters: `make build` runs the frontend build (`pnpm install` + `pnpm build` in `web/`) before `go build`, because the Go binary embeds `web/dist` through `web/embed.go`.

### Desktop app

For a standalone local window, without Docker or manually opening a browser:

```sh
make desktop-run
```

This builds the embedded frontend and Go server, installs the pinned Electron runtime, then opens the app in a sandboxed desktop window. The Go child binds to an ephemeral `127.0.0.1` port and is stopped when the last app window closes. Runtime data and `config.yaml` are the same as local development. Use `DATA_DIR`, `DB_PATH`, or `CONFIG_FILE` environment overrides when needed; keep the database path separate from any live server using the same data.

Cancelling an obsolete indicator request settles only that request and keeps the worker warm for the next cursor. Playback skips refreshes when the cursor has not advanced and suppresses the trailing foreground debounce, avoiding duplicate work and foreground/background races. Indicator drawing anchors outside the loaded bar range snap to the nearest loaded logical bar so historical session rays and extended zones remain visible. Replay spacer points are rebased only when an advance skips display intervals, so consumed future whitespace cannot remain behind the cursor; ordinary bar advances keep the reserved window. Indicator requests fetch spoiler-safe bars and symbol metadata from the local Go server.

Quality gates:

```sh
make vet
make test
make test-race
make clean
```

## Configuration

`config.yaml` is the single runtime tuning point. Changes take effect on the next server restart; there is no live reload of configuration.

### `server:`

| Key | Default | Notes |
| --- | --- | --- |
| `http_addr` | `":8080"` | Listen address. Overridden by the `HTTP_ADDR` env var. |
| `data_dir` | `"data"` | Directory with `meta/symbols.json`, `bin/*.bin`, and the economic calendar. Overridden by `DATA_DIR`. |
| `db_path` | `"data/app.db"` | SQLite database path. Overridden by `DB_PATH`. |

The three env vars (`HTTP_ADDR`, `DATA_DIR`, `DB_PATH`) always win over the `server:` section, which is how `docker-compose.yml` and `deploy/replay.service` configure the server without editing the file.

### `limits:`

| Key | Default | Meaning |
| --- | --- | --- |
| `gzip_min_bytes` | `1024` | Response bodies at or under this size (bytes) skip gzip. |
| `preference_payload_bytes` | `262144` (256 KiB) | Request-body cap for preference writes. |
| `drawing_template_payload_bytes` | `65536` (64 KiB) | Request-body cap for drawing template writes. |
| `workspace_snapshot_payload_bytes` | `4194304` (4 MiB) | Request-body cap for workspace snapshot writes. |
| `simulation_payload_bytes` | `65536` (64 KiB) | Request-body cap for analytics simulations. |
| `econ_line_bytes` | `65536` (64 KiB) | Max size of one JSONL calendar record line. |
| `max_journal_trades` | `100000` | Total trades after journal replacement or append. Each request is limited to 96 MiB. |

Every key under `limits:` is optional. A key left out, or set to `0`, keeps its hardcoded default, so overriding one limit never resets the others.

### `pipeline:`

Defaults for the Python ingest scripts under `pipeline/`, which read this section directly (the Go binary does not):

- `econ_duckdb`: source DuckDB file for `make econ-import` / `pipeline/export_econ_duckdb.py` (default `../data-engineering/economic-calendar/data/econ_calendar.duckdb`).
- `econ_jsonl`: JSONL output consumed by the server (default `data/econ/economic_events.jsonl`).
- `ingest.jobs`: worker process count for `stitch.py`; `0` means use the CPU count.
- `ingest.symbols`: per-symbol ingest defaults for `pipeline/stitch.py`, keyed by `--symbol`. Preconfigured: ES, GC, NQ, and YM futures (each with `tick_size`, `point_value`, `commission`, `slippage_ticks`) and QQQ and SPY stocks. Explicit CLI flags always win over these defaults; add a new entry here before ingesting a symbol for the first time.

## API Overview

The server exposes a JSON REST API under `/api/v1` using Go 1.22+ method-and-path routing patterns (e.g. `GET /api/v1/symbols`), plus the embedded static frontend at `/`. All routes below are registered in `internal/httpapi/server.go`.

| Resource | Method | Path | Purpose |
| --- | --- | --- | --- |
| Health | `GET` | `/healthz` | Liveness probe (used by the Docker healthcheck). |
| Symbols | `GET` | `/api/v1/symbols` | Symbol metadata from `meta/symbols.json`. |
| Bars | `GET` | `/api/v1/bars` | Bar range query (`symbol`, `tf`, `from`, `to`, `limit`, `fmt`). |
| Bars | `GET` | `/api/v1/bars/at` | One seek: bars around a timestamp (`at`, `before`, `after`). |
| Bars | `GET` | `/api/v1/chart-bars/at` | Display-timeframe candles aggregated from the base dataset. |
| Bars | `GET` | `/api/v1/calendar` | Trading calendar entries for a symbol/timeframe range. |
| Sessions | `POST` | `/api/v1/sessions` | Create a working session. |
| Sessions | `GET` | `/api/v1/sessions` | List sessions. |
| Sessions | `GET` | `/api/v1/sessions-deleted` | List deleted sessions. |
| Sessions | `DELETE` | `/api/v1/sessions` | Delete empty sessions. |
| Sessions | `PATCH` | `/api/v1/sessions/{id}` | Update a session. |
| Sessions | `DELETE` | `/api/v1/sessions/{id}` | Delete a session. |
| Sessions | `POST` | `/api/v1/sessions/{id}/restore` | Restore a deleted session. |
| Sessions | `DELETE` | `/api/v1/sessions/{id}/permanent` | Permanently delete a session. |
| Trades | `PUT` | `/api/v1/sessions/{id}/trades` | Replace the session's trade list. |
| Trades | `GET` | `/api/v1/sessions/{id}/trades` | List the session's trades. |
| Watchlist | `GET` | `/api/v1/watchlist` | Get the watchlist. |
| Watchlist | `PUT` | `/api/v1/watchlist` | Replace the watchlist. |
| Drawings | `POST` | `/api/v1/drawings` | Upsert chart drawings. |
| Drawings | `GET` | `/api/v1/drawings` | List chart drawings. |
| Econ | `GET` | `/api/v1/econ/meta` | Economic calendar metadata. |
| Econ | `GET` | `/api/v1/econ/week` | Economic events for a week. |
| Analytics | `GET` | `/api/v1/analytics/sources` | Available analytics data sources. |
| Analytics | `GET` | `/api/v1/analytics/performance` | Performance metrics. |
| Analytics | `GET` | `/api/v1/analytics/drawdown` | Drawdown analytics. |
| Analytics | `POST` | `/api/v1/analytics/simulations/stop-loss` | Stop-loss simulation. |
| Analytics | `POST` | `/api/v1/analytics/simulations/risk-reward` | Risk-reward simulation. |
| Analytics | `POST` | `/api/v1/analytics/simulations/monte-carlo` | Monte-Carlo simulation. |
| Analytics | `GET` | `/api/v1/analytics/edge` | Edge analytics. |
| Analytics | `GET` | `/api/v1/analytics/execution-discipline` | Execution discipline analytics. |
| Preferences | `GET` | `/api/v1/preferences` | List stored preferences. |
| Preferences | `PUT` | `/api/v1/preferences/{key}` | Set one preference. |
| Preferences | `DELETE` | `/api/v1/preferences/{key}` | Delete one preference. |
| Drawing templates | `GET` | `/api/v1/drawing-templates` | List drawing templates. |
| Drawing templates | `PUT` | `/api/v1/drawing-templates/{id}` | Create or replace a template. |
| Drawing templates | `DELETE` | `/api/v1/drawing-templates/{id}` | Delete a template. |
| Workspace snapshots | `PUT` | `/api/v1/workspace-snapshots/{ownerType}/{ownerId}` | Save a workspace snapshot. |
| Workspace snapshots | `GET` | `/api/v1/workspace-snapshots/{ownerType}/{ownerId}` | Fetch a workspace snapshot. |
| Workspace snapshots | `DELETE` | `/api/v1/workspace-snapshots/{ownerType}/{ownerId}` | Delete a workspace snapshot. |


## Analytics Formula Conventions

- Trade expectancy uses net realized P&L (or net realized R) over **all** eligible trades; break-even trades contribute zero and remain in the denominator. Profit factor is gross winning P&L divided by the absolute gross losing P&L. It is undefined when there are no losses; all-zero P&L is reported separately.
- Win/loss rates use all eligible trades. The breakeven hurdle is the decisive-trade share divided by `1 + averageWinR / averageLossR`, so it is expressed against the same all-trade denominator as win rate.
- Trade-R Sharpe uses `mean(R) / sampleStdDev(R)` with a zero benchmark. It is **per trade, not annualized**: trades do not represent equal calendar intervals, and the report has no risk-free-rate series. It is undefined with fewer than two observations or zero variance; bootstrap samples with undefined Sharpe are excluded, and the interval is null if none remain.
- Drawdown is the peak-to-trough decline in the cumulative equity curve. Calendar-day and monthly simple returns are period P&L divided by opening period equity; they are null when opening equity is non-positive.
- Monte Carlo reports a pooled profit factor over all simulated trades, not the arithmetic mean of per-path profit factors. The simulation assumes each win and loss has the user-supplied fixed average gain/loss; it does not model variable position sizes, volatility, or changing win probability.
- Kelly sizing is a binary-payoff approximation using decisive win/loss probabilities and conditional average R magnitudes: `p / averageLossR - q / averageWinR`. The configured fraction and per-trade cap reduce that estimate; it is not a guarantee of optimal sizing for non-binary payoff distributions.

## Project Structure

```text
market-replay/
├── cmd/server/           # HTTP server entrypoint
├── internal/
│   ├── analytics/        # Performance, drawdown, simulations, edge, discipline
│   ├── bars/             # mmap bar data registry (.bin/.idx datasets, rollups)
│   ├── config/           # config.yaml loading + env overrides
│   ├── econ/             # Economic calendar store
│   ├── httpapi/          # REST routes and request limits
│   ├── model/            # Shared domain types
│   └── storage/sqlite/   # SQLite persistence (sessions, trades, watchlist, more)
├── pipeline/             # Python ingest: stitch.py, export_econ_duckdb.py
├── web/                  # React/Vite frontend, embedded via web/embed.go
├── data/                 # Runtime data: bars, calendar, app.db
├── deploy/               # systemd unit
├── config.yaml           # Runtime configuration (server, limits, pipeline)
├── Dockerfile            # Multi-stage build: web, Go binary, slim runtime
└── docker-compose.yml    # One-command local deployment
```

## Development

Build, run, and test with the Makefile targets listed in Getting Started: `make build`, `make run`, `make vet`, `make test`, `make test-race`, `make clean`. While iterating on the frontend alone, `make web-dev` starts the Vite dev server in `web/`.

### Loading new bar data

1. Ingest new data with `pipeline/stitch.py` (per-symbol defaults like tick size and commission come from the `pipeline.ingest.symbols` section of `config.yaml`).
2. Copy or rsync the resulting `data/bin/*.bin` files into place.
3. Reload without downtime: send SIGHUP to the running process, or `docker compose kill -s HUP app` under Compose.

The economic calendar has its own refresh path: `make econ-import` exports the normalized UTC DuckDB calendar into the spoiler-safe JSONL file the server reads, and `make econ-reload` does the import plus the Compose hot-reload (`docker compose kill -s HUP app`) in one step.

### Deployment

- **Docker Compose**: `docker compose up --build` (see Getting Started). Includes a `/healthz` healthcheck and `HOST_PORT` override.
- **systemd**: `deploy/replay.service` runs the embedded binary on `127.0.0.1:18743` as `replay`. Only `/srv/replay/data` is writable in the application directory. SQLite starts with a separate `app.db` there.

For the existing Nginx/Certbot host, use the binary targets, not the Compose target `make deploy`:

1. On first install only, `make deploy-seed` copies the symbol catalog, bars, indices, rollup caches and calendar JSONL. SHA-256 must match before publication. An existing data directory is never replaced.
2. Build locally for Linux amd64 with `make build`, then `make deploy-bin` (or pass `BINARY=/path/to/replay-server`). This deploys the binary, config and unit, then checks health. Repeat only this step for code releases. The prior executable, config and unit are kept under `/srv/replay/previous/`; database migrations are not reversed.
3. **Public access:** `make deploy-site` backs up the existing `market-replay.duckdns.org` Nginx site under `/srv/replay/previous/`, switches the old port 8080 proxy to the binary or removes the previous Basic Auth prompt, and enables chart preloading. Anyone who can reach the site can read, change and delete shared workspace data through the web UI and API. HTTPS remains required; this target does not issue a certificate or update DNS.

## Contributing

Contributions are welcome. Fork the repository, create a branch for your change, and open a pull request describing what the change does and why.

Commit messages follow Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`). Please keep changes focused and update tests and documentation alongside code.
