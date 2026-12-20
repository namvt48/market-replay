package httpapi

import (
	"context"
	"encoding/json"
	"market-replay/internal/model"
)

// Only the server supplies archived market state. Entry is the exclusive
// upper bound: neither the exit nor the entry candle's extremes are inputs.
func (s *Server) captureEntries(ctx context.Context, rows []model.Trade) error {
	type point struct {
		symbol string
		at     int64
	}
	cache := make(map[point]json.RawMessage)
	var scratch contextBuffer
	for i, t := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		rows[i].Context = nil
		at := t.EntryTs
		if at > 1<<32-1 {
			at /= 1000
		}
		if at <= 0 || at > 1<<32-1 || s.Registry == nil {
			continue
		}
		key := point{t.Symbol, at}
		raw, ok := cache[key]
		if !ok {
			snap, err := s.contextAt(marketPoint{Symbol: t.Symbol, At: at}, &scratch)
			if err != nil {
				return err
			}
			if snap.Feed != "unavailable" {
				raw, err = json.Marshal(snap)
				if err != nil {
					return err
				}
			}
			cache[key] = raw
		}
		rows[i].Context = raw
	}
	return nil
}

func (s *Server) capturePlan(body []byte) ([]byte, error) {
	var header struct {
		Type, Symbol string
		CursorTs     int64
	}
	if err := json.Unmarshal(body, &header); err != nil {
		return nil, err
	}
	if header.Type != "opportunity" {
		return body, nil
	}
	snap, err := s.marketContext(header.Symbol, header.CursorTs)
	if err != nil {
		return nil, err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(body, &fields); err != nil {
		return nil, err
	}
	fields["context"], err = json.Marshal(snap)
	if err != nil {
		return nil, err
	}
	return json.Marshal(fields)
}
