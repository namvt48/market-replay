// Catalog notes from recheck-2337 and parity-final-4sl4rJ. Not a feed gate or a runtime error.
const partialLegend = 'Partial match · legend differs'
const partialStyle = 'Partial match · drawing style differs'
const tape = 'Unverified · trade histories differ'
const options = 'Unverified · no comparable options snapshot'
const lateOptions = 'Unverified · options snapshot timing differs'
const causal = 'Replay-safe difference · excludes future data'
const unverified = 'Unverified · insufficient comparable output'

export const trueVisionReview: Readonly<Partial<Record<string, string>>> = {
  DC_ADR: partialLegend, DC_PIVOT: partialLegend, DC_UA: partialLegend,
  TV_REACT: partialLegend, TV_VWAP: partialLegend,
  TV_BIG: 'Partial match · replay-day and clock-day counts differ',
  TV_BIG3: 'Partial match · replay-day and clock-day counts differ',
  DC_CDCANDLE: 'Partial match · older candle wicks differ',
  TV_FE_RANGE: partialStyle, TV_FE_SWING: partialStyle, TV_TPO: partialStyle,
  TV_SSMT: 'Partial match · signals verified, drawing unconfirmed',
  DC_MSTAT: tape, DC_SOTI: tape, TV_TAPE: tape,
  TV_ATRAIN: options, TV_IVWALL: options, TV_LEVELS: options, TV_SMILE: options, TV_SMILEBOX: options,
  TV_HAU: lateOptions, TV_OPTLV: lateOptions, TV_PREMSTRIKE: lateOptions,
  TV_HVN: causal, TV_PLAN: causal, TV_IRWP: causal,
  TV_EFFAT: unverified, TV_PANEL_DP: unverified, TV_PANEL_DP2: unverified,
  TV_PANEL_VP: unverified, TV_PANEL_VP2: unverified,
}
