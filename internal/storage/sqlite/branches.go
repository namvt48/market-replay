package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"market-replay/internal/model"
	"market-replay/internal/storage"
)

const branchSchema = `
CREATE TABLE IF NOT EXISTS replay_branches (
 session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 parent_id TEXT NOT NULL REFERENCES sessions(id), fork_ts INTEGER NOT NULL,
 baseline_count INTEGER NOT NULL, baseline_equity INTEGER NOT NULL,
 checkpoint TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS branch_parent ON replay_branches(parent_id,fork_ts);`

// Fork only an acknowledged, paused snapshot. Branches are never candidates for
// a study assignment, even when the shared prefix contains no closed trades.
func (s *Store) ForkReplay(ctx context.Context, parent, name, checkpoint string, at int64, snapshot json.RawMessage) (string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if err = rejectChallengeMutation(ctx, tx, parent); err != nil {
		return "", err
	}
	id := uuid.NewString()

	now := time.Now().Unix()
	result, err := tx.ExecContext(ctx, `INSERT INTO sessions (id,name,symbol,tf,start_ts,cursor_ts,equity_cents,status,kind,initial_balance_cents,config_json,created_at,updated_at)
 SELECT ?,?,symbol,tf,cursor_ts,cursor_ts,equity_cents,'paused',kind,initial_balance_cents,config_json,?,? FROM sessions s
 WHERE s.id=? AND kind='replay' AND deleted_at IS NULL AND status='paused' AND cursor_ts=? AND json_extract(config_json,'$.checkpointId')=?
 AND NOT EXISTS(SELECT 1 FROM journal_records WHERE kind='research' AND key='session-'||s.id AND json_extract(payload,'$.phase')<>'Discovery')
 AND NOT EXISTS(SELECT 1 FROM replay_branches WHERE session_id=s.id)`, id, name, now, now, parent, at, checkpoint)
	if err != nil {
		return "", err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return "", storage.ErrJournalConflict
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO replay_branches(session_id,parent_id,fork_ts,baseline_count,baseline_equity,checkpoint)
 SELECT id,?,cursor_ts,(SELECT count(*) FROM trades WHERE session_id=? AND exit_ts<=?),equity_cents,? FROM sessions WHERE id=?`, parent, parent, at, checkpoint, id)
	if err != nil {
		return "", err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO trades (id,session_id,symbol, side, qty, entry_ts, entry_price_ticks, exit_ts, exit_price_ticks, realized_cents, fees_cents, mfe_ticks, mae_ticks, r_multiple, initial_stop_ticks, initial_take_profit_ticks, protection_adjustments_json, exit_reason, created_at, ambiguous, ordinal, entry_cost_cents, initial_risk_cents, stop_slippage_cents, fill_tick_value_cents, market_json)
 SELECT ?||'/'||id,?,symbol, side, qty, entry_ts, entry_price_ticks, exit_ts, exit_price_ticks, realized_cents, fees_cents, mfe_ticks, mae_ticks, r_multiple, initial_stop_ticks, initial_take_profit_ticks, protection_adjustments_json, exit_reason, created_at, ambiguous, ordinal, entry_cost_cents, initial_risk_cents, stop_slippage_cents, fill_tick_value_cents, market_json FROM trades WHERE session_id=? AND exit_ts<=? ORDER BY ordinal`, id, id, parent, at)
	if err != nil {
		return "", err
	}
	if err = copyBranchWorkspace(ctx, tx, id, at, snapshot); err != nil {
		return "", err
	}
	return id, tx.Commit()
}

func copyBranchWorkspace(ctx context.Context, tx *sql.Tx, id string, at int64, snapshot json.RawMessage) error {
	var doc map[string]any
	if err := json.Unmarshal(snapshot, &doc); err != nil {
		return err
	}
	doc["owner"] = map[string]string{"kind": "replay", "id": id}
	doc["replayStartTs"] = at
	if prefixes, ok := doc["journalPrefix"].(map[string]any); ok {
		for _, v := range prefixes {
			prefix, ok := v.(map[string]any)
			if !ok {
				return storage.ErrJournalConflict
			}
			key, ok := prefix["lastId"].(string)
			if !ok || key == "" {
				return storage.ErrJournalConflict
			}
			prefix["lastId"] = id + "/" + key
		}
	}
	// Drawing IDs, like trade IDs, are global primary keys, not per-session keys.
	for _, group := range []string{"drawings", "fills"} {
		groups, ok := doc[group].(map[string]any)
		if !ok {
			return storage.ErrJournalConflict
		}
		for _, value := range groups {
			if group == "fills" {
				fill, ok := value.(map[string]any)
				if !ok {
					return storage.ErrJournalConflict
				}
				value = fill["trades"]
			}
			items, ok := value.([]any)
			if !ok {
				return storage.ErrJournalConflict
			}
			for _, entry := range items {
				item, ok := entry.(map[string]any)
				if !ok {
					return storage.ErrJournalConflict
				}
				key, ok := item["id"].(string)
				if !ok || key == "" {
					return storage.ErrJournalConflict
				}
				if group == "drawings" {
					item["id"] = uuid.NewString()
				} else {
					item["id"] = id + "/" + key
				}
			}
		}
	}
	payload, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	// A seek reloads the drawing bucket, not the workspace snapshot. Publish
	// the same remapped identities to both in the fork transaction.
	_, err = tx.ExecContext(ctx, `INSERT INTO drawings
 (id,bucket,symbol,anchor_ts,created_at_cursor,created_tf,payload,deleted,updated_at)
 SELECT json_extract(d.value,'$.id'),'session:'||s.id,g.key,
        COALESCE(CAST(json_extract(d.value,'$.anchors[0].time') AS INTEGER),s.start_ts),s.start_ts,
        COALESCE(json_extract(d.value,'$.options.sourceTf'),s.tf),d.value,0,unixepoch()
 FROM sessions s, json_each(?, '$.drawings') g, json_each(g.value) d
 WHERE s.id=?`, string(payload), id)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO workspace_snapshots(user_id,owner_type,owner_id,reason,cursor_ts,version,payload,revision,captured_at)
 VALUES('local','replay',?,'crash_recovery',?,1,?,1,?)`, id, at, string(payload), doc["capturedAt"])
	return err
}

func (s *Store) ReplayBranches(ctx context.Context) ([]model.ReplayBranch, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT s.id,s.name,s.symbol,s.tf,s.start_ts,s.cursor_ts,s.equity_cents,s.status,s.kind,s.initial_balance_cents,s.config_json,s.created_at,s.updated_at,
 b.parent_id,b.fork_ts,b.baseline_count,b.baseline_equity FROM replay_branches b JOIN sessions s ON s.id=b.session_id JOIN sessions p ON p.id=b.parent_id
 WHERE s.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY s.created_at DESC,s.rowid DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ReplayBranch, 0)
	for rows.Next() {
		var b model.ReplayBranch
		b.Session, err = scanSession(rows, &b.ParentID, &b.ForkTs, &b.BaselineCount, &b.BaselineEquity)
		if err != nil {
			return nil, err
		}
		list = append(list, b)
	}
	return list, rows.Err()
}

func checkBranchBoundary(ctx context.Context, tx *sql.Tx, id string, cursor int64) error {
	var floor int64
	err := tx.QueryRowContext(ctx, `SELECT fork_ts FROM replay_branches WHERE session_id=?`, id).Scan(&floor)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if cursor < floor {
		return storage.ErrJournalConflict
	}
	return nil
}
