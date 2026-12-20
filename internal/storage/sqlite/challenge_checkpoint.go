package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/google/uuid"

	"market-replay/internal/model"
	"market-replay/internal/storage"
)

type ChallengeCheckpoint struct {
	SessionID string          `json:"sessionId"`
	Revision  int64           `json:"revision"`
	CursorTs  int64           `json:"cursorTs"`
	Config    json.RawMessage `json:"config"`
	Status    string          `json:"status"`
	BaseCount int             `json:"baseCount"`
	Trades    []model.Trade   `json:"trades"`
	Finish    bool            `json:"finish"`
}

type challengeOrder struct {
	Role, Side, ID, ParentID, Type string
	Active                         bool
	Qty                            int64
	PriceTicks                     *int64
}

type challengeFill struct {
	Config                                              ChallengeCost
	RealizedCents, UnrealizedCents, EquityCents, LastTs int64
	Orders                                              []challengeOrder
	Position                                            *struct {
		Qty, EntryTs, CostBasisCents int64
		InitialStopTicks             *int64
	}
}

// A strict revision makes a stale tab, double finish or lost acknowledgement
// fail closed. The committed revision can always be reloaded from Launch.
func (s *Store) CheckpointChallenge(ctx context.Context, id string, p ChallengeCheckpoint) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	run, err := activeRun(ctx, tx, id)
	if err != nil {
		return err
	}
	if p.SessionID == "" || run.Session.ID != p.SessionID || run.Revision != p.Revision {
		return storage.ErrJournalConflict
	}
	if p.Finish {
		return finishChallengeDay(ctx, tx, run)
	}
	var cfg struct {
		Version  int
		Fill     challengeFill
		BySymbol json.RawMessage
	}
	var request struct {
		Fill struct {
			Config struct{ ExecutionModel json.RawMessage }
		}
	}
	if json.Unmarshal(p.Config, &request) != nil || request.Fill.Config.ExecutionModel != nil {
		return storage.ErrJournalConflict
	}
	if json.Unmarshal(p.Config, &cfg) != nil || cfg.Version != 1 || cfg.BySymbol != nil ||
		cfg.Fill.Config != run.Rules.Cost || cfg.Fill.LastTs != p.CursorTs || p.CursorTs > run.End ||
		(p.Status != model.SessionPaused && p.Status != model.SessionActive) {
		return storage.ErrJournalConflict
	}
	if err := checkChallengeJournal(ctx, tx, run, p, cfg.Fill); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE sessions SET cursor_ts=?,config_json=?,equity_cents=?,status=?,updated_at=unixepoch() WHERE id=?`,
		p.CursorTs, string(p.Config), cfg.Fill.EquityCents, p.Status, p.SessionID)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE challenge_days SET revision=revision+1 WHERE session_id=?`, p.SessionID); err != nil {
		return err
	}
	return tx.Commit()
}

func finishChallengeDay(ctx context.Context, tx *sql.Tx, run ChallengeRun) error {
	result, err := tx.ExecContext(ctx, `UPDATE sessions SET status='stopped',updated_at=unixepoch() WHERE id=?
	 AND cursor_ts=? AND status='paused' AND json_type(config_json,'$.fill.position')='null'
	 AND json_array_length(config_json,'$.fill.orders')=0`, run.Session.ID, run.End)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return studyConflict("Play through the last bar and save before finishing.")
	}
	if _, err := tx.ExecContext(ctx, `UPDATE challenges SET completed=completed+1 WHERE id=?`, run.ID); err != nil {
		return err
	}
	return tx.Commit()
}

