package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"sort"
	"time"

	"github.com/google/uuid"

	"market-replay/internal/model"
	"market-replay/internal/storage"
)

const challengeSchema = `
CREATE TABLE IF NOT EXISTS challenges (
 id TEXT PRIMARY KEY, rules TEXT NOT NULL CHECK(json_valid(rules)), seed INTEGER NOT NULL,
 total INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
 contaminated INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_challenge ON challenges((1)) WHERE completed<total;
CREATE TABLE IF NOT EXISTS challenge_days (
 challenge_id TEXT NOT NULL REFERENCES challenges(id), ordinal INTEGER NOT NULL,
 session_id TEXT UNIQUE REFERENCES sessions(id), start_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(challenge_id, ordinal)
);
`

// Ordinary session writes must not compete with versioned challenge checkpoints.
func rejectChallengeMutation(ctx context.Context, tx *sql.Tx, id string) error {
	var locked bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM challenge_days WHERE session_id=?)`, id).Scan(&locked); err != nil {
		return err
	}
	if locked {
		return storage.ErrJournalConflict
	}
	return nil
}

type ChallengeCost struct {
	Symbol                 string `json:"symbol"`
	TickValueCents         int64  `json:"tickValueCents"`
	CommissionPerSideCents int64  `json:"commissionPerSideCents"`
	SlippageTicks          int64  `json:"slippageTicks"`
	StartingEquityCents    int64  `json:"startingEquityCents"`
	MaxContracts           int64  `json:"maxContracts"`
}

type ChallengeRules struct {
	Name      string        `json:"name"`
	Mode      string        `json:"mode"`
	Symbol    string        `json:"symbol"`
	Feed      string        `json:"feed"`
	Digest    string        `json:"digest"`
	From      string        `json:"from"`
	To        string        `json:"to"`
	Open      string        `json:"open"`
	Close     string        `json:"close"`
	Count     int           `json:"count"`
	MaxTrades int           `json:"maxTrades"`
	RiskCents int64         `json:"riskCents"`
	LossCents int64         `json:"lossCents"`
	Cost      ChallengeCost `json:"cost"`
}

type ChallengeDay struct {
	Start, End, Range int64
	Month             string
	CompleteMonth     bool
}

type Challenge struct {
	ID           string         `json:"id"`
	Rules        ChallengeRules `json:"rules"`
	Completed    int            `json:"completed"`
	Seed         int64          `json:"seed,omitempty"`
	Contaminated bool           `json:"contaminated"`
}

func (s *Store) Challenges(ctx context.Context) ([]Challenge, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,rules,completed,CASE WHEN completed=total THEN seed ELSE 0 END,
	 contaminated FROM challenges ORDER BY rowid DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Challenge, 0)
	for rows.Next() {
		var item Challenge
		var data []byte
		if err := rows.Scan(&item.ID, &data, &item.Completed, &item.Seed, &item.Contaminated); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(data, &item.Rules); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// Include the whole observed span, not just the last cursor. No deleted_at
// predicate: archiving a replay never makes it fresh. Evaluate in the same
// single-writer transaction that reserves all days.
func seenDays(ctx context.Context, tx *sql.Tx, symbol string, zone *time.Location) (map[string]bool, error) {
	rows, err := tx.QueryContext(ctx, `SELECT min(s.start_ts,s.cursor_ts),max(s.start_ts,s.cursor_ts,coalesce(o.furthest,0))
	 FROM sessions s LEFT JOIN replay_observation o ON o.session_id=s.id
	 WHERE s.kind IN ('replay','eval') AND (s.symbol=? OR EXISTS (
	 SELECT 1 FROM json_each(s.config_json,'$.bySymbol') WHERE key=?))`, symbol, symbol)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	seen := make(map[string]bool)
	for rows.Next() {
		var start, end int64
		if err := rows.Scan(&start, &end); err != nil {
			return nil, err
		}
		if start <= 0 || end > 1<<32-1 {
			continue
		}
		first := time.Unix(start, 0).In(zone)
		day := time.Date(first.Year(), first.Month(), first.Day(), 0, 0, 0, 0, zone)
		for ; day.Unix() <= end; day = day.AddDate(0, 0, 1) {
			seen[day.Format(time.DateOnly)] = true
		}
	}
	return seen, rows.Err()
}

func drawDays(days []ChallengeDay, rules ChallengeRules, seen map[string]bool, zone *time.Location, seed int64) ([]ChallengeDay, error) {
	rng := rand.New(rand.NewPCG(uint64(seed), 1))
	available := make([]ChallengeDay, 0, len(days))
	blocked := make(map[string]bool)
	for _, d := range days {
		if seen[time.Unix(d.Start, 0).In(zone).Format(time.DateOnly)] {
			blocked[d.Month] = true
		} else {
			available = append(available, d)
		}
	}
	if rules.Mode == "month" {
		months := make([][]ChallengeDay, 0)
		for i := 0; i < len(available); {
			j := i + 1
			for j < len(available) && available[j].Month == available[i].Month {
				j++
			}
			if available[i].CompleteMonth && !blocked[available[i].Month] && j-i >= 15 {
				months = append(months, available[i:j])
			}
			i = j
		}
		if len(months) == 0 {
			return nil, studyConflict("No complete unseen month with at least 15 covered sessions. Widen the dates.")
		}
		return months[rng.IntN(len(months))], nil
	}
	if rules.Mode == "high" || rules.Mode == "low" {
		available = volatilityTail(available, rules.Mode)
	}
	if len(available) < rules.Count {
		return nil, studyConflict(fmt.Sprintf("Only %d unseen eligible sessions. Widen the dates or lower the count.", len(available)))
	}
	for i := range rules.Count {
		j := i + rng.IntN(len(available)-i)
		available[i], available[j] = available[j], available[i]
	}
	return available[:rules.Count], nil
}

func volatilityTail(days []ChallengeDay, mode string) []ChallengeDay {
	if len(days) < 3 {
		return nil
	}
	sort.SliceStable(days, func(i, j int) bool { return days[i].Range < days[j].Range })
	n := len(days) / 3
	if days[n-1].Range == days[len(days)-n].Range {
		return nil
	}
	if mode == "high" {
		return days[len(days)-n:]
	}
	return days[:n]
}

func (s *Store) DrawChallenge(ctx context.Context, rules ChallengeRules, pool []ChallengeDay, zone *time.Location, seed int64) (string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var active bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM challenges WHERE completed<total)`).Scan(&active); err != nil {
		return "", err
	}
	if active {
		return "", studyConflict("Finish the active challenge before drawing again.")
	}
	seen, err := seenDays(ctx, tx, rules.Symbol, zone)
	if err != nil {
		return "", err
	}
	draw, err := drawDays(pool, rules, seen, zone, seed)
	if err != nil {
		return "", err
	}
	rules.Count = len(draw)
	payload, err := json.Marshal(rules)
	if err != nil {
		return "", err
	}
	id := uuid.NewString()
	_, err = tx.ExecContext(ctx, `INSERT INTO challenges (id,rules,seed,total,created_at) VALUES (?,?,?,?,unixepoch())`,
		id, string(payload), seed, len(draw))
	if err != nil {
		return "", err
	}
	for i, day := range draw {
		_, err = tx.ExecContext(ctx, `INSERT INTO challenge_days(challenge_id,ordinal,start_ts,end_ts) VALUES(?,?,?,?)`,
			id, i, day.Start, day.End)
		if err != nil {
			return "", err
		}
	}
	return id, tx.Commit()
}

