import { measure, type Row } from './metrics'
import { posterior, type Prior } from './risk-inference'
import { dayStarts, simulatePaths, type Scenario, type Simulation } from './risk-paths'

type Input = { rows: Row[] } & ({ kind: 'posterior'; settings: Prior } | { kind: 'paths'; settings: Scenario })

function paths(rows: Row[], settings: Scenario) {
  const days = dayStarts(rows).length
  const simulations: Simulation[] = [simulatePaths(rows, settings, 'Trade shuffle')]
  if (days > 1) simulations.push(simulatePaths(rows, settings, 'Day bootstrap'))
  if (days > settings.block && settings.block > 1) simulations.push(simulatePaths(rows, settings, 'Block bootstrap'))
  const observed = measure(rows)
  const stressed = settings.extra ? measure(rows, settings.extra) : null
  return { kind: 'paths' as const, settings, simulations, days, observed, stressed }
}

function calculate(input: Input) {
  if (input.kind === 'paths') return paths(input.rows, input.settings)
  const result = posterior(input.rows, input.settings)
  return { kind: input.kind, settings: input.settings, result, observed: measure(input.rows.filter(row => row.rMultiple !== null)) }
}
export type RiskOutput = ReturnType<typeof calculate> | { kind: 'error'; message: string }
export type RiskInput = Input

self.onmessage = ({ data }: MessageEvent<Input>) => {
  try {
    self.postMessage(calculate(data))
  } catch (error) {
    self.postMessage({ kind: 'error', message: String(error) })
  }
}
