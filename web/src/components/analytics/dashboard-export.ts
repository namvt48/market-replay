import type { Plot } from './dashboard-layout'

function standAlone(svg: SVGSVGElement, title: string, notes: string[]) {
  const w = Number(svg.getAttribute('width')), h = Number(svg.getAttribute('height'))
  const color = (token: string) => getComputedStyle(svg).getPropertyValue('--color-' + token).trim()
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const lines: string[] = []
  const limit = Math.max(16, Math.floor((w - 24) / 8))
  for (const text of [title, ...notes]) {
    for (let i = 0; i < text.length; i += limit) lines.push(text.slice(i, i + limit))
  }
  const height = h + lines.length * 22 + 24
  root.setAttribute('width', String(w))
  root.setAttribute('height', String(height))
  root.style.font = '12px sans-serif'
  root.style.fill = color('muted')
  const bg = document.createElementNS(root.namespaceURI, 'rect')
  bg.setAttribute('width', '100%')
  bg.setAttribute('height', '100%')
  bg.setAttribute('fill', color('surface-1'))
  root.append(bg)
  lines.forEach((line, i) => {
    const label = document.createElementNS(root.namespaceURI, 'text')
    label.setAttribute('x', '8')
    label.setAttribute('y', String(20 + i * 22))
    if (!i) label.setAttribute('fill', color('ink'))
    label.textContent = line
    root.append(label)
  })
  const chart = svg.cloneNode(true) as SVGSVGElement
  chart.setAttribute('y', String(8 + lines.length * 22))
  chart.querySelectorAll('[data-probe],.db-probe').forEach(n => n.remove())
  chart.querySelectorAll('[fill],[stroke]').forEach(node => {
    for (const key of ['fill', 'stroke']) {
      const match = node.getAttribute(key)?.match(/^var\(--color-([a-z0-9-]+)\)$/)
      if (match) node.setAttribute(key, color(match[1]))
    }
  })
  root.append(chart)
  const blob = new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml;charset=utf-8' })
  return { blob, w, height }
}

async function rasterize({ blob, w, height }: ReturnType<typeof standAlone>) {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const ratio = Math.min(2, 8192 / Math.max(w, height), Math.sqrt(16000000 / (w * height)))
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable.')
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('PNG unavailable.')), 'image/png'))
  } finally { URL.revokeObjectURL(url) }
}

export async function exportChart(svg: SVGSVGElement, id: Plot, title: string, notes: string[], format: 'svg' | 'png') {
  const standalone = standAlone(svg, title, notes)
  const blob = format === 'svg' ? standalone.blob : await rasterize(standalone)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'market-replay-' + id + '.' + format
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
