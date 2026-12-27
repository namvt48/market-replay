export const tone = (v: number | null): string => !v ? '' : v < 0 ? 'text-loss-bright' : 'text-profit-bright'
const labels = new Map(Object.entries({
  side: 'Direction', alignmentH1: 'H1 alignment', alignmentM15: 'M15 alignment', alignmentM5: 'M5 alignment',
  trendH1: 'H1 trend', trendM15: 'M15 trend', trendM5: 'M5 trend', opening: 'Opening gap',
  vwap: 'VWAP', vix: 'VIX', vwapDistanceATR: 'VWAP distance · ATR', atrTicks: 'ATR · ticks',
  query: 'Notes, tags or setup', from: 'Entry from', through: 'Through', stress: 'Extra ¢ / side / contract',
}))
export function featureLabel(key: string): string {
  return labels.get(key) ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase())
}
export const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function filterDescription(key: string, value: string) {
  const label = key === 'weekday' ? 'Weekday · UTC' : key === 'hour' ? 'Hour · UTC' : featureLabel(key)
  const display = key === 'weekday' ? weekdays[Number(value)] : value
  return label + ': ' + display
}

export function conditionLabel(terms: [string, string][]): string {
  return terms.map(([k,v]) => {
    if (k === 'side') return v === 'long' ? 'Long' : v === 'short' ? 'Short' : v
    if (k === 'session' || k === 'weekday' || k === 'setup') return v
    if (k === 'vwap') return v + ' VWAP'
    if (k.startsWith('trend')) return k.slice(5) + ' ' + v.toLowerCase()
    if (k.startsWith('alignment')) return k.slice(9) + ' · ' + v.toLowerCase()
    if (v === 'Yes' || v === 'No') return v === 'Yes' ? featureLabel(k) : 'No ' + featureLabel(k).toLowerCase()
    return featureLabel(k) + ': ' + v
  }).join(' · ') || 'All trades'
}
