// Offline only. Evaluate the pinned archive's chart callbacks, never its page, fetchers or timers.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export function nativeStudyOracle(archive, snapshot, list, lv, wallTime, intermarket = {}) {
  const manifest = readFileSync(join(archive, 'MANIFEST.json'))
  assert.equal(sha(manifest), '9fa4aaab5a144c9f2db9d610f4007edd06f2c597207465b64bbde608be1d2d07')
  const { assets } = JSON.parse(manifest), files = new Map(), regs = {}
  const span = (file, from = 1, to) => {
    if (!files.has(file)) {
      const path = `source/${file}.js`, bytes = readFileSync(join(archive, path))
      assert.equal(sha(bytes), assets[path].sha256, path); files.set(file, bytes.toString().split(/\r?\n/))
    }
    return files.get(file).slice(from - 1, to).join('\n')
  }
  const env = vm.createContext({ regs, S: snapshot, list, LV: lv, sess: 'eth', BT: { k: 'm', n: 1 }, tf: 1,
    replay: { on: true, t: list.at(-1).timestamp / 1000 }, PLAN: {}, CS: {}, light: false, chartTz: 'America/New_York',
    COL: { amber: '#f5c542', up: '#22ab94', down: '#f23645' }, devicePixelRatio: 1, wallTime,
    performance: { now: () => 0 },
    plotCheck() {}, plotLegend() {}, stripW: () => 0, panelLayout() {}, smtFetch() {}, erFetch() {},
    klinecharts: { registerIndicator(i) { regs[i.name] = i } }, intermarket,
  }, { codeGeneration: { strings: false, wasm: false } })
  const run = code => vm.runInContext(code, env, { timeout: 10000 })
  const a = (f,t) => span('app',f,t), q = (f,t) => span('qt',f,t)
  run(['Date.now = () => wallTime;', a(29,36),a(70,98),a(224,224),a(272,292),a(307,311),a(383,412),
    span('studies',1,156), span('atas'),span('deep',1,63),span('deep',419,648),span('deep',862,892),
    span('ixr',7,18), q(6,68),q(81,157),q(197,203),q(214,306),q(309,309),q(319,390),q(402,411),
    span('orderflow2'),span('ofplan',6,218),span('ofplan',239,239),span('ofplan',308),
    span('vprofile'),span('flowedge'),span('panel',6,70),span('panel',132),a(857,857),
    'const optsOf = id => OPT_DEFAULTS[id]; smtPeer.rows=intermarket.es||[]; erVix.rows=intermarket.vix||[]; erVix.days=intermarket.vixDays||[];',
  ].join('\n'))
  return (id, surface) => {
    Object.assign(env,{ id, surface, chart:{getDataList:()=>list,convertToPixel:({value})=>({y:surface.y(value)})},
      document:{getElementById:()=>({clientHeight:surface.height})}, panelCanvas:{style:{},getContext:()=>surface.ctx} })
    if (id === 'TV_DYN') return run('regs[id].calc(list)').flatMap((r,i)=>Object.entries(r).map(([k,v])=>['point',list[i].timestamp/1000,k,v]))
    run('panelCv[id] = panelCanvas; regs[id].draw({ctx:surface.ctx,bounding:surface,xAxis:{convertToPixel:surface.pixel},yAxis:{convertToPixel:surface.y,convertFromPixel:surface.priceAtY},kLineDataList:list,barSpace:{bar:surface.barSpacing},visibleRange:{from:surface.from,to:list.length}})')
    return surface.events
  }
}
