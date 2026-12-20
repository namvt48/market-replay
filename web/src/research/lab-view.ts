import { useSyncExternalStore } from 'react'
import { preferenceStorage } from '../store/preference-sync'

const key = 'market-replay:lab-advanced:v1'
const listeners = new Set<() => void>()
let advanced = false
try { advanced = preferenceStorage.getItem(key) === 'true' }
catch (error) { console.warn('Could not read research view', error) }

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function setAdvanced(value: boolean) {
  if (value === advanced) return
  advanced = value
  listeners.forEach(listener => listener())
  try { preferenceStorage.setItem(key, String(value)) }
  catch (error) { console.warn('Could not save research view', error) }
}

export function useAdvanced(): readonly [boolean, typeof setAdvanced] {
  return [useSyncExternalStore(subscribe, () => advanced), setAdvanced]
}
