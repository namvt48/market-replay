import { nyMinute } from './technical/clock.js'

export function futuresSessionOpen(at: number) {
  const { m, wd } = nyMinute(at)
  if (wd === 6 || (wd === 0 && m < 1080) || (wd === 5 && m >= 1020) || (m >= 1020 && m < 1080)) return
  return at - at % 60 - (m + 360) % 1440 * 60
}

/** Separate instrument: NQTV is the captured TrueVision NQ minute series, not an NQ contract alias. */
export const referenceSymbol = 'NQTV'
export const feedSymbol = (symbol: string): string => symbol === referenceSymbol ? 'NQ' : symbol
export const requiredFeed = (id: string, symbol: string, base?: string): string | undefined =>
  base ?? (symbol === referenceSymbol && id === 'TV_SSMT' ? 'recorded ES peer bars' : undefined)

/** Nguồn chỉ có M1 cho phép dùng trọn nến. Clock 5s vẫn giữ đúng thời điểm đang phát. */
export const feedCutoff = (symbol: string, cursor: number, fine: boolean, trtrade = false): number =>
  (symbol === referenceSymbol || trtrade) && !fine && cursor > 0 ? cursor - cursor % 60 + 59 : cursor
