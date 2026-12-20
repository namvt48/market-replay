package httpapi

import "encoding/json"

// Stress inputs are frozen with each assignment; they describe base bars, not ms fills.
type executionAssumptions struct {
	Latency                                                          string
	DelayBars, Seed, SpreadStartUTC, SpreadEndUTC, NewsWindowMinutes *int64
	VolatilityPct, SpreadTicks, NewsTicks                            *float64
	NewsTimes                                                        []int64
}

func bounded[T int64 | float64](n *T, lo, hi T) bool { return n != nil && *n >= lo && *n <= hi }
func (a *executionAssumptions) valid() bool {
	if a == nil {
		return true
	}
	if a.Latency != "instant" && a.Latency != "fixed" && a.Latency != "seeded" {
		return false
	}
	if !bounded(a.DelayBars, 1, 120) || !bounded(a.Seed, 0, 2147483647) || !bounded(a.VolatilityPct, 0, 100) || !bounded(a.SpreadStartUTC, 0, 1439) || !bounded(a.SpreadEndUTC, 0, 1439) || !bounded(a.SpreadTicks, 0, 1000) || !bounded(a.NewsTicks, 0, 1000) || !bounded(a.NewsWindowMinutes, 1, 120) {
		return false
	}
	if *a.SpreadTicks > 0 && *a.SpreadStartUTC == *a.SpreadEndUTC || a.NewsTimes == nil || len(a.NewsTimes) > 512 || *a.NewsTicks > 0 && len(a.NewsTimes) == 0 {
		return false
	}
	var last int64
	for _, ts := range a.NewsTimes {
		if ts <= last || ts > 4294967295 {
			return false
		}
		last = ts
	}
	return true
}

// A historical exit-bar spread is not the spread at a simulated exit.
func dynamicCosts(config []byte) bool {
	type cost struct {
		Config struct{ ExecutionModel *executionAssumptions }
	}
	var state struct {
		Fill     cost
		BySymbol map[string]cost
	}
	if json.Unmarshal(config, &state) != nil {
		return false
	}
	if state.Fill.Config.ExecutionModel != nil {
		return true
	}
	for _, fill := range state.BySymbol {
		if fill.Config.ExecutionModel != nil {
			return true
		}
	}
	return false
}
