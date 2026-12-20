import { useSyncExternalStore } from 'react'
import { preferenceStorage } from '../store/preference-sync'

const key = 'market-replay:camera:v1'
const defaults = { smart: true, dynamic: true, smooth: true, labels: true }
type CameraSettings = typeof defaults

function load(): CameraSettings {
  try {
    const stored = JSON.parse(preferenceStorage.getItem(key) ?? '{}')
    const settings = { ...defaults }
    for (const field of Object.keys(defaults) as (keyof CameraSettings)[]) {
      if (typeof stored?.[field] === 'boolean') settings[field] = stored[field]
    }
    return settings
  } catch (error) {
    console.warn('Invalid chart camera settings', error)
    return defaults
  }
}

let current = load()
const listeners = new Set<() => void>()
export function cameraSettings() { return current }
export function subscribeCamera(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useCamera() { return useSyncExternalStore(subscribeCamera, cameraSettings, cameraSettings) }
export function setCameraOption(field: keyof CameraSettings, enabled: boolean) {
  if (current[field] === enabled) return
  current = { ...current, [field]: enabled }
  listeners.forEach(listener => listener())
  try { preferenceStorage.setItem(key, JSON.stringify(current)) }
  catch (error) { console.warn('Could not save chart camera settings', error) }
}
