import { useEffect, useRef, type KeyboardEvent } from 'react'

export function useSettingsFocus() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const dialog = ref.current
    const previous = dialog?.ownerDocument.activeElement
    dialog?.focus({ preventScroll: true })
    return () => {
      if (previous && 'focus' in previous && typeof previous.focus === 'function') previous.focus({ preventScroll: true })
    }
  }, [])
  return ref
}

export function settingsKeys(event: KeyboardEvent<HTMLDivElement>, close: () => void) {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (event.key !== 'Tab') return
  const dialog = event.currentTarget
  const controls = [...dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex="0"]')]
    .filter(node => !node.matches(':disabled') && !node.closest('[hidden]') && node.tabIndex >= 0)
  const first = controls[0]
  const last = controls.at(-1)
  const active = dialog.ownerDocument.activeElement
  if (event.shiftKey && (active === first || active === dialog)) { event.preventDefault(); last?.focus() }
  else if (!event.shiftKey && active === last) { event.preventDefault(); first?.focus() }
}
