import { createContext } from 'react'
import { fixed, type Range } from './dashboard-math'
import type { Unit } from './dashboard-layout'

interface Link {
  cursor: number | null
  move: (time: number | null) => void
  select: (range: Range) => void
}
export const TimeLink = createContext<Link | null>(null)

export function axisLabel(value: number, unit: Unit) {
  const v = unit === 'USD' ? value / 100 : value
  return Math.abs(v) >= 10000 ? v.toExponential(1) : v && Math.abs(v) < .01 ? v.toPrecision(1) : fixed(v, 2)
}
