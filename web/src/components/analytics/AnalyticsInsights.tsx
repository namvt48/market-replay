import { useMemo, useState } from 'react'
import type { AnalyticsSource } from '../../api/analytics'
import type { AnalyticsReportView, CalendarDatum, SplitPointDatum } from './analytics-view-model'
import { EvidenceButton, resultTone, signedDollars as money } from './TradeEvidence'

interface InsightItem {
  id: string
  tone: 'profit' | 'loss' | 'active'
  title: string
  detail: string
}

export function AnalyticsInsightStrip({ report }: { report: AnalyticsReportView }) {
  const [selectedDay, setSelectedDay] = useState<string | null>(null)

  const insights = useMemo<InsightItem[]>(() => {
    const items: InsightItem[] = []
    const hourly = report.performanceByTime.pnl as SplitPointDatum[]
    if (hourly.length > 0) {
      const scored = hourly.map((slot) => ({ label: slot.label, net: slot.profit - Math.abs(slot.loss) }))
      const best = [...scored].sort((a, b) => b.net - a.net)[0]
      const worst = [...scored].sort((a, b) => a.net - b.net)[0]
      if (best && best.net > 0) {
        items.push({
          id: 'best-hour',
          tone: 'profit',
          title: `Highest net P&L at ${best.label}`,
          detail: `Net ${money.format(best.net)} during this entry window.`,
        })
      }
      if (worst && worst.net < 0) {
        items.push({
          id: 'worst-hour',
          tone: 'loss',
          title: `Lowest net P&L at ${worst.label}`,
          detail: `Net ${money.format(worst.net)} during this entry window.`,
        })
      }
    }

    if (report.longTrades >= 3 && report.shortTrades >= 3) {
      const diff = Math.abs(report.buyWinRate - report.sellWinRate)
      if (diff >= 10) {
        const stronger = report.buyWinRate > report.sellWinRate ? 'Longs' : 'Shorts'
        const hi = Math.max(report.buyWinRate, report.sellWinRate).toFixed(0)
        const lo = Math.min(report.buyWinRate, report.sellWinRate).toFixed(0)
        items.push({
          id: 'side-asymmetry',
          tone: 'active',
          title: `${stronger} outperform by ${diff.toFixed(0)} pp in win rate`,
          detail: `${stronger} hit ${hi}% win rate vs ${lo}% on the opposite side.`,
        })
      }
    }

    if (report.dayData.length > 0 && items.length < 3) {
      const bestDay = [...report.dayData]
        .map((d) => ({ label: d.label, net: d.profit - Math.abs(d.loss) }))
        .sort((a, b) => b.net - a.net)[0]
      if (bestDay && bestDay.net > 0) {
        items.push({
          id: 'best-day',
          tone: 'profit',
          title: `Strongest weekday: ${bestDay.label}`,
          detail: `Contributed ${money.format(bestDay.net)} net P&L.`,
        })
      }
    }
    return items.slice(0, 3)
  }, [report])

  const activeDay: CalendarDatum | null = useMemo(
    () => (selectedDay ? report.calendarEntries.find((e) => e.date === selectedDay) ?? null : null),
    [report.calendarEntries, selectedDay],
  )

  if (insights.length === 0 && report.calendarEntries.length === 0) return null

  return <section aria-label="Actionable insights and day filter" className="border-y border-line">
    {insights.length > 0 && <div className="flex flex-wrap gap-x-8 gap-y-2 py-3">
      {insights.map(item => <div key={item.id} className="flex-1 basis-60">
        <p className={'text-ui-body font-medium ' + (item.tone === 'profit' ? 'text-profit-bright' : item.tone === 'loss' ? 'text-loss-bright' : 'text-ink')}>{item.title}</p>
        <p className="mt-1 text-ui-table text-muted">{item.detail}</p>
      </div>)}
    </div>}
    {report.calendarEntries.length > 1 && <div className="flex flex-wrap items-center gap-3 border-t border-line py-2 text-ui-table">
      <label className="flex min-w-0 flex-wrap items-center gap-2 text-muted">Daily breakdown
        <select className="field-input max-w-full" value={selectedDay ?? ''} onChange={event => setSelectedDay(event.target.value || null)}>
          <option value="">{report.calendarEntries.length} active days</option>
          {report.calendarEntries.map(entry => <option key={entry.date} value={entry.date}>{entry.date} · {money.format(entry.pnl)}</option>)}
        </select>
      </label>
      {activeDay && <>
        <EvidenceButton label={'Closed on ' + activeDay.date} group={{ date: activeDay.date, expected: activeDay.trades }} className={resultTone(activeDay.pnl)}>{money.format(activeDay.pnl)}</EvidenceButton>
        <span>{activeDay.trades} trades · {activeDay.wins}W / {activeDay.losses}L</span>
        <span>Win rate {activeDay.trades ? Math.round(activeDay.wins / activeDay.trades * 100) + '%' : '—'}</span>
        <span>Total R {activeDay.riskReward === null ? '—' : activeDay.riskReward.toFixed(2) + 'R'}</span>
        <button type="button" className="secondary-button" onClick={() => setSelectedDay(null)}>Clear filter</button>
      </>}
    </div>}
  </section>
}

export function ModeComparisonStrip({
  groupedSources,
}: {
  groupedSources: {
    sessions: AnalyticsSource[]
    evaluations: AnalyticsSource[]
    live: AnalyticsSource[]
  }
}) {
  const buckets = [
    { label: 'Replay sessions', items: groupedSources.sessions },
    { label: 'Evaluations', items: groupedSources.evaluations },
    { label: 'Live accounts', items: groupedSources.live },
  ]
  const totalSources = buckets.reduce((sum, b) => sum + b.items.length, 0)
  if (totalSources === 0) return null

  return <section aria-label="Replay vs Eval vs Live comparison" className="analytics-stats mb-5">
    {buckets.map(({ label, items }) => {
      const trades = items.reduce((sum, source) => sum + source.tradeCount, 0)
      const active = items.filter(source => ['active', 'running', 'funded'].includes(source.status)).length
      return <div key={label} className="p-4">
        <p className="text-ui-table text-muted">{label}</p>
        <p className="my-1 text-ui-table"><span className="text-ui-kpi font-semibold">{trades}</span> trades</p>
        <p className="text-ui-meta text-muted">{items.length} sources · {active} active</p>
      </div>
    })}
  </section>
}
