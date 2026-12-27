package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"market-replay/internal/bars"
)

type marketPoint struct {
	Symbol string `json:"symbol"`
	At     int64  `json:"at"`
}

type marketContext struct {
	At     int64              `json:"at"`
	Symbol string             `json:"symbol"`
	Feed   string             `json:"feed"`
	Digest string             `json:"digest"`
	Labels map[string]string  `json:"labels"`
	Values map[string]float64 `json:"values"`
	Path   []int64            `json:"path"`
	Gaps   int                `json:"gaps"`
}

const missingFeature = "Unavailable"

var contextNY, contextZoneErr = time.LoadLocation("America/New_York")

func (s *Server) handleMarketContexts(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	body, err := readLimitedBody(r, 64<<10)
	if err != nil {
		writeError(w, err)
		return
	}
	var points []marketPoint
	if json.Unmarshal(body, &points) != nil || points == nil || len(points) > 128 {
		writeError(w, fmt.Errorf("%w: expected an array of at most 128 market points", errBadRequest))
		return
	}
	for _, p := range points {
		if !p.valid() {
			writeError(w, fmt.Errorf("%w: expected symbol and epoch seconds", errBadRequest))
			return
		}
	}
	out := make([]marketContext, len(points))
	seen := make(map[marketPoint]int, len(points))
	buf := contextBuffers.Get().(*contextBuffer)
	defer buf.release()
	for i, p := range points {
		if canceled := r.Context().Err(); canceled != nil {
			writeErrorRespectingCancellation(w, canceled)
			return
		}
		if j, ok := seen[p]; ok {
			out[i] = out[j]
			continue
		}
		out[i], err = s.contextAt(p, buf)
		if err != nil {
			writeError(w, err)
			return
		}
		seen[p] = i
	}
	writeJSON(w, http.StatusOK, out)
}

func (p marketPoint) valid() bool {
	validTime := p.At > 0 && p.At <= math.MaxUint32 // RBR1 timestamps are uint32 seconds.
	validSymbol := strings.TrimSpace(p.Symbol) != "" && len(p.Symbol) <= 128
	return validTime && validSymbol && !strings.ContainsAny(p.Symbol, "\x00\r\n")
}

func (s *Server) marketContext(symbol string, at int64) (marketContext, error) {
	p := marketPoint{Symbol: symbol, At: at}
	if !p.valid() {
		return marketContext{}, fmt.Errorf("%w: expected symbol and epoch seconds", errBadRequest)
	}
	buf := contextBuffers.Get().(*contextBuffer)
	defer buf.release()
	return s.contextAt(p, buf)
}

// One request-local scratch slice; snapshots own only their output maps and
// closes. Never retain a BarFile or nest registry read locks across datasets.
type contextBuffer struct {
	minutes []contextBar
}

// Bulk entry capture calls marketContext once per distinct decision. Reuse
// the ~72 KiB scratch area across calls without caching derived features.
var contextBuffers = sync.Pool{New: func() any { return new(contextBuffer) }}

func (buf *contextBuffer) release() {
	if cap(buf.minutes) <= 25*60 {
		buf.minutes = buf.minutes[:0]
		contextBuffers.Put(buf)
	}
}

func (s *Server) contextAt(p marketPoint, buf *contextBuffer) (marketContext, error) {
	m := marketContext{At: p.At, Symbol: p.Symbol, Feed: "unavailable", Path: []int64{}}
	if s.Registry == nil || contextZoneErr != nil {
		m.Values, m.Labels = map[string]float64{}, map[string]string{}
		return m, contextZoneErr
	}
	clock := marketClock(p.At)
	step := s.contextStep(p.Symbol)
	for _, feed := range []string{"1m", "5s"} {
		if feed == "5s" {
			step = 5
		}
		err := s.Registry.WithRange(context.Background(), p.Symbol, feed, clock.open.AddDate(0, 0, -7).Unix(), p.At, func(f *bars.BarFile, _ *bars.Calendar, _ string) error {
			buf.minutes = buf.minutes[:0]
			if !buf.readPrimary(f, step, clock, &m) {
				return nil
			}
			// Match /data-version. This is provenance for the entire file,
			// never an input to the features or their coverage checks.
			m.Feed, m.Digest = feed, f.ContentDigest()
			return nil
		})
		if err != nil && !errors.Is(err, bars.ErrUnknownSymbolTF) {
			return m, err
		}
		if m.Feed != "unavailable" {
			if err := s.contextMarkets(&m, buf.minutes); err != nil {
				return m, err
			}
			if err := s.contextNews(&m); err != nil {
				return m, err
			}
			return m, nil
		}
	}
	m.Values, m.Labels = map[string]float64{}, map[string]string{}
	return m, nil
}

