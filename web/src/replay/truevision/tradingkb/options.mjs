const nyClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit',
})
const epoch = value => value instanceof Date ? value.getTime() / 1000 : NaN
const positive = value => Number.isFinite(value) && value > 0
const contract = row => row?.root === 'QQQ' && (row.right === 'C' || row.right === 'P') && positive(row.strike)

function validQuote(row) {
  return positive(row.underlying_price) && positive(row.bid) && Number.isFinite(row.ask) && row.ask >= row.bid
    && positive(row.iv) && Number.isFinite(row.iv * 100) && Number.isFinite(row.iv_error) && Math.abs(row.iv_error) <= 1
}

function collectSlots(greeks) {
  const slots = new Map()
  for (const row of greeks) {
    const time = epoch(row?.ts)
    if (time % 300 !== 0 || !contract(row) || !validQuote(row)) continue
    // Phiên 09:30–16:00 New York luôn cùng ngày UTC; expiration là nhãn ngày ở 00:00Z.
    const day = epoch(row.expiration)
    if (day !== Math.floor(time / 86400) * 86400) continue
    if (!slots.has(time)) {
      const clock = nyClock.format(row.ts), weekday = row.ts.getUTCDay()
      const inSession = weekday > 0 && weekday < 6 && clock >= '09:30' && clock <= '16:00'
      // Giả định phiên thường kết thúc lúc 16:00 NY; không kéo dài 0DTE sau đáo hạn.
      const hoursLeft = 16 - Number(clock.slice(0, 2)) - Number(clock.slice(3)) / 60
      slots.set(time, inSession ? { day, time, hoursLeft, spot: row.underlying_price, strikes: new Map() } : null)
    }
    const slot = slots.get(time)
    if (!slot) continue
    if (row.underlying_price !== slot.spot) {
      slots.set(time, null)
      continue
    }
    const { strike, right, iv, gamma } = row
    let pair = slot.strikes.get(strike)
    if (!pair) slot.strikes.set(strike, pair = {})
    const prior = pair[right]
    // Bản sao không tăng vị thế. Nếu trùng khóa nhưng lệch giá trị, bỏ riêng đại lượng đó.
    if (!prior) pair[right] = { iv, gamma }
    else {
      if (prior.iv !== iv) prior.iv = null
      if (prior.gamma !== gamma) prior.gamma = null
    }
  }
  return slots
}

function indexInterest(oi, days) {
  for (const row of oi) {
    const day = epoch(row?.date), strikes = days.get(day)
    if (!strikes || !contract(row) || day !== epoch(row.expiration)) continue
    const at = epoch(row.published_ts)
    if (!Number.isFinite(at) || at < day || at >= day + 86400) continue
    const size = typeof row.open_interest === 'bigint' ? Number(row.open_interest) : row.open_interest
    const value = Number.isSafeInteger(size) && size >= 0 ? size : null
    let pair = strikes.get(row.strike)
    if (!pair) strikes.set(row.strike, pair = { C: [], P: [] })
    pair[row.right].push({ at, value })
  }
  // Sắp một lần mỗi ngày; vẫn xét thời điểm công bố riêng cho từng chân ở từng slot.
  for (const [day, strikes] of days) days.set(day, [...strikes].sort(([a], [b]) => a - b))
}

function asOf(releases, time) {
  let latest = -Infinity, size = null
  for (const { at, value } of releases) {
    if (at > time || at < latest) continue
    // Không quay về OI cũ nếu bản công bố mới nhất mâu thuẫn hoặc hỏng.
    size = at === latest && value !== size ? null : value
    latest = at
  }
  return size
}

function exposure(quote, size, spot) {
  if (!Number.isFinite(quote.gamma) || quote.gamma < 0) return null
  // Triệu USD cho biến động 1%: hệ số hợp đồng QQQ 100 × 0,01 = 1.
  const value = quote.gamma * size * spot * spot / 1e6
  return Number.isFinite(value) ? value : null
}

function ivWalls(pts, spot, rootT) {
  // Nội suy IV% trên hai strike OTM kẹp spot; tại đúng strike dùng call như Smile.
  const i = pts.findIndex(([k]) => k >= spot)
  const [lo, left] = pts[i - 1], [hi, right] = pts[i]
  const atm = hi === spot ? right : left + (right - left) * ((spot - lo) / (hi - lo))
  const width = atm / 100 * rootT
  const up = spot * Math.exp(width), down = spot * Math.exp(-width)
  const high = spot * Math.exp(2 * width), low = spot * Math.exp(-2 * width)
  return Number.isFinite(high) && high > up && up > spot && spot > down && down > low && low > 0
    ? [atm, up, down, high, low] : null
}

