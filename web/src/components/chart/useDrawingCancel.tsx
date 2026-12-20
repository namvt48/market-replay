import { useState } from 'react'
import type { DrawingAppearance, DrawingAppearancePatch } from '../../replay/drawing-appearance'

// A preview must only revert the properties edited here, never other chart changes.
export function useDrawingCancel(drawing: DrawingAppearance, draft: DrawingAppearance, onChange: (patch: DrawingAppearancePatch) => void, onClose: () => void) {
  const [original] = useState(drawing)
  return () => {
    const keys = Object.keys(draft) as (keyof DrawingAppearance)[]
    const changed = keys.filter(key => original[key] !== draft[key])
    if (changed.length) onChange(Object.fromEntries(changed.map(key => [key, original[key]])))
    onClose()
  }
}
