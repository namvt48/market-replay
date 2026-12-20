import { useMemo, useState } from 'react'
import { z } from 'zod'
import { preferenceStorage } from '../store/preference-sync'
import type { Finding } from './discovery-core'

export const pinLimit = 4
const term = z.string().min(1).max(100)
const terms = z.array(z.tuple([term, term])).max(10)
const schema = z.array(z.object({ condition: terms.min(1), reference: terms })).max(pinLimit)
type Hypothesis = z.infer<typeof schema>[number]
const same = (a: Hypothesis, b: Hypothesis) => a.condition.length === b.condition.length && a.reference.length === b.reference.length &&
  a.condition.every(([key, value]) => b.condition.some(([k, v]) => key === k && value === v)) &&
  a.reference.every(([key, value]) => b.reference.some(([k, v]) => key === k && value === v))

function load(key: string): Hypothesis[] {
  try { return schema.parse(JSON.parse(preferenceStorage.getItem(key) ?? '[]')) }
  catch (error) { console.warn('Could not load pinned hypotheses', error); return [] }
}

// Save only the rules. Every displayed value must come from this run and its correction family.
export function useHypotheses(scope: string, findings: Finding[]): Pins {
  const key = 'market-replay:hypotheses:v1:' + scope
  const [rules, setRules] = useState(() => load(key))
  const [unsaved, setUnsaved] = useState(false)
  const matches = useMemo(() => rules.map(rule => findings.find(f => same(rule, f))), [rules, findings])
  function toggle({ condition, reference }: Hypothesis) {
    const rule = { condition, reference }
    const index = rules.findIndex(pin => same(pin, rule))
    const next = index === -1 ? [...rules, rule] : rules.filter((_, i) => i !== index)
    if (next.length > pinLimit) return
    setRules(next)
    try { preferenceStorage.setItem(key, JSON.stringify(next)); setUnsaved(false) }
    catch { setUnsaved(true) }
  }
  return { rules, matches, toggle, unsaved }
}

export interface Pins {
  rules: Hypothesis[]
  matches: (Finding | undefined)[]
  toggle: (rule: Hypothesis) => void
  unsaved: boolean
}
