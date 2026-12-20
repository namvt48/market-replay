import type { KeyboardEvent, MouseEvent } from 'react'

export interface MenuAnchor {
  trigger: HTMLElement
  x: number
  y: number
}

export function menuAnchor(event: MouseEvent<HTMLElement>): MenuAnchor {
  event.stopPropagation()
  event.preventDefault()
  const trigger = event.currentTarget
  if (event.clientX || event.clientY) return { trigger, x: event.clientX, y: event.clientY }
  const rect = trigger.getBoundingClientRect()
  return { trigger, x: rect.left + 8, y: rect.top + 8 }
}

export function navigateMenu(event: KeyboardEvent<HTMLDivElement>) {
  event.stopPropagation()
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'))
  if (!items.length) return
  const index = items.findIndex(item => item === item.ownerDocument.activeElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : event.key === 'ArrowDown' ? (index + 1) % items.length
      : event.key === 'ArrowUp' ? (index + items.length - 1) % items.length : null
  if (next === null) return
  event.preventDefault()
  items[next].focus()
}
