// Run from web/: CHROME_BIN=/path/to/chromium node verify-indicator-surface.mjs
// Uses a new headless browser and a loopback-only fixture. No replay server or user workspace.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const server = await createServer({
  root, configFile: false, appType: 'custom', logLevel: 'error', server: { host: '127.0.0.1', port: 0 },
  optimizeDeps: { entries: [], include: ['lightweight-charts', 'lightweight-charts-drawing', 'zod'] },
})
server.middlewares.use('/surface', (_req, res) => {
  res.setHeader('Content-Type', 'text/html')
  res.end('<!doctype html><html><body style="margin:0"><div id="chart" style="width:800px;height:550px;position:relative"></div></body></html>')
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true })
  const page = await browser.newPage({ viewport: { width: 820, height: 570 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/surface`)
  const observations = await page.evaluate(async () => {
    const { LwcAdapter } = await import('/src/replay/lwc-adapter.ts')
    const adapter = new LwcAdapter()
    await adapter.init(document.querySelector('#chart'), { symbol: 'TEST', tickSize: .25, priceDecimals: 2 }, '1m')
    const bars = Array.from({ length: 80 }, (_, i) => ({
      time: 1700000000 + i * 60, open: 100, close: 100.25, high: 101, low: 99, volume: 20,
    }))
    adapter.setHistory(bars)
    const colors = { overlay: [207, 25, 174], histogram: [216, 211, 25], strike: [46, 185, 236],
      firstProfile: [216, 30, 216], secondProfile: [236, 93, 14] }
    const { studies } = await import('/src/replay/truevision/profiles/index.ts')
    const ctx = { symbol: 'TEST', timeframe: '1m', tickSize: .25, dailyBars: [],
      bars: bars.map(b => ({ time: b.time, openTicks: 400, highTicks: 404, lowTicks: 396, closeTicks: 401, volume: b.volume })) }
    const panels = ['TV_PANEL_VP', 'TV_PANEL_VP2'].map((id, i) => ({ indicatorId: id,
      ...studies.find(s => s.id === id).run({ ...ctx, inputs: { width: 90, rowTicks: 1, values: false,
        pocColor: i ? '#ec5d0e' : '#d81ed8', period: 'visible', vaLines: false } }) }))
    const options = { indicatorId: 'call-wall', plots: [], draws: [{ id: 1, kind: 'screenText', t0: 0, y0: 0,
      style: { tvOptions: { kind: 'tv-options-v1', id: 'TV_OPTLV', opts: { cw: true, cwColor: '#2eb9ec', width: 3 },
        symbol: 'QQQ', ticker: 'QQQ', ratio: 1, strip: 0, tick: .25, ohlc: [],
        list: bars.map(b => ({ timestamp: b.time * 1000, close: b.close })), pack: { levels: { call_wall: 100 } },
      } } }] }
    const result = {
      indicatorId: 'window', onMainPanel: false, paneHeight: 100, paneRange: { min: 98, max: 102 }, plots: [],
      draws: [{ id: 1, kind: 'screenText', t0: 0, y0: 0, style: { tvRange: {
        id: 'IXR_TIMEWIN', times: bars.map(b => b.time), o: { lineColor: '#cf19ae', lineWidth: 3, textSize: 12 },
        state: [{ i0: 26, i1: 51, top: 100.5, off: 0, txt: '09:30-10:00' }],
      } } }],
    }
    const histogram = { indicatorId: 'vol', onMainPanel: false, paneHeight: 75, draws: [],
      plots: bars.map(b => ({ time: b.time, key: 'vol', value: 4, kind: 'histogram', color: '#d8d319' })) }
    async function frame(results) {
      adapter.setIndicators(results)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const ranges = {}
      for (const [name, rgb] of Object.entries(colors)) {
        let count = 0, top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity
        for (const canvas of document.querySelectorAll('#chart canvas')) {
          const rect = canvas.getBoundingClientRect()
          if (!canvas.width || !canvas.height || !rect.height) continue
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] !== rgb[0] || pixels[i + 1] !== rgb[1] || pixels[i + 2] !== rgb[2] || pixels[i + 3] < 240) continue
            const y = rect.top + Math.floor(i / 4 / canvas.width) * rect.height / canvas.height
            const x = rect.left + ((i / 4) % canvas.width) * rect.width / canvas.width
            left = Math.min(left, x); right = Math.max(right, x)
            top = Math.min(top, y); bottom = Math.max(bottom, y); count++
          }
        }
        ranges[name] = count ? { count, top, bottom, left, right } : null
      }
      return ranges
    }
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const heights = () => adapter.chart.panes().map(pane => pane.getHTMLElement().getBoundingClientRect().height)
    async function toggleLayout() {
      adapter.setIndicators([])
      await settle()
      adapter.chart.panes()[1].setHeight(89) // manually sized volume
      await settle()
      const initial = heights(), cycles = []
      for (let i = 0; i < 4; i++) {
        adapter.setIndicators([histogram]); await settle()
        const one = heights()
        adapter.setIndicators([histogram, result]); await settle()
        const stacked = heights()
        adapter.setIndicators([histogram]); await settle()
        const back = heights()
        adapter.setIndicators([]); await settle()
        cycles.push({ one, stacked, back, removed: heights() })
      }
      adapter.setIndicators([histogram]); await settle()
      const [, volumePane, studyPane] = adapter.chart.panes()
      const drag = volumePane.getStretchFactor() * 0.2
      volumePane.setStretchFactor(volumePane.getStretchFactor() - drag)
      studyPane.setStretchFactor(studyPane.getStretchFactor() + drag)
      await settle()
      const dragged = heights()
      adapter.setIndicators([histogram, result]); await settle()
      const addedAfterDrag = heights()
      adapter.setIndicators([histogram]); await settle()
      const removedAfterDrag = heights()
      const smile = { ...result, paneHeight: 320 }
      adapter.setIndicators([smile]); await settle()
      const valid = heights()
      adapter.setIndicators([{ indicatorId: smile.indicatorId, onMainPanel: false, plots: [], draws: [], legend: 'No feed at this cursor' }]); await settle()
      const missing = heights()
      adapter.invalidateIndicatorData(); adapter.setIndicators([smile]); await settle()
      const rewound = heights()
      adapter.setIndicators([smile, { ...histogram, paneHeight: 300 }]); await settle()
      const compressed = heights()
      adapter.setIndicators([smile]); await settle()
      return { initial, cycles, dragged, addedAfterDrag, removedAfterDrag, valid, missing, rewound, compressed, expanded: heights() }
    }
    async function rewindLayout() {
      adapter.setIndicators([result, histogram])
      await settle()
      // Change the actual LWC split proportions as if the user dragged separators.
      // Read the rendered boxes; no expected height depends on the fixture viewport.
      const panes = adapter.chart.panes()
      panes[1].setStretchFactor(panes[1].getStretchFactor() * 1.3)
      panes[2].setStretchFactor(panes[2].getStretchFactor() * 0.8)
      await settle()
      const before = heights()
      adapter.applyAppearance({ ...adapter.appearance, showGrid: !adapter.appearance.showGrid })
      await settle()
      const restyled = heights()
      adapter.invalidateIndicatorData()
      adapter.setHistory(bars.slice(0, 40), { preserveViewport: true })
      await settle()
      const pending = heights()
      const earlier = { ...histogram, plots: histogram.plots.slice(0, 40) }
      const range = result.draws[0].style.tvRange
      const earlierWindow = { ...result, draws: [{ ...result.draws[0], style: { tvRange: {
        ...range, times: range.times.slice(0, 40), state: [{ ...range.state[0], i1: 39 }],
      } } }] }
      adapter.setIndicators([earlierWindow, earlier])
      await settle()
      const previous = heights()
      adapter.setHistory(bars, { preserveViewport: true })
      adapter.setIndicators([result, histogram])
      await settle()
      const next = heights()
      adapter.invalidateIndicatorData()
      adapter.setIndicators([{ ...result, draws: [] }, { ...histogram, plots: [] }])
      await settle()
      return { before, restyled, pending, previous, next, warmup: heights() }
    }
    try {
      const sub = await frame([result, histogram])
      const main = await frame([{ ...result, onMainPanel: true }, histogram])
      const strips = await frame([options, ...panels])
      const cleared = await frame([])
      return { sub, main, strips, cleared, layout: await rewindLayout(), toggles: await toggleLayout() }
    } finally { adapter.destroy() }
  })
  const { sub, main, strips, cleared } = observations
  assert.deepEqual(errors, [])
  assert.ok(sub.overlay?.count > 100 && sub.histogram?.count > 100, JSON.stringify(sub))
  assert.ok(sub.histogram.top > sub.overlay.bottom, 'Each indicator must paint only in its own pane')
  assert.ok(main.overlay?.count > 100 && main.overlay.bottom < sub.overlay.top, 'Overlay did not move to price pane')
  assert.ok(main.histogram?.count > 100, 'Removing a preceding pane lost the histogram')
  assert.ok(strips.strike?.right - strips.strike?.left > 400, 'Option strike should span the chart')
  assert.ok(strips.secondProfile?.right < strips.firstProfile?.left, 'Price-aligned profile columns must not overlap')
  assert.ok(strips.firstProfile?.count > 50 && strips.secondProfile?.count > 50, 'Both profile POCs must be visible')
  assert.ok(Object.values(cleared).every(v => v === null), 'Removed graphics must disappear')
  const { before, ...after } = observations.layout
  assert.equal(before.length, 4, 'Expected price, volume and two study panes')
  for (const [stage, heights] of Object.entries(after)) assert.deepEqual(heights, before, `User layout changed at ${stage}`)
  const { initial, cycles, valid, missing, rewound, compressed, expanded } = observations.toggles
  for (const { one, stacked, back, removed } of cycles) {
    assert.equal(one[1], initial[1], 'Opening a pane redistributed manual volume height')
    assert.deepEqual(stacked.slice(1, 3), one.slice(1), 'Opening a sibling redistributed older panes')
    assert.deepEqual(back, one, 'Removing one study failed to return its height to price')
    assert.deepEqual(removed, initial, 'Removing all studies failed to restore price and volume')
  }
  const { dragged, addedAfterDrag, removedAfterDrag } = observations.toggles
  assert.deepEqual(addedAfterDrag.slice(1, 3), dragged.slice(1), 'Adding a sibling reset the manually dragged split')
  assert.deepEqual(removedAfterDrag, dragged, 'Removing a sibling reset the manually dragged split')
  assert.deepEqual(missing, valid, 'Missing feed changed pane height')
  assert.deepEqual(rewound, valid, 'Rewinding missing feed changed pane height')
  assert.ok(compressed[2] < valid[2], 'Oversubscribed panes should shrink to fit')
  assert.deepEqual(expanded, valid, 'Removing a crowded pane failed to restore the others')
  console.log(JSON.stringify(observations))
} finally {
  try { await browser?.close() } finally { await server.close() }
}
