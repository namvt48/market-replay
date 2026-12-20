import type { IVSnapshot } from './archive'
import type { OptionPayload } from './payload'

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' })
export function wallLegend(d: IVSnapshot | null | undefined, expiry: number, eod: boolean): string {
  if (!d) return 'no data'
  const e = d.exps[Math.min(expiry, d.exps.length - 1)]
  return e ? `${d.ticker} ${e.exp} · ATM ${e.atm ?? '–'}% · ±1σ ${e.walls['-1']}–${e.walls['1']} · ${eod ? 'EOD ' : ''}${d.date.slice(5)} ${d.ts} NY` : 'no data'
}

export function optionLegend(p: OptionPayload): string | undefined {
  switch (p.id) {
    case 'TV_LEVELS': return p.quote?.spot ? `${p.ticker} spot ${p.quote.spot.toFixed(2)}` : undefined
    case 'TV_GREEKS':
    case 'TV_PXGAMMA': {
      const at = p.slices?.at(-1)?.[0]
      if (at === undefined) return 'no data'
      const metric = p.id === 'TV_PXGAMMA' ? String(p.opts.metric).toUpperCase() :
        ['gex', 'dex', 'vex', 'cex'].filter(k => p.opts[k]).map(k => k.toUpperCase()).join(' · ') || 'none picked'
      return `${metric} · ${p.ticker} ${p.date} ${clock.format(at * 1000)} NY`
    }
    case 'TV_IVWALL': return p.opts.mode === 'eod' ? undefined : wallLegend(p.iv, Number(p.opts.expiry), false)
    case 'TV_SMILEBOX': return p.smile ? `${p.ticker} ${p.smile.date.slice(5)} ${p.smile.ts} NY · vs the 09:31 open` : 'no data'
    case 'TV_SMILE': {
      const d = p.smile, e = d?.exps[Math.min(Number(p.opts.expiry), d.exps.length - 1)]
      return d && e ? `${d.ticker} ${e.exp} · ${e.dte ? `${e.dte}d` : '0DTE'} · ${d.ts} NY` : 'no data'
    }
  }
}
