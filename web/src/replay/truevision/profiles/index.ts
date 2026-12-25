import type { IndicatorInputDescriptor, IndicatorRunResult } from '../../../api/types'
import { timeframeSeconds } from '../../timeframe'
import type { TVContext, TVStudy } from '../contract'
import { footprints, minutes, priceBars, sessionFromMinutes, snapshot } from './history'
import { descriptors, ids, readOptions } from './inputs'
import { coverageText, profileMath, sessionOptions } from './kernel.js'
import { plotLegendAt } from '../../plot-legend'

function notice(label: string): IndicatorRunResult {
  return { onMainPanel: true, plots: [], draws: [{ id: 1, kind: 'screenText', label, t0: 0, y0: 0,
    style: { screenAnchor: 'top-right', textAlign: 'right', fontSize: 11, textColor: '#9699a5' } }] }
}

function calculate(id: string, fields: IndicatorInputDescriptor[], ctx: TVContext): IndicatorRunResult {
  const empty: IndicatorRunResult = { onMainPanel: true, draws: [], plots: [] }
  if (!ctx.bars.length || !(ctx.tickSize > 0)) return empty
  const options = readOptions(id, fields, ctx.inputs), tick = ctx.tickSize, span = timeframeSeconds(ctx.timeframe)
  const last = ctx.bars[ctx.bars.length - 1], cut = Number(ctx.supplemental?.cursorTs ?? last.time)
  const sess = ctx.supplemental?.session === 'rth' ? 'rth' : 'eth'
  const through = Math.min(cut, last.time + span - 1)
  // Snapshot phiên cũng được tổng hợp từ footprint, không dùng lại khi so với nến.
  const measured = options.useFootprint !== false
  const S = snapshot(measured ? ctx.supplemental?.profileSnapshot : undefined, through, through)
  const fp = id === 'TV_TPO' || !measured ? undefined : footprints(ctx.supplemental?.footprintByTime, through)
  const list = priceBars(ctx), args = { options, tick, span, sess, fp, S }, math = profileMath(args)
  if (id === 'TV_DYN') {
    const values = math.dynamic(list)
    let gap = true
    for (let i = 0; i < values.length; i++) {
      const v = values[i]; if (v.poc == null) { gap = true; continue }
      for (const key of ['poc', 'vah', 'val']) if (typeof v[key] === 'number') {
        empty.plots.push({ key: key === 'poc' ? 'dPOC' : key === 'vah' ? 'dVAH' : 'dVAL', time: ctx.bars[i].time,
          value: v[key], color: key === 'poc' ? '#e05ad7' : '#9699a5', lineWidth: key === 'poc' ? 1.4 : 1, lineStyle: key === 'poc' ? 'solid' : 'dashed', breakBefore: gap })
      }
      gap = false
    }
    empty.plotLegend = { fields: [{key:'dPOC'}, {key:'dVAH'}, {key:'dVAL'}], precision: 2, note: coverageText(math.coverage(), false) }
    empty.legend = plotLegendAt(empty.plotLegend, empty.plots, last.time)
    return empty
  }
  const visible = options.range === 'visible' || options.period === 'visible'
  let prepared: unknown
  let legend: string | undefined
  if (id === 'TV_TPO') {
    S.ohlc = minutes(ctx, cut)
    if (!S.ohlc.length) return notice('Market Profile (TPO) needs historical 1-minute bars')
    if (Number(options.rowTicks) > 0) prepared = math.tpoSessions(options, tick * Number(options.rowTicks))
  } else if (id === 'TV_HVN') {
    if (!fp || !Object.values(fp).some(rows => rows.length)) return notice('HVN / LVN needs historical bid/ask footprint rows')
    const nodes = math.nodes(fp)
    prepared = nodes
    if (nodes.length) legend = `${nodes.filter(n => n.hvn).length} HVN · ${nodes.filter(n => !n.hvn).length} LVN`
  } else if (id.startsWith('TV_FE_')) {
    prepared = math.flowGroups(id, list)
    legend = coverageText(math.coverage())
  }
  else if (id.startsWith('TV_PANEL_')) {
    const step = options.rowMode === 'auto' ? tick : tick * Number(options.rowTicks)
    if (!visible) {
      const panel = math.panelProfile(id, options, list, step, { from: 0, to: list.length })
      prepared = panel
      legend = coverageText(panel.coverage)
    }
  } else {
    const { rth, step } = sessionOptions(options, tick, sess, id)
    const groups = visible ? [] : math.sessionGroups(id, list)
    const drawSession = rth ? 'rth' : 'eth'
    const profile = options.range === 'session' ? math.snapshotProfile(S[drawSession], step) : null
    const derived = options.range === 'session' && !profile ? sessionFromMinutes(ctx, fp, through, rth) : undefined
    const reconstructed = derived && math.snapshotProfile(derived, step)
    const source = derived && 'From loaded session bars · ' + derived.source
    prepared = { groups, snapshot: profile, reconstructed, source }
    if (options.range === 'session') {
      const g = groups.at(-1)
      if (g && 'merged' in g && g.merged) legend = 'Merged sessions · ' + coverageText(g.coverage)
      else if (profile) legend = 'Bid/ask session profile' + (options.dpoc && g ? ' · developing POC: ' + coverageText(g.coverage, false) : '')
      else if (source) legend = source
      else legend = g ? 'From loaded session bars · ' + coverageText(g.coverage) : 'No session bars available'
    } else legend = coverageText(groups.slice(-Number(options.sessionsMax)).reduce((mask, g) => mask | (g.coverage ?? math.coverage()), 0))
    if (visible) legend = fp ? 'Visible range · data source shown on chart' : 'Visible range · OHLCV estimate'
    if (id === 'TV_PROFILE') {
      // Legend statistics precede snapshot rounding and use the chart session, regardless of overlay settings.
      const chartDerived = !S[sess] && (drawSession === sess && derived ? derived : sessionFromMinutes(ctx, fp, through, sess === 'rth'))
      const chart = S[sess] ?? (chartDerived ? {profile: chartDerived.raw} : undefined)
      const stats = chart && (profile && drawSession === sess && step === tick && options.vaPct === 70
        ? profile : math.snapshotProfile(chart, tick, 70))
      if (stats) legend = [`POC ${stats.poc.toFixed(2)} · VA ${stats.val.toFixed(2)}–${stats.vah.toFixed(2)}`, legend].filter(Boolean).join(' · ')
    }
  }
  if (visible && id.startsWith('TV_PANEL_')) legend = fp ? 'Visible range · data source shown on chart' : 'Visible range · OHLCV estimate'
  const payload = { id, tick, sess, span, options, prepared, lastClose: last.closeTicks * tick,
    list: visible ? list : id === 'TV_FE_SWING' && options.zigzag ? list.map(({ timestamp, high, low }) => ({ timestamp, high, low })) : list.map(({ timestamp }) => ({ timestamp })),
    fp: visible ? fp : undefined, S: id === 'TV_TPO' && prepared == null ? { ohlc: S.ohlc } : {} }
  const tvLayer = id === 'TV_TPO' || id.startsWith('TV_PANEL_') ? 'above' : 'below'
  const gutter = id.startsWith('TV_PANEL_') ? { tvGutter: { side: options.side, width: Math.max(40, Number(options.width)) + 2 } } : {}
  return { onMainPanel: true, legend, draws: [{ id: 1, kind: 'screenText', t0: 0, y0: 0, style: { tvProfile: payload, tvLayer, ...gutter } }], plots: [] }
}

export const studies: TVStudy[] = ids.map(id => {
  const inputs = descriptors(id)
  return { id, inputs, onMainPanel: true, ...(id === 'TV_HVN' ? { requires: 'Historical bid/ask footprint rows (footprintByTime)' } : {}),
    run: ctx => calculate(id, inputs, ctx) }
})
