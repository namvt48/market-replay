import type { IndicatorDrawIntent } from '../api/types'
import type { IndicatorRenderResult } from './chart-adapter'

// Change presentation only; never mutate a worker result shared by two panes,
// or clone the underlying history. Calendar painters carry their own time axis.
function blindDraw(draw: IndicatorDrawIntent): IndicatorDrawIntent | null {
  const style = draw.style
  if (style.tvTopPane) return null
  if (draw.label && /\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})\b/.test(draw.label)) return null
  if (draw.kind !== 'screenText') return draw
  const { tvLevels, tvRange, tvTechnical, tvOptions } = style
  if (tvLevels && typeof tvLevels === 'object' && 'id' in tvLevels) {
    switch (tvLevels.id) {
      case 'TV_QT': case 'TV_CLS': case 'TV_CLSNY': return null
      case 'TV_PLAN': case 'TV_OFPLAN': {
        // Week names and order-flow targets include literal month/day labels.
        const o = 'o' in tvLevels && typeof tvLevels.o === 'object' ? tvLevels.o : null
        return { ...draw, style: { ...style, tvLevels: { ...tvLevels, o: { ...o, lines: false, labels: false } }, tvHover: false } }
      }
    }
  }
  if (tvRange && typeof tvRange === 'object' && 'id' in tvRange && tvRange.id === 'IXR_NWOG') {
    const o = 'o' in tvRange && typeof tvRange.o === 'object' ? tvRange.o : null
    return { ...draw, style: { ...style, tvRange: { ...tvRange, o: { ...o, labels: false } } } }
  }
  if (tvTechnical && typeof tvTechnical === 'object' && 'type' in tvTechnical && tvTechnical.type === 'IRWP') {
    const o = 'o' in tvTechnical && typeof tvTechnical.o === 'object' ? tvTechnical.o : null
    const options = { ...o, wmSymbol: false, interval: false, dow: false }
    return { ...draw, style: { ...style, tvTechnical: { ...tvTechnical, o: options } } }
  }
  if (tvOptions && typeof tvOptions === 'object' && 'id' in tvOptions) {
    switch (tvOptions.id) {
      // These two painters always print expiries, even with labels disabled.
      case 'TV_ATRAIN': case 'TV_SMILE': return null
      case 'TV_GEXHEAT': case 'TV_GREEKS': case 'TV_PXGAMMA': case 'TV_IVWALL': case 'TV_OPTLV': {
        const o = 'opts' in tvOptions && typeof tvOptions.opts === 'object' ? tvOptions.opts : null
        const opts = { ...o, stamp: false, dayTag: false, tags: false, labels: false }
        return { ...draw, style: { ...style, tvOptions: { ...tvOptions, date: '', opts }, tvViewportNote: false } }
      }
    }
  }
  return draw
}

export function blindIndicators(results: IndicatorRenderResult[]): IndicatorRenderResult[] {
  let filtered: IndicatorRenderResult[] | undefined
  for (let i = 0; i < results.length; i++) {
    const result = results[i]
    const draws = result.draws
    let projected: IndicatorDrawIntent[] | undefined
    for (let j = 0; j < draws.length; j++) {
      const safe = blindDraw(draws[j])
      if (safe !== draws[j]) projected ??= draws.slice(0, j)
      if (safe) projected?.push(safe)
    }
    if (!projected) filtered?.push(result)
    else {
      filtered ??= results.slice(0, i)
      if (projected.length || result.plots.length) filtered.push({ ...result, draws: projected })
    }
  }
  return filtered ?? results
}
