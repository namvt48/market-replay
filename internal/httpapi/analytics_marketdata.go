package httpapi

import (
	"context"
	"math"

	"market-replay/internal/analytics"
	"market-replay/internal/bars"
	"market-replay/internal/model"
)

// barsMarketData adapts bars.Registry to analytics.MarketData, so the
// analytics package itself never touches the mmap'd bar format or its
// locking.
type barsMarketData struct {
	registry *bars.Registry
	session  model.Session
}

// Use the same raw feed as replay. A 1m candle is not a substitute for an
// elapsed 5s bar: its high and low may still be in the future.
func (m *barsMarketData) feed(symbol, timeframe string) string {
	for _, meta := range m.registry.Symbols() {
		if meta.Symbol == symbol {
			if _, ok := meta.Ranges["5s"]; ok && m.session.Kind != model.SessionKindLive {
				return "5s"
			}
			if _, ok := meta.Ranges["1m"]; ok {
				return "1m"
			}
		}
	}
	return timeframe
}
func (m *barsMarketData) withDataset(symbol, timeframe string, windows []analytics.TimeWindow, fn func(*bars.BarFile, *bars.Calendar, string) error) error {
	if len(windows) == 0 {
		return nil
	}
	lo, hi := windows[0].FromTs, windows[0].ToTs
	for _, w := range windows[1:] {
		lo = min(lo, w.FromTs)
		hi = max(hi, w.ToTs)
	}
	if m.session.Kind == model.SessionKindReplay || m.session.Kind == model.SessionKindEval {
		hi = min(hi, m.session.CursorTs)
	}
	if hi < lo {
		return nil
	}
	return m.registry.WithRange(context.Background(), symbol, m.feed(symbol, timeframe), lo, hi, fn)
}

func (m *barsMarketData) window(f *bars.BarFile, w analytics.TimeWindow) bars.Window {
	if m.session.Kind == model.SessionKindReplay || m.session.Kind == model.SessionKindEval {
		w.ToTs = min(w.ToTs, m.session.CursorTs)
	}
	if w.FromTs > w.ToTs {
		return bars.Window{}
	}
	win, _ := f.RangeWindow(w.FromTs, w.ToTs, f.Count())
	return win
}

func (m *barsMarketData) TickValueCents(symbol string) (float64, bool) {
	for _, meta := range m.registry.Symbols() {
		if meta.Symbol == symbol {
			return math.Round(meta.TickSize * meta.PointValue * 100), true
		}
	}
	return 0, false
}

// ForwardExtremesBatch opens the (symbol,timeframe) dataset exactly once —
// via one bars.Registry.WithDataset call — and answers every window from
// that single read lock, regardless of how many trades requested it. An
// unknown dataset (WithDataset's ErrUnknownSymbolTF) or a window with no
// bars leaves the corresponding entry at its Found:false zero value.
func (m *barsMarketData) ForwardExtremesBatch(symbol, timeframe string, windows []analytics.TimeWindow) []analytics.ForwardExtreme {
	out := make([]analytics.ForwardExtreme, len(windows))
	_ = m.withDataset(symbol, timeframe, windows, func(f *bars.BarFile, _ *bars.Calendar, _ string) error {
		for i, w := range windows {
			win := m.window(f, w)
			if win.Len() == 0 {
				continue
			}
			high := f.HighAt(win.From)
			low := f.LowAt(win.From)
			for j := win.From + 1; j < win.To; j++ {
				if h := f.HighAt(j); h > high {
					high = h
				}
				if l := f.LowAt(j); l < low {
					low = l
				}
			}
			out[i] = analytics.ForwardExtreme{HighTicks: int64(high), LowTicks: int64(low), Found: true}
		}
		return nil
	})
	return out
}

// PriceBarsBatch mirrors ForwardExtremesBatch's batching discipline — one
// bars.Registry.WithDataset call answers every window, regardless of how
// many trades requested one (the stop-loss/RR simulators fetch each
// trade's [EntryTs,ExitTs] window exactly once, then reuse it across every
// scenario). An unknown dataset or an empty window leaves Found:false.
func (m *barsMarketData) PriceBarsBatch(symbol, timeframe string, windows []analytics.TimeWindow) []analytics.PriceWindow {
	out := make([]analytics.PriceWindow, len(windows))
	_ = m.withDataset(symbol, timeframe, windows, func(f *bars.BarFile, _ *bars.Calendar, _ string) error {
		for i, w := range windows {
			win := m.window(f, w)
			if win.Len() == 0 {
				continue
			}
			priceBars := make([]analytics.PriceBar, 0, win.Len())
			for j := win.From; j < win.To; j++ {
				priceBars = append(priceBars, analytics.PriceBar{
					Ts:        f.TsAt(j),
					OpenTicks: int64(f.OpenAt(j)), HasOpen: true,
					HighTicks: int64(f.HighAt(j)),
					LowTicks:  int64(f.LowAt(j)),
				})
			}
			out[i] = analytics.PriceWindow{Bars: priceBars, Found: true}
		}
		return nil
	})
	return out
}
