import type { IVSnapshot } from './archive'
import type { OptionPayload } from './payload'

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' })
export function wallLegend(d: IVSnapshot | null | undefined, expiry: number, eod: boolean): string {
  if (!d) return 'no data'
  const e = d.exps[Math.min(expiry, d.exps.length - 1)]
  const fmt = (v?: number) => v == null ? '–' : Number(v.toFixed(2))
  return e ? `${d.ticker} ${e.exp} · ATM ${fmt(e.atm)}% · ±1σ ${fmt(e.walls['-1'])}–${fmt(e.walls['1'])} · ${eod ? 'EOD ' : ''}${d.date.slice(5)} ${d.ts} NY` : 'no data'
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
    case 'TV_SMILEBOX': {
      const d = p.smile
      if (!d) return 'no data'
      const exp = d.exps[Math.min(Number(p.opts.expiry), d.exps.length - 1)]?.exp
      const compare = p.opts.compare && p.reference?.exps.some(e => e.exp === exp)
      return `${p.ticker} ${d.date.slice(5)} ${d.ts} NY${compare ? ' · vs the 09:31 open' : ''}`
    }
    case 'TV_SMILE': {
      const d = p.smile, e = d?.exps[Math.min(Number(p.opts.expiry), d.exps.length - 1)]
      return d && e ? `${d.ticker} ${e.exp} · ${e.dte ? `${e.dte}d` : '0DTE'} · ${d.ts} NY` : 'no data'
    }
  }
}
