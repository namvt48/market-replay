// Keep first/last and both extrema in chronological order per screen column.
// Only SVG geometry is reduced. Pointer and keyboard reads use the full inputs.
export function envelope(length: number, width: number, x: (i: number) => number, y: (i: number) => number) {
  const indexes: number[] = []
  if (length <= width * 4) {
    for (let i = 0; i < length; i++) indexes.push(i)
    return indexes
  }
  for (let first = 0; first < length;) {
    const column = Math.floor(x(first))
    let low = first, high = first, end = first + 1
    while (end < length && Math.floor(x(end)) === column) {
      if (y(end) < y(low)) low = end
      if (y(end) > y(high)) high = end
      end++
    }
    indexes.push(first)
    const a = Math.min(low, high), b = Math.max(low, high)
    if (a > first && a < end - 1) indexes.push(a)
    if (b > a && b < end - 1) indexes.push(b)
    if (end - 1 > first) indexes.push(end - 1)
    first = end
  }
  return indexes
}
