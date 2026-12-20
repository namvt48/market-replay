package sqlite

import (
	"context"
	"encoding/json"
	"market-replay/internal/storage"
)

// Rewinds shorten the active journal in two places: replacing its contents and
// moving the session cursor. Capture both paths in the same SQLite transaction.
const researchSchema = `
CREATE INDEX IF NOT EXISTS idx_trade_tail ON trades(session_id,ordinal DESC);
CREATE INDEX IF NOT EXISTS idx_trade_close ON trades(session_id,exit_ts,created_at,id,entry_ts,realized_cents);
CREATE TABLE IF NOT EXISTS replay_observation (
 session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 furthest INTEGER NOT NULL, rewound INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO replay_observation(session_id,furthest) SELECT id,cursor_ts FROM sessions WHERE kind='replay';
CREATE TRIGGER IF NOT EXISTS replay_observed AFTER UPDATE OF cursor_ts ON sessions WHEN NEW.kind='replay'
BEGIN
 INSERT INTO replay_observation(session_id,furthest,rewound) VALUES(NEW.id,max(OLD.cursor_ts,NEW.cursor_ts),NEW.cursor_ts<OLD.cursor_ts)
 ON CONFLICT(session_id) DO UPDATE SET furthest=max(furthest,excluded.furthest),rewound=max(rewound,excluded.rewound);
END;
CREATE TABLE IF NOT EXISTS journal_records (
 kind TEXT NOT NULL, key TEXT NOT NULL, version INTEGER NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(kind,key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_study_session ON journal_records(json_extract(payload,'$.sessionId')) WHERE kind='research';
CREATE TABLE IF NOT EXISTS journal_revisions (
 seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 exit_ts INTEGER NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revision_session ON journal_revisions(session_id,exit_ts);
CREATE TRIGGER IF NOT EXISTS journal_rewind AFTER DELETE ON trades
WHEN EXISTS(SELECT 1 FROM sessions WHERE id=OLD.session_id AND kind='replay' AND deleted_at IS NULL)
BEGIN
 INSERT INTO journal_revisions(session_id, exit_ts, payload) VALUES (OLD.session_id, OLD.exit_ts, json_object(
 'id',OLD.id,'sessionId',OLD.session_id,'symbol',OLD.symbol,'side',OLD.side,'qty',OLD.qty,
 'entryTs',OLD.entry_ts,'entryPriceTicks',OLD.entry_price_ticks,'exitTs',OLD.exit_ts,'exitPriceTicks',OLD.exit_price_ticks,
 'fillTickValueCents',OLD.fill_tick_value_cents,'entryCostCents',OLD.entry_cost_cents, 'initialRiskCents',OLD.initial_risk_cents, 'stopSlippageCents',OLD.stop_slippage_cents,
 'realizedCents',OLD.realized_cents,'feesCents',OLD.fees_cents,'rMultiple',OLD.r_multiple,
 'maeTicks',OLD.mae_ticks,'mfeTicks',OLD.mfe_ticks,'initialStopTicks',OLD.initial_stop_ticks,
 'initialTakeProfitTicks',OLD.initial_take_profit_ticks,'exitReason',OLD.exit_reason,
 'protectionAdjustments',json(OLD.protection_adjustments_json),'ambiguous',json(CASE OLD.ambiguous WHEN 1 THEN 'true' ELSE 'false' END),
 'createdAt',OLD.created_at,'rewoundAt',unixepoch()));
END;
`

func (s *Store) ListRevisions(ctx context.Context, sessionID string) ([]json.RawMessage, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT r.payload FROM journal_revisions r JOIN sessions s ON r.session_id=s.id
 WHERE s.id=? AND s.deleted_at IS NULL AND r.exit_ts<=s.cursor_ts ORDER BY r.seq`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]json.RawMessage, 0)
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		out = append(out, data)
	}
	return out, rows.Err()
}

func (s *Store) ListRecords(ctx context.Context, kind string) (map[string]json.RawMessage, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT key,payload FROM journal_records WHERE kind=?`, kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]json.RawMessage)
	for rows.Next() {
		var key string
		var data []byte
		if err := rows.Scan(&key, &data); err != nil {
			return nil, err
		}
		out[key] = data
	}
	return out, rows.Err()
}

// Study versions and observations are append-only. Reviews use a monotone
// client revision; replaying an identical request is safe after a lost ACK.
func (s *Store) PutRecord(ctx context.Context, kind, key string, version int64, data json.RawMessage) error {
	if kind == "research" {
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if err := writeStudy(ctx, tx, key, version, data); err != nil {
			return err
		}
		return tx.Commit()
	}
	result, err := s.db.ExecContext(ctx, `INSERT INTO journal_records(kind,key,version,payload) VALUES(?,?,?,?)
 ON CONFLICT(kind,key) DO UPDATE SET version=excluded.version,payload=excluded.payload
 WHERE (excluded.kind='reviews' AND excluded.version>version) OR (excluded.version=version AND payload=excluded.payload)`, kind, key, version, string(data))
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return storage.ErrJournalConflict
	}
	return nil
}
