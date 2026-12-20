import { bootstrap, deflate, describe, validate, type Settings } from './testing-inference'
import { prepareMatrix, type TestingSource } from './testing-matrix'
import { crossValidate } from './testing-validation'

export interface TestingRequest { source: TestingSource; settings: Settings }

function calculate({ source, settings }: TestingRequest) {
  const { matrix, excess, audit, excluded, gaps, maxGap } = prepareMatrix(source)
  const n = matrix.dates.length, m = matrix.names.length
  validate(settings, n, m)
  const stats = excess.map((values, i) => describe(values, matrix.names[i]))
  const dsr = deflate(stats, n, settings.independent ?? m)
  const family = bootstrap(excess, stats, settings)
  const validation = crossValidate(matrix, excess, settings)
  return { version: 'testing-v1', settings, matrix, audit, excluded, gaps, maxGap, stats, dsr, family, ...validation }
}

export type TestingReport = ReturnType<typeof calculate>
export type TestingResponse = { report: TestingReport } | { error: string }

self.onmessage = ({ data }: MessageEvent<TestingRequest>) => {
  try { self.postMessage({ report: calculate(data) }) }
  catch (error) { self.postMessage({ error: String(error) }) }
}
