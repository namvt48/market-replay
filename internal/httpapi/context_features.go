package httpapi

import (
	"math"
	"sort"
	"time"

	"market-replay/internal/bars"
)

type sessionClock struct {
	now     time.Time
	open    time.Time
	evening int64
	asiaEnd int64
}

// NY wall-clock session definitions. The 18:00 rollover starts the next
// trading day, but weekday and minutesFromOpen describe the civil date.
func marketClock(at int64) sessionClock {
	now := time.Unix(at, 0).In(contextNY)
	y, month, day := now.Date()
	if now.Hour() >= 18 {
		day++
	}
	return sessionClock{
		now:     now,
		open:    time.Date(y, month, day, 9, 30, 0, 0, contextNY),
		evening: time.Date(y, month, day-1, 18, 0, 0, 0, contextNY).Unix(),
		asiaEnd: time.Date(y, month, day, 3, 0, 0, 0, contextNY).Unix(),
	}
}

func (clock sessionClock) annotate(m *marketContext) {
	m.Labels = make(map[string]string, 24)
	m.Values = make(map[string]float64, 20)
	for _, key := range []string{
		"trendH1", "trendM15", "trendM5", "opening", "volatility", "volume", "liquidity",
		"auction", "vwap", "overnight", "sweep", "priorHighSweep", "priorLowSweep",
		"asiaHighSweep", "asiaLowSweep", "delta", "cvd", "profile", "vix", "intermarket", "macro",
	} {
		m.Labels[key] = missingFeature
	}
	minute := clock.now.Hour()*60 + clock.now.Minute()
	m.Values["minutesFromOpen"] = float64(minute - 570)
	m.Labels["weekday"] = clock.now.Weekday().String()
	switch {
	case minute >= 18*60 || minute < 3*60:
		m.Labels["session"] = "Asia"
	case minute < 570:
		m.Labels["session"] = "London"
	case minute < 12*60:
		m.Labels["session"] = "New York AM"
	case minute < 13*60+30:
		m.Labels["session"] = "New York lunch"
	case minute < 16*60:
		m.Labels["session"] = "New York PM"
	default:
		m.Labels["session"] = "After hours"
	}
}

// Count clock discontinuities across the actual path, never bridge them in
// indicators. Trends are trailing 5/15/60-minute candle bodies (not partial
// exchange buckets), neutral below half of one minute ATR when available.
func (m *marketContext) rolling(window []contextBar) {
	last := window[len(window)-1]
	m.Values["closeTicks"] = float64(last.close)
	m.Values["barEnd"] = float64(last.ts + 60)
	path := window[max(0, len(window)-100):]
	m.Path = make([]int64, len(path))
	for i, b := range path {
		m.Path[i] = b.close
		if i > 0 && b.ts-path[i-1].ts != 60 {
			m.Gaps++
		}
	}
	start := len(window) - 1
	for start > 0 && len(window)-start < 115 && window[start].ts-window[start-1].ts == 60 {
		start--
	}
	continuous := window[start:]
	m.atr(continuous)
	m.volume(continuous)
	for _, horizon := range []struct {
		key string
		n   int
	}{{key: "trendM5", n: 5}, {key: "trendM15", n: 15}, {key: "trendH1", n: 60}} {
		if len(continuous) < horizon.n {
			continue
		}
		move := float64(last.close - continuous[len(continuous)-horizon.n].open)
		label := "Range"
		threshold := m.Values["atrTicks"] / 2
		if move > threshold {
			label = "Uptrend"
		} else if move < -threshold {
			label = "Downtrend"
		}
		m.Labels[horizon.key] = label
	}
}

// Simple ATR14, including the previous close in every true range. Percentile
// is the midrank against up to 100 strictly earlier rolling ATRs (min 20).
func (m *marketContext) atr(window []contextBar) {
	if len(window) < 15 {
		return
	}
	var ranges [14]int64
	var totals [101]int64
	var sum int64
	for i := 1; i < len(window); i++ {
		b, prev := window[i], window[i-1].close
		tr := max(b.high, prev) - min(b.low, prev)
		sum += tr - ranges[i%14]
		ranges[i%14] = tr
		if i >= 14 {
			totals[i-14] = sum
		}
	}
	m.Values["atrTicks"] = float64(sum) / 14
	n := len(window) - 15
	if n < 20 {
		return
	}
	rank := 0
	for _, prior := range totals[:n] {
		if prior < sum {
			rank += 2
		} else if prior == sum {
			rank++
		}
	}
	percentile := 50 * float64(rank) / float64(n)
	m.Values["atrPercentile"] = percentile
	switch {
	case percentile >= 95:
		m.Labels["volatility"] = "Extreme"
	case percentile >= 75:
		m.Labels["volatility"] = "High"
	case percentile < 25:
		m.Labels["volatility"] = "Low"
	default:
		m.Labels["volatility"] = "Normal"
	}
}

// Liquidity is a bar-based proxy, not an order-book or spread observation.
func (m *marketContext) volume(window []contextBar) {
	if len(window) < 21 {
		return
	}
	last := window[len(window)-1]
	var baseline int64
	for _, b := range window[len(window)-21 : len(window)-1] {
		baseline += b.volume
	}
	if baseline == 0 {
		return
	}
	ratio := float64(20*last.volume) / float64(baseline)
	m.Values["relativeVolume"] = ratio
	m.Labels["volume"], m.Labels["liquidity"] = "Normal", "Normal"
	if ratio < 0.5 {
		m.Labels["volume"], m.Labels["liquidity"] = "Low", "Thin"
	} else if ratio >= 2 {
		m.Labels["volume"] = "High"
	}
	if atr := m.Values["atrTicks"]; atr > 0 && float64(last.high-last.low) > 3*atr {
		m.Labels["liquidity"] = "Dislocated"
	}
}

