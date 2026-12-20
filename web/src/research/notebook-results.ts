import { z } from 'zod'
import type { Snapshot } from './notebook-data'

const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/).refine(k => k !== 'constructor' && k !== 'prototype')
const text = z.string().trim().min(1).max(500)
const settings = z.record(key, z.union([z.boolean(), z.number().finite(), text]))
const metrics = z.record(key, z.number().finite().nullable()).refine(m => Object.values(m).some(v => v !== null))
const schema = z.strictObject({
  format: z.literal('market-replay/result-v1'), datasetHash: z.string().regex(/^[a-f0-9]{64}$/),
  experimentId: z.string().min(1).max(100), phase: z.enum(['Discovery', 'Validation', 'Holdout', 'Forward']),
  rowCount: z.number().int().positive(), seed: z.number().int().min(0).max(0xffffffff), hyperparameters: settings,
  validation: z.strictObject({ method: text, observations: z.number().int().positive(), metrics }),
  links: z.array(z.strictObject({ sessionId: z.string().min(1).max(100), tradeId: z.string().min(1).max(4000) })).min(1).max(50),
})
export type Result = z.infer<typeof schema>

export function parseResult(payload: string): Result {
  if (new TextEncoder().encode(payload).length > 30000) throw new Error('Result exceeds 30,000 UTF-8 bytes.')
  const json: unknown = JSON.parse(payload, (k, v: unknown) => {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') throw new Error('Unsupported result key.')
    return v
  })
  const parsed = schema.safeParse(json)
  if (!parsed.success) throw new Error('Invalid notebook result: check ' + (parsed.error.issues[0].path.join('.') || 'schema') + '.')
  const { links, validation, rowCount } = parsed.data
  if (validation.observations > rowCount || links.length > validation.observations ||
    new Set(links.map(l => JSON.stringify([l.sessionId,l.tradeId]))).size !== links.length) throw new Error('Invalid sample counts or duplicate links.')
  return parsed.data
}

export function matchResult(payload: string, data: Snapshot): Result {
  const result = parseResult(payload)
  if (result.experimentId !== data.experiment?.id || result.phase !== data.phase ||
    result.datasetHash !== data.datasetHash || result.rowCount !== data.rows.length) {
    throw new Error('Different strategy, phase or snapshot. Restore the export filters or rerun the notebook on a fresh export.')
  }
  if (result.links.some(link => !data.rows.some(r => r.id === link.tradeId && r.sessionId === link.sessionId))) {
    throw new Error('Result links include a trade outside this selection.')
  }
  return result
}
