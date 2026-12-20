package sqlite

import (
	"context"
	"fmt"

	"market-replay/internal/model"
)

// ListSessionSummaries reads the session and its visible totals in one snapshot.
// The indexed first-close lookup must use the same order as analytics after
// live timestamp conversion: trades can overlap or close in the same second.
func (s *Store) ListSessionSummaries(ctx context.Context) ([]model.SessionSummary, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT s.id, s.name, s.symbol, s.tf, s.start_ts, s.cursor_ts, s.equity_cents,
		       s.status, s.kind, s.initial_balance_cents, s.config_json, s.created_at, s.updated_at,
               COALESCE(t.total,0),COALESCE(t.wins,0),COALESCE(t.net,0), COALESCE(g.graded,0),
               COALESCE(CASE WHEN s.kind=?1 THEN (
                   SELECT f.entry_ts FROM trades f WHERE f.session_id=s.id
                   ORDER BY f.exit_ts / 1000, f.created_at, f.id LIMIT 1
               ) ELSE (
                   SELECT f.entry_ts FROM trades f WHERE f.session_id=s.id AND f.exit_ts<=s.cursor_ts
                   ORDER BY f.exit_ts, f.created_at, f.id LIMIT 1
               ) END, 0), COALESCE(t.last_exit,0),COALESCE(o.rewound,0),
               COALESCE(json_extract(j.payload,'$.phase'),''),
               COALESCE(json_extract(j.payload,'$.phase')='Holdout' AND reveal.key IS NULL,0)
        FROM sessions s
        LEFT JOIN (
          SELECT f.session_id, COUNT(*) AS graded
          FROM journal_records r JOIN trades f ON f.id=json_extract(r.payload,'$.document.trade.id')
          JOIN sessions owner ON owner.id=f.session_id
          WHERE r.kind='reviews' AND json_extract(r.payload,'$.document.grade') IN ('A','B','C','F')
            AND r.key='session:'||f.session_id||':'||f.id AND f.exit_ts<=owner.cursor_ts
          GROUP BY f.session_id
        ) g ON g.session_id=s.id
        LEFT JOIN replay_observation o ON o.session_id=s.id
        LEFT JOIN journal_records j ON j.kind='research' AND j.key='session-'||s.id
        LEFT JOIN journal_records reveal ON reveal.kind='research' AND reveal.key='reveal-'||json_extract(j.payload,'$.experimentId')
        LEFT JOIN (
          SELECT f.session_id, COUNT(*) AS total, SUM(f.realized_cents>0) AS wins,
                 SUM(f.realized_cents) AS net, MAX(f.exit_ts) AS last_exit
          FROM trades f JOIN sessions owner ON owner.id=f.session_id
          WHERE owner.deleted_at IS NULL AND (owner.kind=?1 OR f.exit_ts<=owner.cursor_ts)
          GROUP BY f.session_id
        ) t ON t.session_id=s.id
        WHERE s.deleted_at IS NULL AND s.id NOT IN (SELECT session_id FROM replay_branches) AND s.id NOT IN (SELECT session_id FROM challenge_days WHERE session_id IS NOT NULL) ORDER BY s.created_at DESC, s.rowid ASC
	`, model.SessionKindLive)
	if err != nil {
		return nil, fmt.Errorf("sqlite: list session summaries: %w", err)
	}
	defer rows.Close()
	out := make([]model.SessionSummary, 0)
	for rows.Next() {
		var item model.SessionSummary
		item.Session, err = scanSession(
			rows, &item.TradeCount, &item.Wins, &item.NetCents, &item.GradedCount, &item.FirstEntryTs, &item.LastExitTs, &item.Rewound, &item.StudyPhase, &item.Sealed,
		)
		if err != nil {
			return nil, fmt.Errorf("sqlite: scan session summary: %w", err)
		}
		if item.Kind == model.SessionKindLive {
			item.FirstEntryTs /= 1000
			item.LastExitTs /= 1000
		}
		if item.TradeCount > 0 {
			item.WinRate = float64(item.Wins) / float64(item.TradeCount)
		}
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("sqlite: iterate session summaries: %w", err)
	}
	return out, nil
}
