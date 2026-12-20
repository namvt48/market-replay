import type { Batch, Experiment, HistoryTrade, Opportunity, Phase } from './records'

export type Row = HistoryTrade & { phase: Phase; plan?: Opportunity; title: string; kind: Batch['session']['kind'] }
export type WindowStats = ReturnType<typeof measure>

// Plans arrive in update order, not necessarily cursor order. Store the minimum
// available cursor in each subtree to take the latest eligible unused plan in
// O(log n), even when a long run of plans belongs to future bars.
function planQueue(plans: Opportunity[]) {
  let size = 1
  while (size < plans.length) size *= 2
  const cursors = new Float64Array(size * 2).fill(Infinity)
  const ordered = plans.every((p, i) => !i || p.updatedAt >= plans[i - 1].updatedAt)
  plans.forEach((plan, i) => { cursors[size + i] = plan.cursorTs })
  const update = (i: number) => { cursors[i] = Math.min(cursors[2 * i], cursors[2 * i + 1]) }
  for (let i = size - 1; i > 0; i--) update(i)
  return (trade: HistoryTrade, seen: Set<string>) => {
    const cutoff = trade.rewoundAt ? trade.rewoundAt * 1000 + 999 : Infinity
    function take(i: number, start: number, width: number): Opportunity | undefined {
      if (cursors[i] >= trade.entryTs || (ordered && plans[start].updatedAt > cutoff)) return
      if (width === 1) {
        const plan = plans[start]
        if (plan.updatedAt > cutoff) return
        cursors[i] = Infinity
        return seen.has(plan.id) ? undefined : plan
      }
      const plan = take(2 * i + 1, start + width / 2, width / 2) ?? take(2 * i, start, width / 2)
      update(i)
      return plan
    }
    return take(1, 0, size)
  }
}

// One decision can explain several scale-outs, never a later independent trade.
// A rewound order does not donate its plan to the replacement order.
export function journalRows(batches: Batch[], plans: Opportunity[], phase: Phase, prior: boolean) {
  const selected: Row[] = []
  const queues = new Map<string, Opportunity[]>()
  for (const plan of plans) {
    if (plan.disposition !== 'Planned') continue
    const key = plan.sessionId + ':' + plan.symbol + ':' + plan.side
    const queue = queues.get(key)
    if (queue) queue.push(plan)
    else queues.set(key, [plan])
  }
  for (const { session, trades, rewound } of batches) {
    const available = new Map<string, ReturnType<typeof planQueue>>()
    const linked = new Map<string, Opportunity>()
    const seen = new Set<string>()
    if (!queues.size) {
      for (const trade of prior ? rewound : trades) selected.push({ ...trade, phase, title: session.name || session.symbol, kind: session.kind })
      continue
    }
    for (const trade of rewound.length ? [...rewound, ...trades] : trades) {
      const key = session.id + ':' + trade.symbol + ':' + trade.side
      const position = key + ':' + trade.entryTs + ':' + (trade.rewoundAt ?? 'active')
      let plan = linked.get(position)
      const queue = queues.get(key)
      if (!plan && queue) {
        let take = available.get(key)
        if (!take) {
          take = planQueue(queue)
          available.set(key, take)
        }
        plan = take(trade, seen)
        if (plan) { linked.set(position, plan); seen.add(plan.id) }
      }
      if (prior === !!trade.rewoundAt) selected.push({ ...trade, phase, plan, title: session.name || session.symbol, kind: session.kind })
    }
  }
  return selected.sort((a, b) => a.exitTs - b.exitTs)
}

export function measure(rows: Row[], extraCents = 0) {
  let net = 0, peak = 0, drawdown = 0, wins = 0, gross = 0, loss = 0, fees = 0, eligible = 0, rTotal = 0, ambiguous = 0
  const days = new Map<number, number>()
  const rDays = new Map<number, { sum: number; count: number }>()
  for (const row of rows) {
    const day = Math.floor(row.exitTs / 86400)
    const pnl = row.realizedCents - extraCents * row.qty * 2
    days.set(day, (days.get(day) ?? 0) + pnl)
    net += pnl
    fees += row.feesCents + extraCents * row.qty * 2
    peak = Math.max(peak, net)
    drawdown = Math.max(drawdown, peak - net)
    if (pnl > 0) { wins++; gross += pnl } else loss -= pnl
    if (row.ambiguous) ambiguous++
    if (row.rMultiple === null) continue
    const risk = row.initialRiskCents ?? (row.rMultiple ? row.realizedCents / row.rMultiple : 0)
    if (extraCents && !(risk > 0)) continue
    const r = extraCents ? pnl / risk : row.rMultiple
    eligible++
    rTotal += r
    const block = rDays.get(day) ?? { sum: 0, count: 0 }
    rDays.set(day, { sum: block.sum + r, count: block.count + 1 })
  }
  return { net, fees, drawdown, days: days.size, eligible, ambiguous, count: rows.length, rDays: rDays.size,
    win: rows.length ? wins / rows.length : null, pf: loss ? gross / loss : null,
    mean: eligible ? rTotal / eligible : null, interval: blockInterval([...rDays.values()]), ...dailyRisk([...days.values()]) }
}

// Ratios use realized USD per active UTC date, no annualization, MAR = 0.
export function dailyRisk(values: number[]) {
  const n = values.length
  const mean = n ? values.reduce((a, b) => a + b, 0) / n : 0
  const sd = n > 1 ? Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0
  const downside = n > 1 ? Math.sqrt(values.reduce((a, v) => a + Math.min(0, v) ** 2, 0) / n) : 0
  const tail = values.sort((a, b) => a - b).slice(0, Math.ceil(n * 0.05))
  return { sharpe: sd ? mean / sd : null, sortino: downside ? mean / downside : null,
    var95: n >= 20 ? -tail[tail.length - 1] : null,
    cvar95: n >= 20 ? -tail.reduce((a, v) => a + v, 0) / tail.length : null }
}

function blockInterval(days: { sum: number; count: number }[]) {
  if (days.length < 2) return null
  let seed = 20250816
  const samples = new Float64Array(2000)
  for (let i = 0; i < samples.length; i++) {
    let total = 0, count = 0
    for (let j = 0; j < days.length; j++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const block = days[Math.floor(seed * days.length / 4294967296)]
      total += block.sum
      count += block.count
    }
    samples[i] = total / count
  }
  samples.sort()
  return [samples[100], samples[1899]] as const
}

export function screen(study: Experiment, phase: Phase, batches: Batch[], result: WindowStats, filtered: boolean, overlap: boolean) {
  if (filtered) return 'Exploratory slice · not a validation result'
  if (phase === 'Discovery') return 'Discovery · no independent validation'
  if (overlap) return 'Phase overlap · not independent'
  if (batches.some((b) => b.changed || b.session.rewound || b.rewound.length)) return 'Contaminated · rewind, mixed feed or missing cost pin'
  if (batches.some((b) => b.session.status !== 'stopped')) return 'Open cohort · finish every session first'
  if (!result.interval || result.mean === null || result.rDays < study.minDays || result.eligible !== result.count) return 'Insufficient days or missing R'
  if (result.mean <= study.minR || result.drawdown > study.maxDrawdownCents) return 'Failed · expectancy or drawdown missed the rule'
  if (result.interval[0] <= study.minR || result.ambiguous) return 'Inconclusive · uncertainty or ambiguous fills'
  return phase + ' thresholds passed · confirm on independent data'
}
