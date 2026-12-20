import type { AnalyticsPerformance } from '../../api/analytics'

export interface PointDatum { label: string; value: number }
export interface SplitPointDatum { label: string; profit: number; loss: number }
export interface SessionDatum { label: string; values: number[] }

interface OutcomeRow { label: string; value: string }
interface FrequencyDatum { title: string; average: string; labels: string[]; values: number[] }
export interface CalendarDatum {
  date: string
  trades: number
  wins: number
  losses: number
  breakeven: number
  pnl: number
  pnlPercent: number | null
  riskReward: number | null
}

export interface AnalyticsReportView {
  winRate: string
  totalTrades: number
  longTrades: number
  shortTrades: number
  breakevenTrades: number
  averageRr: string
  maxRr: string
  idealAverageRr: string
  maxIdealRr: string
  couldHaveProfitOrBe: number
  couldHaveMaxIdealRr: string
  rrCurves: { rr: number[]; ideal: number[]; missed: number[] }
  winnerRows: OutcomeRow[]
  loserRows: OutcomeRow[]
  buyWinRate: number
  sellWinRate: number
  performanceByTime: Record<'pnl' | 'rr' | 'profitPct' | 'winRate', PointDatum[] | SplitPointDatum[]>
  dayData: Array<{ label: string; profit: number; loss: number; winRate: number | null }>
  monthlyValues: string[]
  monthlyYear: number
  calendarInitialDate: string
  calendarEntries: CalendarDatum[]
  frequencyData: FrequencyDatum[]
}

function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.round((seconds % 3600) / 60)
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}

