// node build-replay-surface.mjs <options-close-1796418000.json.gz> <tape-1796418000.json> <new-pack.json>
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const [, , sourceFile, tapeFile, out] = process.argv
function capture(file, digest, compressed = false) {
  const raw = readFileSync(file)
  assert.equal(createHash('sha256').update(raw).digest('hex'), digest, file)
  return JSON.parse(compressed ? gunzipSync(raw) : raw)
}
const sourceSha256 = '9d2c8cf8f292f9ed95bf22210dcf2cc7722ee3cff2be66cace60a08790602d88'
const s = capture(sourceFile, sourceSha256, true)
const tape = capture(tapeFile, 'b9c86e94c7081649d2cf4b9820a33cb4d457ea0c936f06c43ec8923a8da88721')
assert.equal(s.symbol, 'NQ'); assert.equal(s.feed, 'cme|NQ'); assert.equal(s.tf, 1)
assert.deepEqual(s.before, [tape.at, tape.at, tape.at]); assert.deepEqual(s.after, s.before)
assert.deepEqual(s.bar.slice(0, 6), tape.bars.at(-1)); assert.equal(s.bar[0], tape.at)
const { date, ticker, slices, spot } = s.gexOf
assert.equal(date, '2026-12-04'); assert.equal(ticker, 'QQQ'); assert.equal(s.gexOf.slicesEqual, false)
const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' })
const rows = tape.bars.filter(([t]) => t >= tape.at - (spot.length - 1) * 60).map(([t,,,,close]) => [t, close])
assert.equal(spot.length, 391); assert.equal(slices.length, 27); assert.equal(rows.length, spot.length)
assert.ok(rows.every(([t, c], i) => c > 0 && spot[i][1] > 0 && hm.format(t * 1000) === spot[i][0] && (!i || rows[i - 1][0] + 60 === t)))
assert.ok(slices.every(([time, strikes], i) => time === spot[i * 15][0] && Object.values(strikes).length > 0 &&
  Object.values(strikes).every(row => row.length === 6 && row.every(Number.isFinite))))
// S_gex is the live surface. gexOf() returned the dated /gexday archive for this past session.
// No S_optx projection: its vol_ts does not date the individual max pain, Hau or premium fields.
const { generated_at, spot_ts, qo1, spot: quoteSpot } = s.S_tv
const at = Date.parse(generated_at) / 1000
assert.equal(s.S_tv.ticker, ticker); assert.equal(Date.parse(spot_ts) / 1000, tape.at)
assert.ok(at >= tape.at && at < tape.at + 60 && quoteSpot > 0 && typeof qo1 === 'string')
const options = { ticker, conversionCloses: { symbol: s.symbol, rows }, days: [{ date, surface: { slices, spot },
  snapshots: [{ at, spot: quoteSpot, qo1 }] }] }
writeFileSync(out, JSON.stringify({ version: 1, symbol: s.symbol, timeframe: '1m', sourceSha256, options }) + '\n', { flag: 'wx' })
