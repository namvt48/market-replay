# Private TrueVision replay packs

Use this provider when you have a licensed historical capture that is **not** already shipped. Nothing is installed by default. It does not download data, infer prints or depth from candles, or substitute current snapshots. It supplies inputs to existing TrueVision studies; it does not change their calculations or chart appearance.

## Check, install, rebuild

Run from the repo root with Bun and the existing web dependencies installed. Keep your originals and normalized inputs outside the source tree. The first command only prints a JSON report. Review its exact symbol, study IDs, eligible Unix-second windows, source digest and row count before installing.

```sh
tools=web/src/replay/truevision/feed-local
bun --no-install "$tools/compile.ts" check /private/nq-book.pack.json /private/original-capture.json > /tmp/replay-pack-report.json
bun --no-install "$tools/compile.ts" install /private/nq-book.pack.json /private/original-capture.json
```

The installer writes a new content-addressed directory under `feed-local/installed/` (git-ignored). It rejects overlapping periods for the same kind and chart symbol; run one install at a time. Rebuild the web client using its usual build command. To uninstall, move that digest directory **outside** `installed/` and rebuild. Do not edit generated files or put raw archives there. Only small manifests load with the menu; a worker loads and verifies the pack when requested. The browser needs Web Crypto (localhost or HTTPS).

**A static client is not a private database.** The entire installed normalized pack is recoverable by anyone who receives the build, even though the UI requests only a bounded slice. Never deploy or share a private build without redistribution rights. The original archive is hashed locally, not bundled. The hash binds the operator's projection to an identified artifact; it does not authenticate the vendor or prove the operator selected the correct rows, instrument, publication times or trading calendar.

## Input contract, version 1

Provide a UTF-8 JSON object (8 MiB maximum); the original reference file can be compressed or binary (64 MiB maximum). Both must be regular local files, not symlinks. Use a single exact chart symbol (e.g. `NQ`, not an alias for `MNQ`), one kind, a single New York calendar date, and no more than 100,000 rows. Up to 64 packs may be installed. Split larger captures into disjoint windows. A private file need not have a particular name.

| Field | Meaning |
|---|---|
| `version` | Number `1`. |
| `kind` | One of the five kinds below. No user-supplied study IDs or JavaScript. |
| `symbol`, `dataSymbol` | Exact chart identity and original input instrument. Equal for tape, big and depth. See below for option/VIX bindings. |
| `sourceSha256` | Lowercase SHA-256 of the original archive file (e.g. use `sha256sum`); verified by the compiler. |
| `from`, `until` | Inclusive start, exclusive end, in whole Unix **seconds**, of the attested replay coverage. Never declare a full day for a single isolated observation. |
| `rows` | Ordered observations, in the units below. Prices are quoted prices, not tick indices. |
| `availableAt` | Parallel nondecreasing array of Unix seconds, fractions allowed. Each entry is when that **complete** observation was actually known. A server's group-start timestamp is not its publication time. For a snapshot-only capture, use its observed time, not the times of earlier events it happens to contain. |
| `bigMin` | Required only for `big`: the positive integer minimum used by the source's study. Do not guess a default. |

There is no inferred field mapping for vendor-specific exports. A normalization should copy values from your archive, preserve original precision and order, attach capture watermarks, and leave out rows whose identity, price, timestamp, publication, units or completeness you cannot establish. Do not sort or synthesize prices to make a rejected book/group/tape load.

| Kind | Observations and supported studies |
|---|---|
| `prints` | One real `[eventEpoch, price, tradeSize, buy]` per print; size is a positive integer, side is 0/1 or false/true. For `TV_TAPE`, `DC_SOTI`, `DC_MSTAT` only. A price-free time/size extract is **not** a priced print. |
| `big` | One finalized vendor group `[eventEpoch, price, totalSize, buy, numberOfFills, slipTicks, firstFillPrice, lastFillPrice]`. Use the eight native fields in their original order. `TV_BIG`, `TV_BIG2`, `TV_BIG3`. No group synthesis or invented reference levels. |
| `heat` | Complete visible book snapshot `[eventEpoch, bids, asks]`. Each side lists unique `[price, positiveIntegerSize]` rows (max 256 per side); no update/delete deltas, crossed books or empty books. `TV_HEATMAP` only. |
| `smile` | Exactly one snapshot from the native `options/archive.ts` smile schema: `{ticker,date,ts,spot,availableAt,exps:[{exp,dte,pts:[[strike,ivPercent], …]}]}`. Dates are NY ISO dates; `ts` is NY HH:mm on its five-minute slot; strikes strictly increase with at least seven near spot (within 3%, including both sides). Bind QQQ explicitly to NQ, MNQ or QQQ; SPY to ES, MES or SPY; GLD to GC, MGC or GLD. Each installed pack still matches exactly **one** chart symbol. Publication must be in the same slot and match `availableAt[0]`. `TV_SMILE` and `TV_SMILEBOX` only; no 09:31 reference or EOD extrapolation. |
| `vixClose` | Exactly one original finalized **close-stamped** `[closeEpoch,open,high,low,close]` from `dataSymbol: "VIX"`, published at the previous weekday's 16:15 NY close. Coverage only on the subsequent weekday from 09:30 to 16:00 NY. Exclude holidays/early closes without a matching real record. `TV_ER` only: its reference close, not today's live VIX. A bar **opening** at 16:15 is not that close. |

All coverage is **partial**, exact `1m` only. Event packets are capped to the requested start or one hour before the cursor, whichever is later, and never stitched across pack boundaries. The eligible minute must contain an actual publication; before the first publication or during an unwitnessed minute, the menu does not advertise coverage. Fractional timestamps are not rounded up to include the rest of a forming minute. The worker accepts no aggregated forming candles; it returns only events whose event and publication times have both passed. Prices, delta, intraday VIX, IV-wall history and missing option surfaces are not inferred.

## Offline regression gates

```sh
(cd web && node_modules/.bin/vitest run src/replay/truevision/feed-local/local.test.ts)
node web/src/replay/truevision/feed-local/verify-build.mjs
```

The second command uses three genuine grouped NQ records from the pinned existing parity fixture **only in a temporary tree**. It executes the compiler/installer, builds the Vite entry, checks that neither raw pack nor validator is in the static menu import graph, imports the generated module and verifies that exactly the two rows in the requested window return. It prints hashes and counts, not a copy of the history. It does not enable a private pack, certify source licensing, or claim live-data or visual parity from a schema test.
