import type { ChartBarTicks, IndicatorInputValue, IndicatorRunResult } from '../../../api/types'
import { timeframeSeconds } from '../../timeframe'
import type { TVContext, TVStudy } from '../contract'
import { defaults, fields, type StudyID } from './settings'
import { calculateRange } from './state.js'

function hex(value: {r: number; g: number; b: number; a: number}): string {
  const byte = (n: number) => Math.round(n).toString(16).padStart(2, '0')
  return '#' + byte(value.r) + byte(value.g) + byte(value.b) + (value.a === 1 ? '' : byte(value.a * 255))
}

function options(id: StudyID, inputs: TVContext['inputs']): Record<string, string | number | boolean> {
  const o: Record<string, string | number | boolean> = { ...defaults[id] }
  for (const field of fields[id]) {
    const v: IndicatorInputValue | undefined = inputs[field.key]
    if (v === undefined) continue
    let selected: string | number | boolean
    if (field.kind === 'color') {
      if (typeof v === 'object' && v !== null) selected = hex(v)
      else if (typeof v === 'string' && /^(?:#[\da-f]{6}(?:[\da-f]{2})?)?$/i.test(v)) selected = v
      else continue
    } else if (field.options) {
      if (!field.options.includes(String(v))) continue
      selected = typeof o[field.key] === 'number' ? Number(v) : String(v)
    } else if (field.kind === 'bool') {
      if (typeof v !== 'boolean') continue
      selected = v
    } else if (field.kind === 'int' || field.kind === 'float') {
      if (typeof v !== 'number' || !Number.isFinite(v) || (field.kind === 'int' && !Number.isInteger(v))) continue
      if ((field.min !== undefined && v < field.min) || (field.max !== undefined && v > field.max)) continue
      selected = v
    } else {
      if (typeof v !== 'string') continue
      selected = v
    }
    o[field.key] = selected
  }
  return o
}

function notice(text: string): IndicatorRunResult {
  return { onMainPanel: true, plots: [], draws: [{ id: 1, kind: 'screenText', t0: 0, y0: 0, label: text,
    style: { screenAnchor: 'top-right', textAlign: 'right', fontSize: 11, textColor: '#868c97' } }] }
}

function minuteHistory(ctx: TVContext): readonly ChartBarTicks[] | undefined {
  const supplied = ctx.supplemental?.minuteBars
  return Array.isArray(supplied) ? supplied : ctx.timeframe === '1m' ? ctx.bars : undefined
}

function fmtPrice(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value.toFixed(2)
}

function rangeLegend(id: StudyID, calculated: { state: unknown }): string | undefined {
  if (id === 'IXR_CBMOR' && Array.isArray(calculated.state)) {
    const latest = calculated.state.at(-1) as { base?: number } | undefined
    const base = latest?.base
    if (typeof base !== 'number' || !Number.isFinite(base)) return 'Waiting for 00:00 NY'
    const r1Up = (base * 1.004375).toFixed(2)
    const r1Dn = (base * 0.995625).toFixed(2)
    return `Base ${base.toFixed(2)} · +R1 ${r1Up} · -R1 ${r1Dn}`
  }
  if (id === 'IXR_GBR69') {
    const g = calculated.state as {
      rh?: number; rl?: number; bEnd?: number | null; poc?: number | null; nOpen?: number | null
    } | null
    if (!g || typeof g.rh !== 'number' || typeof g.rl !== 'number') return 'Waiting for 06:00 NY'
    const eq = ((g.rh + g.rl) / 2).toFixed(2)
    if (g.bEnd == null) return `Base H ${g.rh.toFixed(2)} · L ${g.rl.toFixed(2)}`
    const parts: string[] = []
    if (g.nOpen == null) parts.push('Pre-09:30 NY')
    else parts.push(`Open ${g.nOpen.toFixed(2)}`)
    parts.push(`EQ ${eq}`)
    const poc = fmtPrice(g.poc)
    if (poc) parts.push(`POC ${poc}`)
    return parts.join(' · ')
  }
  return undefined
}

function run(id: StudyID, ctx: TVContext): IndicatorRunResult {
  const empty: IndicatorRunResult = { onMainPanel: true, draws: [], plots: [] }
  if (!ctx.bars.length || !(ctx.tickSize > 0)) return empty
  const o = options(id, ctx.inputs)
  if (id === 'TV_DTT' && ctx.timeframe !== '1m') return notice('DTT: on 1-minute charts only')
  if (id === 'IXR_TIMEWIN' && timeframeSeconds(ctx.timeframe) > Number(o.maxTf) * 60) return notice(`Time Windows: shown on ${o.maxTf}-minute charts or lower`)
  const minutes = minuteHistory(ctx)
  if (['IXR_CBMOR', 'IXR_GBR69', 'IXR_SDR69'].includes(id) && !minutes?.length) return notice('Requires historical ETH 1-minute bars')
  const calculated = calculateRange(id, o, ctx, minutes)
  if (id === 'IXR_NWOG' && Array.isArray(calculated.state) && !calculated.state.length) return notice('NWOG: needs a week change in the day history from the server')
  const payload = { id, o, tick: ctx.tickSize, symbol: ctx.symbol, times: ctx.bars.map(b => b.time), ...calculated }
  const legend = rangeLegend(id, calculated)
  return { onMainPanel: true, plots: [], ...(legend ? { legend } : {}), draws: [{ id: 1, kind: 'screenText', t0: 0, y0: 0, style: { tvRange: payload } }] }
}

export const studies: TVStudy[] = (Object.keys(defaults) as StudyID[]).map(id => ({
  id, inputs: fields[id], onMainPanel: true, run: ctx => run(id, ctx),
}))