func checkChallengeJournal(ctx context.Context, tx *sql.Tx, run ChallengeRun, p ChallengeCheckpoint, fill challengeFill) error {
	var cursor, net int64
	var count int
	err := tx.QueryRowContext(ctx, `SELECT s.cursor_ts,coalesce(sum(t.realized_cents),0),count(t.id)
	 FROM sessions s LEFT JOIN trades t ON t.session_id=s.id WHERE s.id=? GROUP BY s.id`,
		p.SessionID).Scan(&cursor, &net, &count)
	if err != nil {
		return err
	}
	if cursor > p.CursorTs || count != p.BaseCount || count+len(p.Trades) > run.Rules.MaxTrades {
		return storage.ErrJournalConflict
	}
	ids := make([]string, len(p.Trades))
	for i, t := range p.Trades {
		if t.SessionID != p.SessionID || t.Symbol != run.Rules.Symbol || t.EntryTs <= run.Session.StartTs ||
			t.ExitTs <= cursor || t.ExitTs > p.CursorTs || t.CreatedAt != t.ExitTs || !validChallengeTrade(run.Rules, t, net) {
			return storage.ErrJournalConflict
		}
		if _, err := uuid.Parse(t.ID); err != nil {
			return storage.ErrJournalConflict
		}
		cursor = t.ExitTs
		ids[i] = t.ID
		net += t.RealizedCents
	}
	if fill.RealizedCents != net || fill.EquityCents != run.Rules.Cost.StartingEquityCents+net+fill.UnrealizedCents ||
		!validChallengeExposure(run, fill, count+len(ids)) {
		return storage.ErrJournalConflict
	}
	if len(ids) == 0 {
		return nil
	}
	return writeTrades(ctx, tx, p.SessionID, p.Trades, ids, count, false)
}

func validChallengeTrade(r ChallengeRules, t model.Trade, prior int64) bool {
	if t.InitialRiskCents == nil || t.InitialStopTicks == nil || t.EntryCostCents == nil || t.StopSlippageCents == nil ||
		t.Qty < 1 || t.Qty > r.Cost.MaxContracts || t.FillTickValueCents != r.Cost.TickValueCents {
		return false
	}
	direction := int64(1)
	if t.Side == "short" {
		direction = -1
	}
	tick := t.Qty * r.Cost.TickValueCents
	fees := t.Qty * 2 * r.Cost.CommissionPerSideCents
	slip := tick * r.Cost.SlippageTicks
	initial := direction * (t.EntryPriceTicks - *t.InitialStopTicks) * tick
	allowed := min(r.RiskCents, r.LossCents+prior)
	if *t.EntryCostCents != t.EntryPriceTicks*tick || *t.InitialRiskCents != initial || initial <= 0 ||
		fees != t.FeesCents || slip != *t.StopSlippageCents || initial+fees+slip > allowed ||
		t.RealizedCents != direction*(t.ExitPriceTicks-t.EntryPriceTicks)*tick-fees {
		return false
	}
	for _, edit := range t.ProtectionAdjustments {
		if edit.Role == "stopLoss" && direction*(t.EntryPriceTicks-edit.PriceTicks)*tick+fees+slip > allowed {
			return false
		}
	}
	return true
}

func validChallengeExposure(run ChallengeRun, fill challengeFill, count int) bool {
	r := run.Rules
	if fill.LastTs == run.End || count >= r.MaxTrades || fill.RealizedCents <= -r.LossCents {
		return fill.Position == nil && len(fill.Orders) == 0
	}
	var entry, stop *challengeOrder
	for i, order := range fill.Orders {
		switch order.Role {
		case "entry":
			if entry != nil || !order.Active {
				return false
			}
			entry = &fill.Orders[i]
		case "stopLoss":
			if stop != nil || order.PriceTicks == nil || order.Type != "stop" {
				return false
			}
			stop = &fill.Orders[i]
		}
	}
	if fill.Position == nil {
		return len(fill.Orders) == 0 || (entry != nil && stop != nil && entry.Qty == stop.Qty &&
			entry.Side != stop.Side && !stop.Active && stop.ParentID == entry.ID)
	}
	pos := fill.Position
	qty := max(pos.Qty, -pos.Qty)
	if qty < 1 || qty > r.Cost.MaxContracts || pos.InitialStopTicks == nil || pos.EntryTs <= run.Session.StartTs ||
		pos.EntryTs > fill.LastTs || stop == nil || !stop.Active || stop.Qty != qty || (stop.Side == "sell") != (pos.Qty > 0) {
		return false
	}
	if entry != nil && (entry.Type != "market" || entry.Side != stop.Side || entry.Qty != qty) {
		return false
	}
	basis := pos.CostBasisCents * (pos.Qty / qty)
	initial := basis - *pos.InitialStopTicks*pos.Qty*r.Cost.TickValueCents
	current := basis - *stop.PriceTicks*pos.Qty*r.Cost.TickValueCents
	cost := qty * (2*r.Cost.CommissionPerSideCents + r.Cost.SlippageTicks*r.Cost.TickValueCents)
	return initial > 0 && max(initial, current)+cost <= min(r.RiskCents, r.LossCents+fill.RealizedCents)
}
