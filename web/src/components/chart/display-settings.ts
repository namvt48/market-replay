import { DEFAULT_CHART_APPEARANCE as defaults, type ChartAppearanceSettings } from '../../replay/chart-settings'
import type { ChartPaneSettings } from '../../replay/chart-settings-store'
import { chartPalette, gridColor, type Appearance } from '../../store/appearance'

// Retain saved canvas/text pairs, even when one color matches the old default.
// Inherit each candle channel separately so e.g. a custom wick stays independent.
export function chartColors(chart: ChartAppearanceSettings, prefs: Appearance): ChartAppearanceSettings {
  const inherit = chart.backgroundColor === defaults.backgroundColor && chart.textColor === defaults.textColor
  const palette = inherit ? chartPalette(prefs) : chart
  const inherited = (key: 'verticalGridColor' | 'horizontalGridColor') =>
    chart[key] === defaults[key] ? palette[key] : chart[key]
  return {
    ...chart,
    backgroundColor: palette.backgroundColor,
    textColor: palette.textColor,
    verticalGridColor: inherited('verticalGridColor'),
    horizontalGridColor: inherited('horizontalGridColor'),
    upColor: chart.upColor === defaults.upColor ? prefs.candleUp : chart.upColor,
    downColor: chart.downColor === defaults.downColor ? prefs.candleDown : chart.downColor,
    wickUpColor: chart.wickUpColor === defaults.wickUpColor ? prefs.candleUp : chart.wickUpColor,
    wickDownColor: chart.wickDownColor === defaults.wickDownColor ? prefs.candleDown : chart.wickDownColor,
    borderUpColor: chart.borderUpColor === defaults.borderUpColor ? prefs.candleUp : chart.borderUpColor,
    borderDownColor: chart.borderDownColor === defaults.borderDownColor ? prefs.candleDown : chart.borderDownColor,
  }
}

// Only the rendered projection gets grid opacity. Never bake it into user colors.
export function displaySettings(settings: ChartPaneSettings, prefs: Appearance): ChartPaneSettings {
  if (prefs.interfaceMode === 'standard' && prefs.gridOpacity === 100 && prefs.candleUp === defaults.upColor && prefs.candleDown === defaults.downColor &&
    (prefs.chartTheme === 'auto' ? prefs.theme : prefs.chartTheme) === 'graphite') return settings
  const chart = chartColors(settings.appearance, prefs)
  return { ...settings, appearance: {
    ...chart,
    verticalGridColor: gridColor(chart.backgroundColor, chart.verticalGridColor, prefs.gridOpacity),
    horizontalGridColor: gridColor(chart.backgroundColor, chart.horizontalGridColor, prefs.gridOpacity),
  } }
}
