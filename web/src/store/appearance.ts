import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { DEFAULT_CHART_APPEARANCE as chart } from '../replay/chart-settings'
import { normalizeHexColor } from '../replay/drawing-appearance'
import { preferenceStorage } from './preference-sync'

// Display preferences are device-local: monitor size and OS fonts vary.
const key = 'market-replay:appearance:v1'
export const themeNames = ['graphite', 'midnight', 'carbon', 'slate', 'light', 'paper', 'high-contrast', 'custom'] as const
export const themeLabels: Record<(typeof themeNames)[number], string> = {
  graphite: 'Graphite', midnight: 'Midnight', carbon: 'Carbon', slate: 'Slate', light: 'Light',
  paper: 'Paper', 'high-contrast': 'High Contrast', custom: 'Custom',
}
const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
const chartFont = z.enum(['inter', 'mono', 'system'])
const schema = z.object({
  interfaceMode: z.enum(['standard', 'minimal']).default('minimal'),
  theme: z.enum(themeNames).default('graphite'),
  chartTheme: z.enum(['auto', ...themeNames]).default('auto'),
  customSurface: hex.default('#19222c'),
  customBackground: hex.default('#101923'),
  customGrid: hex.default('#263647'),
  candleUp: hex.default(chart.upColor),
  candleDown: hex.default(chart.downColor),
  accent: z.union([hex, z.literal('auto')]).default('auto'),
  borderContrast: z.enum(['soft', 'standard', 'strong']).default('standard'),
  gridOpacity: z.number().int().min(0).max(100).default(100),
  weight: z.enum(['regular', 'medium', 'semibold']).default('regular'),
  chartFont: chartFont.default('mono'),
  priceFont: chartFont.default('inter'),
  crosshairStyle: z.enum(['solid', 'dashed', 'dotted']).default('dashed'),
  crosshairWidth: z.union([z.literal(1), z.literal(2)]).default(1),
  timeframeStyle: z.enum(['trader', 'segmented', 'minimal']).default('trader'),
  density: z.enum(['auto', 'compact', 'standard', 'comfortable']).default('auto'),
  scale: z.union([z.literal(90), z.literal(100), z.literal(110), z.literal(125)]).default(100),
  font: z.enum(['inter', 'system']).default('inter'),
  startup: z.enum(['home', 'replay', 'journal', 'analytics', 'research', 'practice', 'live']).default('replay'),
})
export type Appearance = z.infer<typeof schema>
export const appearanceDefaults = schema.parse({})

// Colors passed to the chart engine are six-digit hex, not CSS expressions.
function mix(base: string, tint: string, percent: number): string {
  if (percent === 100) return tint
  if (percent === 0) return base
  let result = '#'
  for (let i = 1; i < 7; i += 2) {
    const a = parseInt(base.slice(i, i + 2), 16)
    const b = parseInt(tint.slice(i, i + 2), 16)
    result += Math.round(a + (b - a) * percent / 100).toString(16).padStart(2, '0')
  }
  return result
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const x = parseInt(hex.slice(i, i + 2), 16) / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  return channel(1) * 0.2126 + channel(3) * 0.7152 + channel(5) * 0.0722
}

const palettes = {
  graphite: [chart.backgroundColor, chart.textColor, chart.verticalGridColor, chart.horizontalGridColor],
  midnight: ['#131722', '#a3a6af', '#202532', '#2a2e39'],
  carbon: ['#08090b', '#adb2bb', '#181a1f', '#212329'],
  slate: ['#263341', '#cbd5e1', '#334353', '#3c4b5b'],
  light: ['#ffffff', '#435065', '#edf0f5', '#e0e6ef'],
  paper: ['#fffdf6', '#524c42', '#f1ede3', '#e6e1d5'],
  'high-contrast': ['#000000', '#ffffff', '#393939', '#525252'],
} as const

export function chartPalette(prefs: Appearance) {
  const id = prefs.chartTheme === 'auto' ? prefs.theme : prefs.chartTheme
  const [backgroundColor, textColor, verticalGridColor, horizontalGridColor] = id === 'custom'
    ? [prefs.customBackground, foreground(prefs.customBackground), prefs.customGrid, prefs.customGrid]
    : palettes[id]
  if (prefs.interfaceMode === 'minimal' && id !== 'high-contrast' && id !== 'custom') {
    return {
      backgroundColor, textColor,
      verticalGridColor: mix(backgroundColor, verticalGridColor, 32),
      horizontalGridColor: mix(backgroundColor, horizontalGridColor, 64),
    }
  }
  return { backgroundColor, textColor, verticalGridColor, horizontalGridColor }
}

export function gridColor(background: string, grid: string, opacity: number) {
  return mix(background, grid, opacity)
}

function foreground(background: string) {
  return luminance(background) > 0.179 ? '#000000' : '#ffffff'
}

// Keep the selected hue but move text toward ink until the AA threshold is met.
function readable(color: string, surface: string) {
  const bg = luminance(surface) + 0.05
  const ink = foreground(surface)
  for (let tint = 0; tint < 100; tint += 5) {
    const candidate = mix(color, ink, tint)
    const fg = luminance(candidate) + 0.05
    if (Math.max(fg, bg) >= Math.min(fg, bg) * 4.5) return candidate
  }
  return ink
}

