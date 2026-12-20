package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"market-replay/internal/model"
	"market-replay/internal/storage"
)

func nullableContext(raw json.RawMessage) any {
	if len(raw) == 0 {
		return nil
	}
	return string(raw)
}

// ReplaceTrades reconciles a cursor-bounded journal without rewriting unchanged
// rows. Local sequence numbers must never collide across sessions. UUIDs
// generated at execution time stay public, including on a GET -> PUT round trip.
func (s *Store) ReplaceTrades(ctx context.Context, sessionID string, trades []model.Trade) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := rejectChallengeMutation(ctx, tx, sessionID); err != nil {
		return err
	}
	if err := rejectFinishedSample(ctx, tx, sessionID); err != nil {
		return err
	}
	ids := make([]string, len(trades))
	seen := make(map[string]bool, len(trades))
	for i, t := range trades {
		id := t.ID
		if id == "" {
			id = fmt.Sprintf("row-%d-%s-%d-%d", i, t.Symbol, t.EntryTs, t.ExitTs)
		}
		if _, err := uuid.Parse(id); err != nil && !strings.HasPrefix(id, sessionID+"/") {
			id = sessionID + "/" + id
		}
		if seen[id] {
			return fmt.Errorf("duplicate trade identity: %w", storage.ErrJournalConflict)
		}
		seen[id], ids[i] = true, id
	}
	keys, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM trades WHERE session_id = ? AND id NOT IN (SELECT value FROM json_each(?))`, sessionID, string(keys)); err != nil {
		return fmt.Errorf("sqlite: reconcile trades: %w", err)
	}
	if err := writeTrades(ctx, tx, sessionID, trades, ids, 0, false); err != nil {
		return err
	}
	return tx.Commit()
}

func writeTrades(ctx context.Context, tx *sql.Tx, sessionID string, trades []model.Trade, ids []string, offset int, retry bool) error {
	stmt, err := tx.PrepareContext(ctx, `
		INSERT INTO trades (id, session_id, symbol, side, qty, entry_ts, entry_price_ticks, exit_ts, exit_price_ticks, realized_cents, fees_cents, mfe_ticks, mae_ticks, r_multiple, initial_stop_ticks, initial_take_profit_ticks, protection_adjustments_json, exit_reason, created_at, ambiguous, ordinal, entry_cost_cents, initial_risk_cents, stop_slippage_cents, fill_tick_value_cents, market_json)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			symbol = excluded.symbol,
			side = excluded.side,
			qty = excluded.qty,
			entry_ts = excluded.entry_ts,
			entry_price_ticks = excluded.entry_price_ticks,
			exit_ts = excluded.exit_ts,
			exit_price_ticks = excluded.exit_price_ticks,
			realized_cents = excluded.realized_cents,
			fees_cents = excluded.fees_cents,
			mfe_ticks = excluded.mfe_ticks,
			mae_ticks = excluded.mae_ticks,
			r_multiple = excluded.r_multiple,
			initial_stop_ticks = excluded.initial_stop_ticks,
			initial_take_profit_ticks = excluded.initial_take_profit_ticks,
			protection_adjustments_json = excluded.protection_adjustments_json,
			exit_reason = excluded.exit_reason,
			created_at = excluded.created_at,
			ambiguous = excluded.ambiguous,
			entry_cost_cents = excluded.entry_cost_cents,
			initial_risk_cents = excluded.initial_risk_cents,
			stop_slippage_cents = excluded.stop_slippage_cents,
			fill_tick_value_cents = excluded.fill_tick_value_cents,
			market_json = CASE WHEN symbol=excluded.symbol AND entry_ts=excluded.entry_ts THEN market_json ELSE excluded.market_json END,
			ordinal = excluded.ordinal
		WHERE session_id = excluded.session_id AND (
			symbol IS NOT excluded.symbol OR
			side IS NOT excluded.side OR
			qty IS NOT excluded.qty OR
			entry_ts IS NOT excluded.entry_ts OR
			entry_price_ticks IS NOT excluded.entry_price_ticks OR
			exit_ts IS NOT excluded.exit_ts OR
			exit_price_ticks IS NOT excluded.exit_price_ticks OR
			realized_cents IS NOT excluded.realized_cents OR
			fees_cents IS NOT excluded.fees_cents OR
			mfe_ticks IS NOT excluded.mfe_ticks OR
			mae_ticks IS NOT excluded.mae_ticks OR
			r_multiple IS NOT excluded.r_multiple OR
			initial_stop_ticks IS NOT excluded.initial_stop_ticks OR
			initial_take_profit_ticks IS NOT excluded.initial_take_profit_ticks OR
			protection_adjustments_json IS NOT excluded.protection_adjustments_json OR
			exit_reason IS NOT excluded.exit_reason OR
			created_at IS NOT excluded.created_at OR
			ambiguous IS NOT excluded.ambiguous OR
			entry_cost_cents IS NOT excluded.entry_cost_cents OR
			initial_risk_cents IS NOT excluded.initial_risk_cents OR
			stop_slippage_cents IS NOT excluded.stop_slippage_cents OR
			fill_tick_value_cents IS NOT excluded.fill_tick_value_cents OR
			ordinal IS NOT excluded.ordinal)
	`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	now := time.Now().Unix()
	for i, t := range trades {
		if t.CreatedAt == 0 {
			t.CreatedAt = now
		}
		if t.ProtectionAdjustments == nil {
			t.ProtectionAdjustments = []model.ProtectionAdjustment{}
		}
		adjustments, err := json.Marshal(t.ProtectionAdjustments)
		if err != nil {
			return err
		}
		if t.ExitReason == "" {
			t.ExitReason = "manual"
		}
		result, err := stmt.ExecContext(ctx, ids[i], sessionID, t.Symbol, t.Side, t.Qty, t.EntryTs, t.EntryPriceTicks, t.ExitTs, t.ExitPriceTicks, t.RealizedCents, t.FeesCents, t.MfeTicks, t.MaeTicks, t.RMultiple, t.InitialStopTicks, t.InitialTakeProfitTicks, string(adjustments), t.ExitReason, t.CreatedAt, t.Ambiguous, offset+i, t.EntryCostCents, t.InitialRiskCents, t.StopSlippageCents, t.FillTickValueCents, nullableContext(t.Context))
		if err != nil {
			return err
		}
		if retry {
			changed, err := result.RowsAffected()
			if err != nil {
				return err
			}
			if changed != 0 {
				return storage.ErrJournalConflict
			}
		}
	}
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM trades WHERE session_id = ?`, sessionID).Scan(&count); err != nil {
		return err
	}
	if count != offset+len(trades) {
		return storage.ErrJournalConflict
	}
	return nil
}

