import { useEffect, useState } from 'react'
import { z } from 'zod'
import { create } from 'zustand'
import type { ReplaySession } from '../../api/types'
import { preferenceStorage } from '../../store/preference-sync'

// The sidebar unmounts on activation. Retain the last validated disclosure flags
// for the live strip, which receives only an ID from the replay engine.
export const useSealedSessions = create<ReadonlySet<string>>(() => new Set<string>())

const shelfKey = 'market-replay:session-shelf:v1'
const ids = z.array(z.string().min(1))
const shelfSchema = z.object({ pinned: ids, recent: ids })
type Shelf = z.infer<typeof shelfSchema>

function readShelf(): Shelf {
  const raw = preferenceStorage.getItem(shelfKey)
  if (!raw) return { pinned: [], recent: [] }
  return shelfSchema.parse(JSON.parse(raw))
}

interface ShelfState {
  shelf: Shelf
  warning: string | null
}

function loadShelf(): ShelfState {
  try {
    return { shelf: readShelf(), warning: null }
  } catch {
    return { shelf: { pinned: [], recent: [] }, warning: 'Saved pins and recent sessions could not be read.' }
  }
}

// Only these local shortcuts change; never write to replay configuration or research assignments.
export function useSessionShelf() {
  const [{ shelf, warning }, setState] = useState(loadShelf)
  function save(next: Shelf): void {
    try {
      preferenceStorage.setItem(shelfKey, JSON.stringify(next))
      setState({ shelf: next, warning: null })
    } catch {
      setState({ shelf: next, warning: 'Pins and recent sessions could not be saved in this browser.' })
    }
  }
  function remember(id: string): void {
    if (shelf.recent[0] !== id) save({ ...shelf, recent: [id, ...shelf.recent.filter(item => item !== id)].slice(0, 30) })
  }
  function togglePin(id: string): void {
    const pinned = shelf.pinned.includes(id) ? shelf.pinned.filter(item => item !== id) : [id, ...shelf.pinned]
    save({ ...shelf, pinned })
  }
  return { shelf, warning, remember, togglePin }
}

export function sessionStatus(session: ReplaySession, current: boolean): 'Locked' | 'Completed' | 'Active' | 'Paused' {
  if (session.status === 'stopped') return session.studyPhase && session.studyPhase !== 'Discovery' ? 'Locked' : 'Completed'
  return current || session.status === 'active' ? 'Active' : 'Paused'
}

export function canDelete(session: ReplaySession, current: boolean): boolean {
  return !current && !session.studyPhase && !session.sealed && session.status !== 'active'
}

export function durationLabel(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remainder = total % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

export const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

export function signedMoney(cents: number | undefined): string {
  return cents == null ? '—' : (cents > 0 ? '+' : '') + money.format(cents / 100)
}

export function pnlTone(value: number | undefined): string {
  return !value ? 'text-ink' : value < 0 ? 'text-loss-bright' : 'text-profit-bright'
}

// The summary contains a phase but no strategy. Load the validated Lab index only
// when the full manager has enrolled sessions. Never request per-session journals.
export function useSessionStrategies(enabled: boolean) {
  const [strategies, setStrategies] = useState<Map<string, string> | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let current = true
    void import('../../research/records').then(({ loadCatalog }) => loadCatalog()).then(({ studies, assignments }) => {
      if (!current) return
      const names = new Map(studies.map(study => [study.id, study.strategy]))
      const bySession = new Map<string, string>()
      for (const assignment of assignments) {
        const name = names.get(assignment.experimentId)
        if (name) bySession.set(assignment.sessionId, name)
      }
      setStrategies(bySession)
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [enabled, attempt])
  return { strategies, failed, retry: () => { setFailed(false); setAttempt(value => value + 1) } }
}
