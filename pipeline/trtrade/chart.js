// Chỉ chạy trên tab Workspace riêng của collector. Không đọc cookie hoặc tài khoản.
async ({ feed, days }) => {
  if (location.origin !== 'https://trtrade1.xyz' || location.pathname !== '/workspace') {
    return location.pathname === '/login' ? 'login' : 'waiting'
  }
  const frames = [...document.querySelectorAll('iframe')]
    .filter(f => f.contentDocument?.title === 'TrueVision Orderflow')
  const source = frames.find(f => f.contentWindow.eval('typeof S !== "undefined" && S?.ohlc?.length'))
  if (!source) return 'waiting'
  if (!feed) return 'ready'
  const w = source.contentWindow
  const markets = ['cme|NQ', 'cme|ES', 'etf|QQQ']
  const streaming = days?.stream === true
  const limit = 64 * 1024 * 1024

  async function request() {
    const {ticker, date, minute, before} = days
    let path, params
    if (feed === 'tickhist' && markets.slice(0, 2).includes(days.feed) && /^\d{1,10}(\.\d+)?$/.test(before)) {
      path = '/tickhist'
      params = {feed: days.feed, before}
    } else if (ticker === 'QQQ' && ['dark', 'drift'].includes(feed)) {
      path = '/uwapi'
      params = {kind: feed, sym: ticker, day: date}
    } else if (['QQQ', 'SPY'].includes(ticker) && ['gexday', 'smile', 'ivwalls', 'premium'].includes(feed)) {
      path = '/tvapi/' + (feed === 'premium' ? 'flows' : feed)
      params = {ticker}
      if (date && feed !== 'premium') params.date = date
      if (minute && ['smile', 'ivwalls'].includes(feed)) params.minute = minute
    } else return 'identity'
    const res = await fetch(path + '?' + new URLSearchParams(params), {
      mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(feed === 'tickhist' ? 55000 : 15000),
    })
    if ([401, 403, 429].includes(res.status)) return 'http-' + res.status
    if (res.status !== 200) return JSON.stringify({http: res.status})
    const text = await res.text()
    if (text.length > limit) return 'oversize'
    const j = JSON.parse(text)
    if (feed === 'tickhist') {
      if (j.symbol !== days.feed.split('|')[1] || !Array.isArray(j.ticks)) return 'identity'
      return JSON.stringify({symbol: j.symbol, ticks: j.ticks})
    }
    if (feed === 'dark' || feed === 'drift') {
      if (j.sym !== ticker || j.kind !== feed || j.day !== date) return 'identity'
      const numeric = rows => rows.map(row => row.map(x => typeof x === 'number' ? x : null))
      return JSON.stringify({sym: j.sym, kind: feed, day: date, px: j.px,
        ...(feed === 'dark' ? {prints: numeric(j.prints)} : {ticks: numeric(j.ticks)})})
    }
    if (j.ticker !== ticker || (date && feed !== 'premium' && j.date !== date)) return 'identity'
    const fields = {gexday: ['slices', 'spot'], premium: ['profile', 'tape', 'delta', 'premium'],
      smile: ['ts', 'spot', 'exps', 'hv20'], ivwalls: ['ts', 'spot', 'exps', 'hv20']}
    return JSON.stringify(Object.fromEntries(['ticker', 'date', ...fields[feed]].map(k => [k, j[k]])))
  }
  if (!markets.includes(feed)) return request()
  const range = streaming ? days.range : days
  if (![0, 2, 365].includes(range)) return 'invalid'
  const key = Symbol.for('market-replay.collector.v1')
  const streams = streaming ? (w[key] ??= new Map()) : new Map()
  const previous = streams.get(feed)
  if (previous) return previous.read()

  const unchanged = new Map()
  function project(m) {
    const {tick, ohlc, bars, big, tv, gex, ticks, heat} = m
    const snapshots = {big, ticks, heat}
    if (tv?.qo1) {
      const {ticker, spot, spot_ts, generated_at, qo1} = tv
      snapshots.levels = {ticker, spot, spot_ts, generated_at, qo1}
    }
    if (gex?.slices?.length) {
      const {ticker, date, slices} = gex
      snapshots.gex = {ticker, date, slices}
    }
    const flow = (bars || []).filter(b => b.lv && Object.keys(b.lv).length).map(b => [b.t, b.lv])
    const archives = {}
    for (const [kind, value] of Object.entries(snapshots)) {
      if (!value || (Array.isArray(value) && !value.length)) continue
      const text = JSON.stringify(value)
      // GEX và Levels có thể lặp nguyên surface trong nhiều bản tin liên tiếp.
      if (!Array.isArray(value)) {
        if (m.full === false && unchanged.get(kind) === text) continue
        unchanged.set(kind, text)
      }
      archives[kind] = text
    }
    return JSON.stringify({feed, tick, ohlc, flow, archives, full: m.full !== false,
      firstPrint: ticks?.[0]?.[0], tickFrom: m.tickFrom, tickN: m.tickN, observed: Math.floor(Date.now()/1000)})
  }
  return new Promise(resolve => {
    const ws = new w.WebSocket('wss://trtrade1.xyz/ws?days=' + range + '&feed=' + encodeURIComponent(feed))
    let ready = false, error, size = 0, last = Date.now()
    const queue = []
    function stop(reason) {
      clearTimeout(timer)
      ws.onmessage = ws.onclose = ws.onerror = null
      ws.close()
      error = reason
      if (!ready) resolve(reason)
    }
    function read() {
      if (!error && Date.now() - last > 90000) stop('stale')
      if (!queue.length && error) return error
      const batch = []
      let count = 0
      while (queue.length && count < 4 * 1024 * 1024) {
        const item = queue.shift()
        count += item.length
        batch.push(item)
      }
      size -= count
      return '{"frames":[' + batch.join(',') + ']}'
    }
    const timer = setTimeout(() => stop('timeout'), 30000)
    ws.onclose = ws.onerror = () => stop('disconnected')
    ws.onmessage = event => {
      try {
        if (typeof event.data !== 'string' || event.data.length > limit) return stop('oversize')
        const m = JSON.parse(event.data)
        if (!Array.isArray(m.ohlc) || (!ready && m.full === false)) return
        if (m.feed !== feed) return stop('identity')
        const text = project(m)
        last = Date.now()
        if (!ready) {
          clearTimeout(timer)
          ready = true
          if (streaming) streams.set(feed, {read})
          else stop('finished')
          resolve(text)
        } else if (queue.length >= 4096 || (size += text.length) > limit) stop('overflow')
        else queue.push(text)
      } catch { stop('invalid') }
    }
  })
}