function normalCDF(x, density) {
  // Khai triển tích phân chuẩn quanh 0. Ở đuôi dùng phân số liên tục của tỷ số Mills
  // để tính trực tiếp xác suất nhỏ, tránh phép trừ hai số gần bằng nhau.
  const a = Math.abs(x)
  if (a >= 4) {
    let fraction = 0
    for (let n = 24; n > 0; n--) fraction = n / (a + fraction)
    const tail = density / (a + fraction)
    return x < 0 ? tail : 1 - tail
  }
  let term = x, sum = x
  for (let n = 3; n <= 101; n += 2) {
    term *= x * x / n
    if (sum + term === sum) break
    sum += term
  }
  return .5 + density * sum
}

// Black–Scholes châu Âu r = q = 0, ACT/365. Hai chân đều long, không suy ra vị thế dealer.
// Vanna = ∂Δ/∂σ, charm = −∂Δ/∂T. Dùng IV riêng, không gán đơn vị cho Greek của nguồn.
function modelLeg(logSK, sigma, rootT, isPut) {
  const width = sigma * rootT
  const d1 = logSK / width + width / 2, d2 = d1 - width
  const density = Math.exp(-.5 * d1 * d1) / Math.sqrt(2 * Math.PI)
  const delta = isPut ? -normalCDF(-d1, density) : normalCDF(d1, density)
  return { delta, slope: density * d2 }
}

const finiteOrNull = value => Number.isFinite(value) ? value : null
function modelGreeks(spot, strike, rootT, hoursLeft, callIV, putIV, callOI, putOI) {
  const logSK = Math.log(spot / strike)
  const c = modelLeg(logSK, callIV, rootT, false), p = modelLeg(logSK, putIV, rootT, true)
  // Triệu USD: DEX theo delta có dấu; VEX cho +1 điểm % IV; CEX tức thời mỗi giờ trôi qua.
  const scale = 100 * spot / 1e6
  const dex = scale * (callOI * c.delta + putOI * p.delta)
  const vex = -.01 * scale * (callOI * c.slope / callIV + putOI * p.slope / putIV)
  const cex = scale * (callOI * c.slope + putOI * p.slope) / (2 * hoursLeft)
  return [strike, finiteOrNull(vex), finiteOrNull(cex), finiteOrNull(dex)]
}

function snapshot({ time, spot, strikes, hoursLeft }, interest) {
  const pts = []
  for (const strike of [...strikes.keys()].sort((a, b) => a - b)) {
    const { C, P } = strikes.get(strike)
    const iv = (strike < spot ? P : C)?.iv
    if (iv && Math.abs(strike / spot - 1) <= .0300000001) pts.push([strike, iv * 100])
  }
  if (pts.length < 7 || pts[0][0] >= spot || pts.at(-1)[0] <= spot || pts.length > 2048) return null
  const rootT = Math.sqrt(hoursLeft / (365 * 24))
  const iv = hoursLeft > 0 ? ivWalls(pts, spot, rootT) : null
  const oi = [], gamma = [], greeks = []
  // OI dùng cả chuỗi công bố, kể cả strike không có quote. Exposure cần đủ cả hai phía.
  for (const [strike, releases] of interest) {
    const callOI = asOf(releases.C, time), putOI = asOf(releases.P, time)
    if (callOI === null && putOI === null) continue
    oi.push([strike, callOI, putOI])
    if (callOI === null || putOI === null || !(callOI || putOI)) continue
    const pair = strikes.get(strike)
    if (!pair?.C?.iv || !pair.P?.iv) continue
    const call = exposure(pair.C, callOI, spot), put = exposure(pair.P, putOI, spot)
    if (call !== null && put !== null && (call || put)) gamma.push([strike, call - put, call, put])
    if (hoursLeft > 0) greeks.push(modelGreeks(spot, strike, rootT, hoursLeft, pair.C.iv, pair.P.iv, callOI, putOI))
  }
  return { time, spot, pts, gamma, extra: { oi, iv, greeks } }
}

export function optionMinutes(greeks, oi = []) {
  if (!Array.isArray(greeks) || !Array.isArray(oi)) throw new TypeError('Cần mảng Greeks và OI của QQQ')
  const slots = collectSlots(greeks), days = new Map(), minutes = []
  for (const slot of slots.values()) {
    if (slot && !days.has(slot.day)) days.set(slot.day, new Map())
  }
  if (days.size && oi.length) indexInterest(oi, days)
  for (const slot of slots.values()) {
    if (!slot) continue
    const minute = snapshot(slot, days.get(slot.day))
    if (minute) minutes.push(minute)
  }
  return minutes.sort((a, b) => a.time - b.time)
}
