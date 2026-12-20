package httpapi

import (
	"crypto/sha256"
	"encoding/json"
	"market-replay/internal/analytics"
	"market-replay/internal/bars"
	"market-replay/internal/model"
	"sync"
)

// One entry per desktop server. Hash the actual ordered rows, not updated_at:
// two edits in the same second (including a rewind) must not share a result.
type edgeReportCache struct {
	mu     sync.Mutex
	key    [32]byte
	report *analytics.EdgeReport
}

func (c *edgeReportCache) lookup(key [32]byte) *analytics.EdgeReport {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.key != key {
		return nil
	}
	return c.report
}
func (c *edgeReportCache) save(key [32]byte, report *analytics.EdgeReport) {
	if key == ([32]byte{}) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.key, c.report = key, report
}

func (s *Server) edgeKey(sess model.Session, trades []model.Trade, seed, it int64, confidence float64) [32]byte {
	h := sha256.New()
	encode := json.NewEncoder(h).Encode
	if encode([]any{sess, seed, it, confidence}) != nil {
		return [32]byte{}
	}
	seen := make(map[string]bool)
	md := barsMarketData{registry: s.Registry, session: sess}
	for i := range trades {
		trade := &trades[i]
		if encode(trade) != nil {
			return [32]byte{}
		}
		if seen[trade.Symbol] {
			continue
		}
		seen[trade.Symbol] = true
		tick, _ := md.TickValueCents(trade.Symbol)
		err := md.withDataset(trade.Symbol, sess.Tf, func(_ *bars.BarFile, _ *bars.Calendar, tag string) error { return encode([]any{tag, tick}) })
		if err != nil {
			return [32]byte{}
		}
	}
	return [32]byte(h.Sum(nil))
}