func appendJournal(ctx context.Context, tx *sql.Tx, id string, delta model.JournalAppend, cursor int64) error {
	var count int
	var last string
	var ts int64
	err := tx.QueryRowContext(ctx, `SELECT (SELECT COUNT(*) FROM trades WHERE session_id=?),id,exit_ts FROM trades WHERE session_id=? ORDER BY ordinal DESC LIMIT 1`, id, id).Scan(&count, &last, &ts)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if err != nil {
		return storage.ErrJournalConflict
	}
	// A lost HTTP acknowledgement can replay the identical segment. Verify the
	// base, committed identifiers and values; an upsert that would change
	// any field aborts the transaction, including cursor and equity changes.
	if count == delta.BaseCount+len(delta.Trades) {
		if err := tx.QueryRowContext(ctx, `SELECT id,exit_ts FROM trades WHERE session_id=? AND ordinal=?`, id, delta.BaseCount-1).Scan(&last, &ts); err != nil {
			return err
		}
	} else if count != delta.BaseCount {
		return storage.ErrJournalConflict
	}
	if last != delta.AfterID {
		return storage.ErrJournalConflict
	}
	ids := make([]string, len(delta.Trades))
	for i, t := range delta.Trades {
		if _, err := uuid.Parse(t.ID); err != nil || t.SessionID != id || t.ExitTs < ts || t.ExitTs > cursor || t.CreatedAt != t.ExitTs {
			return storage.ErrJournalConflict
		}
		ids[i] = t.ID
		ts = t.ExitTs
	}
	if count != delta.BaseCount {
		keys, err := json.Marshal(ids)
		if err != nil {
			return err
		}
		var matches int
		if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM json_each(?) j JOIN trades t ON t.id=j.value AND t.session_id=? AND t.ordinal=?+j.key`, string(keys), id, delta.BaseCount).Scan(&matches); err != nil {
			return err
		}
		if matches != len(ids) {
			return storage.ErrJournalConflict
		}
	}
	return writeTrades(ctx, tx, id, delta.Trades, ids, delta.BaseCount, count != delta.BaseCount)
}

// ListTrades returns the journal a session can legitimately show: trades
// that closed at or before its replay cursor, in the order the engine closed
// them.
//
// The cursor bound is not cosmetic. A trade cannot have happened after the
// cursor, so anything past it is a spoiler — and it is reachable, because the
// client can rewind the cursor and then lose the debounced write that would
// have shortened the journal (a crash, a closed tab, an offline backend).
// Filtering on read means a resume can never be handed a trade from the
// future, whatever state the write path left behind.
//
// Live sessions are exempt from the bound. A live journal is hand-entered at
// wall-clock time — nothing advances its cursor (eval sessions advance it as
// their engine ticks), so bounding by cursor_ts would hide every trade.
// There is no replay to rewind, hence no spoiler to protect.
//
// The join also keeps ListTrades on an unknown session an empty result rather
// than an error, which is what callers already relied on.
func (s *Store) ListTrades(ctx context.Context, sessionID string) ([]model.Trade, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT t.id, t.session_id, t.symbol, t.side, t.qty, t.entry_ts, t.entry_price_ticks, t.exit_ts, t.exit_price_ticks, t.realized_cents, t.fees_cents, t.mfe_ticks, t.mae_ticks, t.r_multiple, t.initial_stop_ticks, t.initial_take_profit_ticks, t.protection_adjustments_json, t.exit_reason, t.created_at, t.ambiguous, t.entry_cost_cents, t.initial_risk_cents, t.stop_slippage_cents, t.fill_tick_value_cents, t.market_json
		FROM trades t JOIN sessions s ON s.id = t.session_id
		WHERE t.session_id = ? AND (s.kind = ? OR t.exit_ts <= s.cursor_ts)
		ORDER BY t.created_at ASC, t.ordinal ASC, t.rowid ASC
	`, sessionID, model.SessionKindLive)
	if err != nil {
		return nil, fmt.Errorf("sqlite: list trades for session %s: %w", sessionID, err)
	}
	defer rows.Close()

	out := make([]model.Trade, 0)
	for rows.Next() {
		var t model.Trade
		var rMultiple sql.NullFloat64
		var initialStop, initialTakeProfit sql.NullInt64
		var adjustmentsJSON string
		var snapshot []byte
		if err := rows.Scan(&t.ID, &t.SessionID, &t.Symbol, &t.Side, &t.Qty, &t.EntryTs, &t.EntryPriceTicks, &t.ExitTs, &t.ExitPriceTicks, &t.RealizedCents, &t.FeesCents, &t.MfeTicks, &t.MaeTicks, &rMultiple, &initialStop, &initialTakeProfit, &adjustmentsJSON, &t.ExitReason, &t.CreatedAt, &t.Ambiguous, &t.EntryCostCents, &t.InitialRiskCents, &t.StopSlippageCents, &t.FillTickValueCents, &snapshot); err != nil {
			return nil, fmt.Errorf("sqlite: scan trade: %w", err)
		}
		t.Context = snapshot
		if rMultiple.Valid {
			v := rMultiple.Float64
			t.RMultiple = &v
		}
		if initialStop.Valid {
			value := initialStop.Int64
			t.InitialStopTicks = &value
		}
		if initialTakeProfit.Valid {
			value := initialTakeProfit.Int64
			t.InitialTakeProfitTicks = &value
		}
		if adjustmentsJSON != "[]" {
			if err := json.Unmarshal([]byte(adjustmentsJSON), &t.ProtectionAdjustments); err != nil {
				return nil, fmt.Errorf("sqlite: decode trade %s protection adjustments: %w", t.ID, err)
			}
		}
		if t.ProtectionAdjustments == nil {
			t.ProtectionAdjustments = []model.ProtectionAdjustment{}
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("sqlite: iterate trades: %w", err)
	}
	return out, nil
}