type ChallengeRun struct {
	Challenge
	Session    model.Session `json:"session"`
	End        int64         `json:"end"`
	Revision   int64         `json:"revision"`
	TradeCount int           `json:"tradeCount"`
}

func activeRun(ctx context.Context, tx *sql.Tx, id string) (ChallengeRun, error) {
	run := ChallengeRun{Challenge: Challenge{ID: id}}
	var payload []byte
	err := tx.QueryRowContext(ctx, `SELECT c.rules,c.completed,coalesce(d.session_id,''),d.start_ts,d.end_ts,d.revision,c.contaminated
	 FROM challenges c JOIN challenge_days d ON c.id=d.challenge_id AND c.completed=d.ordinal WHERE c.id=?`, id).
		Scan(&payload, &run.Completed, &run.Session.ID, &run.Session.StartTs, &run.End, &run.Revision, &run.Contaminated)
	if errors.Is(err, sql.ErrNoRows) {
		return run, storage.ErrJournalConflict
	}
	if err != nil {
		return run, err
	}
	err = json.Unmarshal(payload, &run.Rules)
	return run, err
}

// Instantiate just the current day. Future dates have no addressable session
// or workspace. Reopening a tab invalidates the previous writer's revision.
func (s *Store) LaunchChallenge(ctx context.Context, id string, zone *time.Location) (ChallengeRun, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return ChallengeRun{}, err
	}
	defer tx.Rollback()
	run, err := activeRun(ctx, tx, id)
	if err != nil {
		return run, err
	}
	if run.Session.ID == "" {
		if err := createChallengeSession(ctx, tx, &run, zone); err != nil {
			return run, err
		}
	}
	run.Revision++
	_, err = tx.ExecContext(ctx, `UPDATE challenge_days SET session_id=?,revision=? WHERE challenge_id=? AND ordinal=?`,
		run.Session.ID, run.Revision, id, run.Completed)
	if err != nil {
		return run, err
	}
	run.Session, err = scanSession(tx.QueryRowContext(ctx, `SELECT id,name,symbol,tf,start_ts,cursor_ts,equity_cents,status,
	 kind,initial_balance_cents,config_json,created_at,updated_at FROM sessions WHERE id=?`, run.Session.ID))
	if err != nil {
		return run, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM trades WHERE session_id=?`, run.Session.ID).Scan(&run.TradeCount); err != nil {
		return run, err
	}
	return run, tx.Commit()
}

func createChallengeSession(ctx context.Context, tx *sql.Tx, run *ChallengeRun, zone *time.Location) error {
	rules := run.Rules
	seen, err := seenDays(ctx, tx, rules.Symbol, zone)
	if err != nil {
		return err
	}
	if seen[time.Unix(run.Session.StartTs, 0).In(zone).Format(time.DateOnly)] {
		run.Contaminated = true
		if _, err := tx.ExecContext(ctx, `UPDATE challenges SET contaminated=1 WHERE id=?`, run.ID); err != nil {
			return err
		}
	}
	run.Session.ID = uuid.NewString()
	initial := rules.Cost.StartingEquityCents
	payload, err := json.Marshal(map[string]any{"version": 1, "fill": map[string]any{
		"config": rules.Cost, "lastTs": run.Session.StartTs, "position": nil, "orders": []any{},
		"realizedCents": 0, "unrealizedCents": 0, "equityCents": initial, "sequence": 0,
	}})
	if err != nil {
		return err
	}
	name := fmt.Sprintf("%s · %d/%d", rules.Name, run.Completed+1, rules.Count)
	_, err = tx.ExecContext(ctx, `INSERT INTO sessions(id,name,symbol,tf,start_ts,cursor_ts,equity_cents,status,kind,
	 initial_balance_cents,config_json,created_at,updated_at) VALUES(?,?,?,'1m',?,?,?,'paused','replay',?,?,unixepoch(),unixepoch())`,
		run.Session.ID, name, rules.Symbol, run.Session.StartTs, run.Session.StartTs, initial, initial, string(payload))
	return err
}

func (s *Store) ChallengeResults(ctx context.Context, id string) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT d.session_id FROM challenge_days d JOIN challenges c ON d.challenge_id=c.id
	 WHERE c.id=? AND c.completed=c.total ORDER BY d.ordinal`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]string, 0)
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		ids = append(ids, key)
	}
	if len(ids) == 0 {
		return nil, storage.ErrJournalConflict
	}
	return ids, rows.Err()
}
