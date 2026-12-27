const byPrice = (a, b) => a[0] - b[0]

function invalid(index, field) {
  throw new RangeError(`TradingKB row ${index}: invalid ${field}`)
}

function sourceContract(rows, required) {
  if (!Array.isArray(rows)) throw new TypeError('Expected an array of TradingKB rows')
  if (!rows.length) return
  const contract = rows[0]?.contract
  if (contract === undefined && !required) return
  if (typeof contract !== 'string' || !/^NQ[HMUZ]\d{2}$/.test(contract)) invalid(0, 'NQ contract')
  return contract
}

function timestamp(row, index, contract) {
  const ms = row?.ts instanceof Date ? row.ts.getTime() : NaN
  if (!(ms > 0)) invalid(index, 'ts')
  if (row.contract !== contract) invalid(index, 'contract change')
  return ms
}

function priceTicks(price, index) {
  if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(price * 4)) invalid(index, 'NQ price')
  return price * 4
}

function integer(value, index, field, min) {
  const n = typeof value === 'bigint' ? Number(value) : value
  if (!Number.isSafeInteger(n) || n < min) invalid(index, field)
  return n
}

// Một nguồn, một hợp đồng. Không suy side từ BBO, không gộp các print trùng ts.
// time là đầu phút; bên phát replay chỉ được công bố khi đã đóng phút và có đủ dữ liệu.
export function tickMinutes(rows, buySide) {
  if (buySide !== 1 && buySide !== -1) throw new RangeError('Expected buySide = 1 or -1')
  const contract = sourceContract(rows, false)
  const sequenced = rows[0]?.sequence !== undefined
  const bars = [], levels = new Map()
  let bar, lastMs = 0, lastSequence = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], ms = timestamp(row, i, contract)
    if (ms < lastMs) invalid(i, 'ts order')
    if ((row.sequence !== undefined) !== sequenced) invalid(i, 'sequence presence')
    if (sequenced) {
      const sequence = integer(row.sequence, i, 'sequence', 0)
      if (ms === lastMs && sequence < lastSequence) invalid(i, 'sequence order')
      lastSequence = sequence
    }
    lastMs = ms
    const ticks = priceTicks(row.price, i), size = integer(row.size, i, 'size', 1)
    const side = integer(row.side, i, 'side', -1)
    if (side !== 1 && side !== -1) invalid(i, 'side')
    const time = Math.floor(ms / 60_000) * 60
    if (time !== bar?.time) {
      if (bar) bar.levels.sort(byPrice)
      levels.clear()
      bar = { time, openTicks: ticks, highTicks: ticks, lowTicks: ticks, closeTicks: ticks, volume: 0, delta: 0, levels: [] }
      bars.push(bar)
    }
    if (!Number.isSafeInteger(bar.volume + size)) invalid(i, 'minute volume')
    bar.highTicks = Math.max(bar.highTicks, ticks)
    bar.lowTicks = Math.min(bar.lowTicks, ticks)
    bar.closeTicks = ticks
    bar.volume += size
    bar.delta += side === buySide ? size : -size
    let level = levels.get(ticks)
    if (!level) {
      level = [row.price, 0, 0]
      levels.set(ticks, level)
      bar.levels.push(level)
    }
    level[side === buySide ? 2 : 1] += size
  }
  if (bar) bar.levels.sort(byPrice)
  return bars
}

function depth(row, index, side) {
  const levels = []
  for (let n = 1; n <= 10; n++) {
    const price = row[`${side}_px_${n}`]
    priceTicks(price, index)
    const size = integer(row[`${side}_sz_${n}`], index, 'book size', 1)
    if (n > 1) {
      const previous = levels[n - 2][0]
      if (side === 'bid' ? price >= previous : price <= previous) invalid(index, `${side} order`)
    }
    levels.push([price, size])
  }
  return levels
}

// DS-0079 là ảnh chụp sổ lệnh từng giây; không điền khoảng trống hoặc sắp lại sổ.
export function top10(rows) {
  const contract = sourceContract(rows, true)
  const heat = []
  let lastMs = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], ms = timestamp(row, i, contract)
    if (ms % 1000 !== 0 || ms <= lastMs) invalid(i, 'snapshot ts')
    const bids = depth(row, i, 'bid'), asks = depth(row, i, 'ask')
    if (bids[0][0] >= asks[0][0]) invalid(i, 'locked or crossed book')
    heat.push([ms / 1000, bids, asks])
    lastMs = ms
  }
  return heat
}