const fonts = {
  inter: '"Inter Variable", system-ui, sans-serif',
  system: 'system-ui, sans-serif',
  mono: '"JetBrains Mono Variable", ui-monospace, monospace',
}

const textTokens = ['muted', 'dim', 'profit', 'profit-bright', 'loss', 'loss-bright', 'caution', 'caution-bright', 'evaluation']
const overrides = ['active', 'active-bright', 'on-active', 'focus', 'ink', ...textTokens]

export function interfaceScheme(theme: Appearance['theme'], customSurface: string) {
  const light = theme === 'light' || theme === 'paper' || (theme === 'custom' && foreground(customSurface) === '#000000')
  return light ? 'light' : 'dark'
}

function paintColors(root: HTMLElement) {
  const { theme, customSurface, accent } = current
  const style = root.style
  const custom = theme === 'custom'
  root.dataset.scheme = interfaceScheme(theme, customSurface)
  const light = root.dataset.scheme === 'light'
  style.setProperty('--custom-surface', customSurface)
  const palette = chartPalette(current)
  style.setProperty('--color-chart', palette.backgroundColor)
  style.setProperty('--color-chart-text', palette.textColor)
  style.setProperty('--color-chart-grid-x', mix(palette.backgroundColor, palette.verticalGridColor, current.gridOpacity))
  style.setProperty('--color-chart-grid-y', mix(palette.backgroundColor, palette.horizontalGridColor, current.gridOpacity))
  for (const token of overrides) style.removeProperty('--color-' + token)
  style.removeProperty('--ui-pressed')
  style.removeProperty('--ui-selection')
  if (custom || accent !== 'auto') {
    const computed = getComputedStyle(root)
    const token = (name: string, fallback: string) => normalizeHexColor(computed.getPropertyValue('--color-' + name).trim(), fallback)
    const surface = custom ? customSurface : token('surface-1', light ? '#ffffff' : '#191e26')
    const active = accent === 'auto' ? token('active', light ? '#2155cc' : '#295edc') : accent
    const ink = foreground(surface)
    const tint = mix(surface, active, 19)
    // A mid-tone panel and its highlighted rows must support the same text color.
    const selection = foreground(tint) === ink ? tint : mix(surface, light ? '#ffffff' : '#000000', 12)
    style.setProperty('--ui-selection', selection)
    const field = custom ? surface : token('surface-3', surface)
    // Check against the less contrasting background for the chosen ink.
    const selectionLuminance = luminance(selection)
    const fieldLuminance = luminance(field)
    const useSelection = light ? selectionLuminance < fieldLuminance : selectionLuminance > fieldLuminance
    const bright = readable(active, useSelection ? selection : field)
    if (custom) {
      const colors = textTokens.map(name => readable(token(name, ink), surface))
      style.setProperty('--color-ink', ink)
      textTokens.forEach((name, i) => style.setProperty('--color-' + name, colors[i]))
    }
    const onActive = foreground(active)
    style.setProperty('--color-active', active)
    style.setProperty('--color-on-active', onActive)
    style.setProperty('--ui-pressed', mix(active, onActive === '#000000' ? '#ffffff' : '#000000', 12))
    style.setProperty('--color-active-bright', bright)
    style.setProperty('--color-focus', bright)
  }
}

function load(): Appearance {
  const raw = preferenceStorage.getItem(key)
  if (raw) {
    try { return schema.parse(JSON.parse(raw)) }
    catch (error) { console.warn('Invalid display settings. Using defaults.', error) }
  }
  return appearanceDefaults
}

let current = { ...load(), update }
const subscribers = new Set<() => void>()
export function paintAppearance(root: HTMLElement): void {
  root.lang = 'en'
  const { theme, density, scale, font, weight, borderContrast, chartFont, priceFont, crosshairStyle, crosshairWidth } = current
  Object.assign(root.dataset, { theme, density, scale, font, weight, borderContrast, interface: current.interfaceMode })
  root.style.setProperty('--chart-font-family', fonts[chartFont])
  root.style.setProperty('--price-font-family', fonts[priceFont])
  root.style.setProperty('--chart-crosshair-style', crosshairStyle)
  root.style.setProperty('--chart-crosshair-width', String(crosshairWidth))
  paintColors(root)
  root.ownerDocument.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--color-desk').trim())
  root.ownerDocument.defaultView?.dispatchEvent(new Event('mr:appearance'))
}
function update(patch: Partial<Appearance>): void {
  const values = schema.parse({ ...current, ...patch })
  const serialized = JSON.stringify(values)
  preferenceStorage.setItem(key, serialized)
  if (preferenceStorage.getItem(key) !== serialized) throw new Error('Display storage is unavailable.')
  current = { ...values, update }
  paintAppearance(document.documentElement)
  subscribers.forEach(listener => listener())
}
function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => { subscribers.delete(listener) }
}
export function appearance() { return current }
export function useAppearance() { return useSyncExternalStore(subscribe, appearance, appearance) }
