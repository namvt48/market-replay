package httpapi

import (
	"context"
	"errors"

	"market-replay/internal/bars"
	"market-replay/internal/econ"
)

// Read each leg under its own registry lock, after the primary callback has
// returned. Never forward-fill another market across a gap or session close.
func (s *Server) contextMarkets(m *marketContext, window []contextBar) error {
	if m.Symbol == "VIX" {
		return nil
	}
	end := window[len(window)-1].ts + 60
	if err := s.contextVIX(m, window, end); err != nil {
		return err
	}
	other := "ES"
	switch m.Symbol {
	case "ES":
		other = "NQ"
	case "NQ", "NQTV":
		// Use the actual replay's Nasdaq feed, not a substituted NQ history.
	default:
		return nil
	}
	if len(window) < 15 {
		return nil
	}
	primary := window[len(window)-15:]
	if !covers(primary, end-15*60, end) {
		return nil
	}
	return s.compareMarket(m, primary, other, end)
}

// Compare simultaneous trailing 15-minute open-to-close direction. A flat
// leg gives no directional confirmation, not a fabricated divergence.
func (s *Server) compareMarket(m *marketContext, primary []contextBar, other string, end int64) error {
	for _, feed := range []string{"1m", "5s"} {
		step := int64(60)
		if feed == "5s" {
			step = 5
		}
		err := s.Registry.WithRange(context.Background(), other, feed, end-15*60, end-1, func(f *bars.BarFile, _ *bars.Calendar, _ string) error {
			var scratch [15]contextBar
			paired := contextMinutes(scratch[:0], f, step, end-15*60, end)
			if !covers(paired, end-15*60, end) {
				return nil
			}
			a := primary[14].close - primary[0].open
			b := paired[14].close - paired[0].open
			m.Labels["intermarket"] = "Aligned"
			if a == 0 || b == 0 {
				m.Labels["intermarket"] = "Flat leg"
			} else if (a > 0) != (b > 0) {
				m.Labels["intermarket"] = "Divergent"
			}
			return nil
		})
		if err != nil && !errors.Is(err, bars.ErrUnknownSymbolTF) {
			return err
		}
		if m.Labels["intermarket"] != missingFeature {
			break
		}
	}
	return nil
}

func (s *Server) contextVIX(m *marketContext, window []contextBar, end int64) error {
	step := s.contextStep("VIX")
	finish := end - end%step
	start := finish - step
	if !covers(window[fromTime(window, start):fromTime(window, finish)], start, finish) {
		return nil
	}
	err := s.Registry.WithRange(context.Background(), "VIX", "1m", start, start, func(f *bars.BarFile, _ *bars.Calendar, _ string) error {
		i := f.IndexAtOrBefore(start)
		if i >= 0 && f.TsAt(i) == start {
			setVIX(m, f, int64(f.CloseAt(i)))
			m.Values["vixBarEnd"] = float64(finish)
		}
		return nil
	})
	if errors.Is(err, bars.ErrUnknownSymbolTF) {
		return nil
	}
	return err
}

func setVIX(m *marketContext, f *bars.BarFile, ticks int64) {
	level := ticks * int64(f.TickNum())
	den := int64(f.TickDen())
	if level <= 0 || den <= 0 {
		return
	}
	m.Values["vixLevel"] = float64(level) / float64(den)
	switch {
	case level >= 30*den:
		m.Labels["vix"] = "Extreme"
	case level >= 20*den:
		m.Labels["vix"] = "Elevated"
	case level < 15*den:
		m.Labels["vix"] = "Low"
	default:
		m.Labels["vix"] = "Normal"
	}
}

// Use the calendar's known-at projection, never Meta (includes unannounced
// events), actuals, or revised values. Non-news requires visible US schedule
// coverage for each touched week. Include both ±15-minute endpoints.
func (s *Server) contextNews(m *marketContext) error {
	if s.Econ == nil {
		return nil
	}
	const radius = 15 * 60
	covered := true
	nearest := int64(radius + 1)
	for ts := m.At - radius; ts <= m.At+radius; {
		week, err := s.Econ.Week(econ.WeekRequest{
			At: ts, CursorTs: m.At - 1, Countries: []string{"US"},
		})
		if err != nil {
			return err
		}
		covered = covered && len(week.Events) > 0
		for _, release := range week.Events {
			delta := release.Ts - m.At
			if release.Importance == econ.ImportanceHigh && max(delta, -delta) < nearest {
				nearest = max(delta, -delta)
				m.Labels["macro"] = "News"
				m.Values["minutesToNews"] = float64(delta) / 60
			}
		}
		ts = week.WeekEnd
	}
	if covered && nearest > radius {
		m.Labels["macro"] = "Non-news"
	}
	return nil
}
