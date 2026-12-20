export function lowerBound<T>(items: readonly T[], time: number, value?: (item: T) => number): number {
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if ((value ? value(items[mid]) : Number(items[mid])) < time) lo = mid + 1
    else hi = mid
  }
  return lo
}