function percent(value: number, signed = false): string {
  const prefix = signed && value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(2)}%`
}

function calendarDateFormatter(timeZone: string) {
  const offset = /^UTC([+-])(\d{2}):(\d{2})$/.exec(timeZone)
  const shift = offset ? (offset[1] === '+' ? 1 : -1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000 : 0
  const format = new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone: offset ? 'UTC' : timeZone,
  })
  return (timestamp: string) => format.format(Date.parse(timestamp) + shift)
}

function buildCalendar(report: AnalyticsPerformance, timeZone: string): { initialDate: string; entries: CalendarDatum[] } {
  const calendarDateKey = calendarDateFormatter(timeZone)
  const rrByDate = new Map<string, number>()
  report.riskReward.series.actual.forEach((point) => {
    if (!point.closedAt) return
    const date = calendarDateKey(point.closedAt)
    rrByDate.set(date, (rrByDate.get(date) ?? 0) + point.rr)
  })
  const initialDate = report.calendar.at(-1)?.date ?? calendarDateKey(new Date().toISOString())
  return {
    initialDate,
    entries: report.calendar.map((item) => ({
      ...item,
      riskReward: rrByDate.get(item.date) ?? null,
    })),
  }
}

function latestMonthYear(report: AnalyticsPerformance): number {
  const years = report.byMonth.flatMap((item) => {
    const year = Number(item.month.slice(0, 4))
    return Number.isFinite(year) ? [year] : []
  })
  return years.length > 0 ? Math.max(...years) : new Date().getFullYear()
}

function monthValues(report: AnalyticsPerformance): string[] {
  const values = Array.from({ length: 12 }, () => '—')
  const years = report.byMonth.flatMap((item) => {
    const year = Number(item.month.slice(0, 4))
    return Number.isFinite(year) ? [year] : []
  })
  const year = years.length > 0 ? Math.max(...years) : new Date().getFullYear()
  report.byMonth.forEach((item) => {
    if (Number(item.month.slice(0, 4)) !== year) return
    const index = Number(item.month.slice(5, 7)) - 1
    if (index >= 0 && index < 12) values[index] = item.monthlyGainPercent === null ? '—' : percent(item.monthlyGainPercent, true)
  })
  return [...values, percent(report.overview.pnlPercent, true)]
}

export function toAnalyticsReportView(report: AnalyticsPerformance, timeZone = 'UTC'): AnalyticsReportView {
  const calendar = buildCalendar(report, timeZone)
  const frequencyWeekdays = report.frequency.byWeekday
  return {
    winRate: percent(report.overview.winRate),
    totalTrades: report.overview.totalTrades,
    longTrades: report.overview.longTrades,
    shortTrades: report.overview.shortTrades,
    breakevenTrades: report.overview.breakevenTrades,
    averageRr: report.riskReward.averageRr.toFixed(2),
    maxRr: report.riskReward.maxRr.toFixed(2),
    idealAverageRr: report.riskReward.idealAverageRr.toFixed(2),
    maxIdealRr: report.riskReward.maxIdealRr.toFixed(2),
    couldHaveProfitOrBe: report.riskReward.couldHaveProfitOrBreakeven,
    couldHaveMaxIdealRr: report.riskReward.couldHaveMaxIdealRr.toFixed(2),
    rrCurves: {
      rr: report.riskReward.series.actual.map((point) => point.rr),
      ideal: report.riskReward.series.ideal.map((point) => point.rr),
      missed: report.riskReward.series.missed.map((point) => point.rr),
    },
    winnerRows: [
      { label: 'Total winners', value: String(report.winners.total) }, { label: 'Best win', value: percent(report.winners.bestWinPercent) },
      { label: 'Average win', value: percent(report.winners.averageWinPercent) }, { label: 'Average duration', value: duration(report.winners.averageDurationSeconds) },
      { label: 'Max consecutive wins', value: String(report.winners.maxConsecutive) }, { label: 'Avg consecutive wins', value: report.winners.averageConsecutive.toFixed(2) },
    ],
    loserRows: [
      { label: 'Total losers', value: String(report.losers.total) }, { label: 'Worst loss', value: percent(report.losers.worstLossPercent) },
      { label: 'Average loss', value: percent(report.losers.averageLossPercent) }, { label: 'Average duration', value: duration(report.losers.averageDurationSeconds) },
      { label: 'Max consecutive losses', value: String(report.losers.maxConsecutive) }, { label: 'Avg consecutive losses', value: report.losers.averageConsecutive.toFixed(2) },
    ],
    buyWinRate: report.bySide.buy.winRate,
    sellWinRate: report.bySide.sell.winRate,
    performanceByTime: {
      pnl: report.byTime.pnl.map((item) => ({ label: `${item.hour}:00`, profit: item.profit, loss: item.loss })),
      rr: report.byTime.rr.map((item) => ({ label: `${item.hour}:00`, value: item.averageRr })),
      profitPct: report.byTime.profitPercent.map((item) => ({ label: `${item.hour}:00`, profit: Math.max(0, item.profitPercent), loss: Math.min(0, item.profitPercent) })),
      winRate: report.byTime.winRate.map((item) => ({ label: `${item.hour}:00`, value: item.winRate })),
    },
    dayData: report.byDay.map((item) => ({ label: item.day.slice(0, 3), profit: item.profit, loss: item.loss, winRate: item.totalTrades > 0 ? item.winRate : null })),
    monthlyValues: monthValues(report),
    monthlyYear: latestMonthYear(report),
    calendarInitialDate: calendar.initialDate,
    calendarEntries: calendar.entries,
    frequencyData: [
      { title: 'Trades / day', average: report.frequency.averageTradesPerDay.toFixed(2), labels: frequencyWeekdays.map((item) => item.day.slice(0, 2)), values: frequencyWeekdays.map((item) => item.averageTrades) },
      { title: 'Trades / week', average: report.frequency.averageTradesPerWeek.toFixed(2), labels: report.frequency.byWeek.map((_, index) => String(index + 1)), values: report.frequency.byWeek.map((item) => item.totalTrades) },
      { title: 'Trades / month', average: report.frequency.averageTradesPerMonth.toFixed(2), labels: report.frequency.byMonth.map((item) => item.month.slice(5, 7)), values: report.frequency.byMonth.map((item) => item.totalTrades) },
    ],
  }
}