func fromTime(window []contextBar, ts int64) int {
	return sort.Search(len(window), func(i int) bool { return window[i].ts >= ts })
}

func covers(window []contextBar, start, end int64) bool {
	if len(window) == 0 || int64(len(window))*60 != end-start {
		return false
	}
	for i, b := range window {
		if b.ts != start+int64(i)*60 {
			return false
		}
	}
	return true
}

type priceBand struct {
	high, low, close int64
}

func band(window []contextBar) priceBand {
	p := priceBand{high: window[0].high, low: window[0].low, close: window[len(window)-1].close}
	for _, b := range window[1:] {
		p.high, p.low = max(p.high, b.high), min(p.low, b.low)
	}
	return p
}

// Seek only the last observed weekday RTH. Skip closures, not partial days:
// without a holiday/early-close calendar an incomplete range is unknowable.
func (clock sessionClock) previousRTH(f *bars.BarFile, step int64) (priceBand, bool) {
	for back := 1; back <= 7; back++ {
		day := clock.open.AddDate(0, 0, -back)
		if day.Weekday() == time.Saturday || day.Weekday() == time.Sunday {
			continue
		}
		start := day.Unix()
		end := start + 390*60
		first, stop := f.IndexAtOrAfter(start), f.IndexAtOrAfter(end)
		if first == stop {
			continue
		}
		if int64(stop-first)*step != end-start {
			break
		}
		p := priceBand{high: int64(f.HighAt(first)), low: int64(f.LowAt(first)), close: int64(f.CloseAt(stop - 1))}
		for i := first; i < stop; i++ {
			if f.TsAt(i) != start+int64(i-first)*step {
				return priceBand{}, false
			}
			p.high = max(p.high, int64(f.HighAt(i)))
			p.low = min(p.low, int64(f.LowAt(i)))
		}
		return p, true
	}
	return priceBand{}, false
}

func (clock sessionClock) levels(m *marketContext, window []contextBar, f *bars.BarFile, step int64) {
	session := window[fromTime(window, clock.evening):]
	ny := clock.open.Unix()
	end := m.At - m.At%60
	if end >= ny+60 && end <= ny+390*60 {
		m.vwap(session[fromTime(session, ny):], ny, end)
	} else if end <= ny {
		m.vwap(session, clock.evening, end)
	}
	overnight := session[:fromTime(session, ny)]
	if covers(overnight, clock.evening, min(ny, end)) {
		p := band(overnight)
		m.Values["overnightRangeTicks"] = float64(p.high - p.low)
		m.Labels["overnight"] = "Complete"
		if end < ny {
			m.Labels["overnight"] = "Developing"
		}
	}
	if p, ok := clock.previousRTH(f, step); ok {
		m.sweeps("prior", p, session, covers(session, clock.evening, end))
		if i := fromTime(session, ny); i < len(session) && session[i].ts == ny {
			m.opening(session[i].open, p)
		}
	}
	asia := fromTime(session, clock.asiaEnd)
	if covers(session[:asia], clock.evening, clock.asiaEnd) {
		m.sweeps("asia", band(session[:asia]), session[asia:], covers(session[asia:], clock.asiaEnd, end))
	}
}

func (m *marketContext) opening(open int64, previous priceBand) {
	m.Values["openingGapTicks"] = float64(open - previous.close)
	m.Labels["opening"] = "Inside"
	if open > previous.high {
		m.Labels["opening"] = "Gap up"
	} else if open < previous.low {
		m.Labels["opening"] = "Gap down"
	}
}

// A sweep breaches a known level and closes back inside on that minute.
// A witnessed positive survives missing samples; a negative requires coverage.
func (m *marketContext) sweeps(key string, p priceBand, after []contextBar, complete bool) {
	m.Values[key+"HighTicks"], m.Values[key+"LowTicks"] = float64(p.high), float64(p.low)
	high, low := key+"HighSweep", key+"LowSweep"
	if complete {
		m.Labels[high], m.Labels[low] = "No", "No"
	}
	for _, b := range after {
		if b.high > p.high && b.close < p.high {
			m.Labels[high] = "Yes"
		}
		if b.low < p.low && b.close > p.low {
			m.Labels[low] = "Yes"
		}
	}
	if m.Labels[high] == "Yes" || m.Labels[low] == "Yes" {
		m.Labels["sweep"] = "Yes"
	} else if complete && m.Labels["priorHighSweep"] == "No" && m.Labels["asiaHighSweep"] == "No" {
		m.Labels["sweep"] = "No"
	}
}

// Minute HLC3 weighted by traded volume, anchored at 09:30 RTH or 18:00
// overnight. Center on the last close so only derived distances are floats.
func (m *marketContext) vwap(window []contextBar, start, end int64) {
	if !covers(window, start, end) {
		return
	}
	last := window[len(window)-1].close
	var volume int64
	var weighted float64
	for _, b := range window {
		volume += b.volume
		weighted += float64(3*last-b.high-b.low-b.close) * float64(b.volume)
	}
	if volume == 0 {
		return
	}
	distance := weighted / float64(3*volume)
	m.Values["vwapDistanceTicks"] = distance
	m.Labels["vwap"] = "At"
	if distance > 0 {
		m.Labels["vwap"] = "Above"
	} else if distance < 0 {
		m.Labels["vwap"] = "Below"
	}
	if atr := m.Values["atrTicks"]; atr > 0 {
		m.Values["vwapDistanceATR"] = distance / atr
		m.Labels["auction"] = "Balance"
		if math.Abs(distance) > atr {
			m.Labels["auction"] = "Imbalance"
		}
	}
}
