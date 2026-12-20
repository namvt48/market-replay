package httpapi

import (
	"context"

	"market-replay/internal/model"
	"market-replay/internal/storage"
)

type sessionSummaryStore interface {
	ListSessionSummaries(context.Context) ([]model.SessionSummary, error)
}

func listSessionSummaries(ctx context.Context, store storage.Store) ([]model.SessionSummary, error) {
	if reader, ok := store.(sessionSummaryStore); ok {
		return reader.ListSessionSummaries(ctx)
	}
	// Alternate stores without a bulk reader retain the ListTrades contract.
	sessions, err := store.ListSessions(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]model.SessionSummary, 0, len(sessions))
	for _, session := range sessions {
		trades, err := store.ListTrades(ctx, session.ID)
		if err != nil {
			return nil, err
		}
		summary := summarizeSession(session, trades)
		if session.Kind == model.SessionKindReplay {
			sealed, err := store.HoldoutSealed(ctx, session.ID)
			if err != nil {
				return nil, err
			}
			summary.Sealed = sealed
		}
		out = append(out, summary)
	}
	return out, nil
}

func summarizeSession(session model.Session, trades []model.Trade) model.SessionSummary {
	summary := model.SessionSummary{Session: session, TradeCount: len(trades)}
	if len(trades) == 0 {
		return summary
	}
	divisor := int64(1)
	if session.Kind == model.SessionKindLive {
		divisor = 1000
	}
	first := &trades[0]
	for i := range trades {
		t := &trades[i]
		summary.NetCents += t.RealizedCents
		if t.RealizedCents > 0 {
			summary.Wins++
		}
		exit := t.ExitTs / divisor
		summary.LastExitTs = max(summary.LastExitTs, exit)
		earlier := t.CreatedAt < first.CreatedAt || (t.CreatedAt == first.CreatedAt && t.ID < first.ID)
		if exit < first.ExitTs/divisor || (exit == first.ExitTs/divisor && earlier) {
			first = t
		}
	}
	summary.FirstEntryTs = first.EntryTs / divisor
	summary.WinRate = float64(summary.Wins) / float64(len(trades))
	return summary
}