// The installed spot VIX archive uses the 1m registry slot for 5m
// start-labelled candles. The duration is metadata, not inferred from the
// next (possibly not yet visible) record. Do not fabricate minute closes.
func (s *Server) contextStep(symbol string) int64 {
	if symbol == "VIX" {
		for _, meta := range s.Registry.Symbols() {
			if meta.Symbol == symbol && strings.Contains(meta.Name, "(5m)") {
				return 300
			}
		}
	}
	return 60
}

type contextBar struct {
	ts, open, high, low, close, volume int64
}

func readContextBar(f *bars.BarFile, i int) contextBar {
	return contextBar{
		ts: f.TsAt(i), open: int64(f.OpenAt(i)), high: int64(f.HighAt(i)),
		low: int64(f.LowAt(i)), close: int64(f.CloseAt(i)), volume: int64(f.VolumeAt(i)),
	}
}

// [start,end) contains only completed bars. On the raw fallback reject a
// minute unless all twelve consecutive samples are present; no padding.
func contextMinutes(dst []contextBar, f *bars.BarFile, step, start, end int64) []contextBar {
	first := f.IndexAtOrAfter(start)
	last := f.IndexAtOrBefore(end - step)
	if step == 5 {
		last -= 11
	}
	for i := first; i <= last; i++ {
		if step == 60 {
			dst = append(dst, readContextBar(f, i))
			continue
		}
		ts := f.TsAt(i)
		if ts%60 != 0 || ts+60 > end || f.TsAt(i+11) != ts+55 {
			continue
		}
		b := readContextBar(f, i)
		for j := 1; j < 12; j++ {
			if f.TsAt(i+j) != ts+int64(j)*5 {
				break
			}
			b.high = max(b.high, int64(f.HighAt(i+j)))
			b.low = min(b.low, int64(f.LowAt(i+j)))
			b.volume += int64(f.VolumeAt(i + j))
			if j == 11 {
				b.close = int64(f.CloseAt(i + j))
				dst = append(dst, b)
			}
		}
		i += 11
	}
	return dst
}

func (buf *contextBuffer) readPrimary(f *bars.BarFile, step int64, clock sessionClock, m *marketContext) bool {
	duration := max(step, 60)
	i := f.IndexAtOrBefore(m.At - duration)
	if i < 0 || m.At-f.TsAt(i) >= 2*duration {
		return false // no completed bar at the latest observable interval
	}
	if step == 300 {
		clock.annotate(m)
		m.Values["closeTicks"] = float64(f.CloseAt(i))
		m.Values["barSeconds"] = float64(step)
		m.Values["barEnd"] = float64(f.TsAt(i) + step)
		setVIX(m, f, int64(f.CloseAt(i)))
		return true
	}
	// Include the last 115 observations even across overnight or weekend
	// closures. The rolling indicators still stop at the first gap.
	start := min(clock.evening, f.TsAt(max(0, i-114)))
	if step == 5 {
		start = min(clock.evening, f.TsAt(max(0, i-115*12)))
		start -= start % 60
	}
	if buf.minutes == nil {
		buf.minutes = make([]contextBar, 0, 25*60)
	}
	buf.minutes = contextMinutes(buf.minutes, f, step, start, m.At)
	window := buf.minutes
	if len(window) == 0 || m.At-window[len(window)-1].ts >= 120 {
		return false
	}
	clock.annotate(m)
	m.Values["barSeconds"] = 60
	m.rolling(window)
	if m.Symbol == "VIX" {
		setVIX(m, f, window[len(window)-1].close)
	}
	clock.levels(m, window, f, step)
	return true
}
