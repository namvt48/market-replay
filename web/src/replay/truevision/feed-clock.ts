/** Separate instrument: NQTV is the captured TrueVision NQ minute series, not an NQ contract alias. */
export const referenceSymbol = 'NQTV'
export const feedSymbol = (symbol: string): string => symbol === referenceSymbol ? 'NQ' : symbol
export const requiredFeed = (id: string, symbol: string, base?: string): string | undefined =>
  base ?? (symbol === referenceSymbol && id === 'TV_SSMT' ? 'recorded ES peer bars' : undefined)

/** A minute-only reference cursor admits its entire recorded bar. A 5s master never does. */
export const feedCutoff = (symbol: string, cursor: number, fine: boolean): number =>
  symbol === referenceSymbol && !fine && cursor > 0 ? cursor - cursor % 60 + 59 : cursor
