import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * Tracks an element's rendered width in CSS pixels. Charts draw in real pixels
 * (viewBox = measured width) so axis text keeps a constant, readable size
 * instead of scaling with the container.
 */
export function useElementWidth<T extends HTMLElement>(fallback: number): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const update = (): void => {
      const next = Math.round(element.getBoundingClientRect().width)
      if (next > 0) setWidth((current) => (Math.abs(current - next) >= 1 ? next : current))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}
