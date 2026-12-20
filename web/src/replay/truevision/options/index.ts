import type { TVContext, TVStudy } from '../contract'
import { archiveFor } from './archive'
import { descriptors, readSettings } from './settings'
import { makePayload } from './payload'
import { optionLegend } from './legend'
import { paneIDs, runPane } from './timelines'

const needs: Record<string, string> = {
  TV_LEVELS: 'dated ETF qo1 levels and contemporaneous spot',
  TV_GEXHEAT: 'historical ETF exposure surface by strike', TV_GREEKS: 'historical ETF Greek exposures by strike',
  TV_PXGAMMA: 'historical ETF gamma surface', TV_IVWALL: 'dated ETF IV walls by expiry', TV_ATRAIN: 'prior-close ETF IV walls and optional HV20',
  TV_SMILE: 'dated ETF strike/IV quotes by expiry', TV_SMILEBOX: 'dated ETF strike/IV quotes by expiry',
  TV_HAU: 'dated Hau exposure pack', TV_OPTLV: 'dated gamma wall and max-pain pack', TV_GEXLV: 'historical ETF gamma snapshots',
  TV_PREMSTRIKE: 'dated call/put premium by strike', TV_NETGEX: 'dated ETF exposure timeline or tape plus exposure surface',
  TV_PREMFLOW: 'dated cumulative ETF call/put premium', TV_NETDRIFT: 'dated cumulative ETF call/put premium',
  TV_DARKPOOL: 'historical ETF dark-pool prints and minute prices', TV_UWDRIFT: 'historical signed option premiums by minute',
  TV_UWFLOW: 'historical signed option premiums by minute',
}
export const studies: TVStudy[] = Object.entries(needs).map(([id, requires]) => {
  const onMainPanel = !paneIDs.has(id) && id !== 'TV_SMILE'
  const paneHeight = id === 'TV_SMILE' ? 320 : undefined
  return { id, onMainPanel, paneHeight, requires, inputs: descriptors(id), run(ctx: TVContext) {
    const archive = archiveFor(ctx.supplemental?.options, ctx.symbol)
    const cursor = ctx.supplemental?.cursorTs ?? ctx.bars.at(-1)?.time
    if (!archive || !ctx.bars.length || typeof cursor !== 'number' || !Number.isFinite(cursor) || ctx.tickSize <= 0) return { draws: [], plots: [], onMainPanel }
    const opts = readSettings(id, ctx.inputs)
    if (paneIDs.has(id)) {
      const closed = ctx.supplemental?.optionMinuteThrough
      return runPane(id, ctx, opts, archive, typeof closed === 'number' ? Math.min(cursor, closed) : cursor)
    }
    const payload = makePayload(id, ctx, opts, archive, cursor)
    return { onMainPanel, legend: payload ? optionLegend(payload) : undefined, paneHeight, plots: [], draws: payload
      ? [{ id: 1, kind: 'screenText', t0: 0, y0: 0, style: { tvOptions: payload, tvHover: id === 'TV_DARKPOOL',
        tvViewportNote: id === 'TV_DARKPOOL' || id === 'TV_ATRAIN' || (id === 'TV_IVWALL' && opts.mode === 'eod'),
        ...(payload.strip > 0 && id !== 'TV_OPTLV' ? {tvGutter: {side:'right', width:payload.strip}} : {}),
        ...(id === 'TV_LEVELS' && opts.labels && opts.place === 'last' ? { tvRightMarginPx: Number(opts.gap) + 220 } : {}),
        tvLayer: ['TV_PXGAMMA','TV_GEXHEAT','TV_GREEKS','TV_ATRAIN','TV_IVWALL'].includes(id) ? 'below' : 'above' } }] : [] }
  } }
})
