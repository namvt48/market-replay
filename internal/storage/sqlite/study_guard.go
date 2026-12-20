package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"

	"market-replay/internal/storage"
)

// The enrollment check and insert share the single-writer transaction. In
// particular, the client cannot claim a fresh holdout after undoing a trade.
type studyLink struct {
	PlaybookID, Setup                                                        string
	Checks                                                                   []bool
	Type, ID, SessionID, ExperimentID, Strategy, Version, Phase, Disposition string
	CursorTs                                                                 int64
	Cost                                                                     *costPin
}
type costPin struct {
	ExecutionModel                         map[string]any
	Symbol                                 string
	CommissionPerSideCents, TickValueCents int64
	SlippageTicks                          float64
}

func studyConflict(reason string) error {
	return fmt.Errorf("%w: %s", storage.ErrJournalConflict, reason)
}
func requireStudy(ctx context.Context, tx *sql.Tx, query string, args ...any) error {
	var ok bool
	if err := tx.QueryRowContext(ctx, query, args...).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return studyConflict("study enrollment or disclosure requirements not met")
	}
	return nil
}
func writeStudy(ctx context.Context, tx *sql.Tx, key string, version int64, body json.RawMessage) error {
	var x studyLink
	if err := json.Unmarshal(body, &x); err != nil {
		return err
	}
	var previous string
	err := tx.QueryRowContext(ctx, `SELECT payload FROM journal_records WHERE kind='research' AND key=?`, key).Scan(&previous)
	if err == nil {
		if previous == string(body) {
			return nil
		}
		return studyConflict("this record is locked")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if err := x.check(ctx, tx); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO journal_records(kind,key,version,payload) VALUES('research',?,?,?)`, key, version, string(body))
	return err
}
func (x studyLink) check(ctx context.Context, tx *sql.Tx) error {
	switch x.Type {
	case "experiment":
		return requireStudy(ctx, tx, `SELECT NOT EXISTS(SELECT 1 FROM journal_records WHERE kind='research' AND json_extract(payload,'$.type')='experiment' AND lower(trim(json_extract(payload,'$.strategy')))=lower(?) AND lower(trim(json_extract(payload,'$.version')))=lower(?))`, strings.TrimSpace(x.Strategy), strings.TrimSpace(x.Version))
	case "playbook":
		return requireStudy(ctx, tx, `SELECT NOT EXISTS(SELECT 1 FROM journal_records WHERE kind='research' AND json_extract(payload,'$.type')='playbook' AND lower(trim(json_extract(payload,'$.strategy')))=lower(trim(?)) AND lower(trim(json_extract(payload,'$.setup')))=lower(trim(?)) AND lower(trim(json_extract(payload,'$.version')))=lower(trim(?)))`, x.Strategy, x.Setup, x.Version)
	case "opportunity":
		if x.PlaybookID != "" {
			if err := requireStudy(ctx, tx, `SELECT EXISTS(SELECT 1 FROM journal_records WHERE kind='research' AND key=? AND json_extract(payload,'$.type')='playbook' AND json_extract(payload,'$.status')!='Retired' AND json_extract(payload,'$.setup')=? AND json_array_length(payload,'$.rules')=?)`, x.PlaybookID, x.Setup, len(x.Checks)); err != nil {
				return err
			}
		}
		return requireStudy(ctx, tx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE id=? AND kind='replay' AND deleted_at IS NULL AND status='active' AND start_ts<=? AND cursor_ts<=?)`, x.SessionID, x.CursorTs, x.CursorTs)
	}
	if err := requireStudy(ctx, tx, `SELECT EXISTS(SELECT 1 FROM journal_records WHERE kind='research' AND key=? AND json_extract(payload,'$.type')='experiment')`, x.ExperimentID); err != nil {
		return err
	}
	switch x.Type {
	case "reveal":
		return requireStudy(ctx, tx, `SELECT COUNT(*)>0 AND COUNT(*)=COUNT(CASE WHEN s.status='stopped' AND s.deleted_at IS NULL AND EXISTS(SELECT 1 FROM trades t WHERE t.session_id=s.id AND t.exit_ts<=s.cursor_ts) THEN 1 END)
 FROM journal_records j LEFT JOIN sessions s ON s.id=json_extract(j.payload,'$.sessionId')
 WHERE j.kind='research' AND json_extract(j.payload,'$.type')='assignment' AND json_extract(j.payload,'$.phase')='Holdout' AND json_extract(j.payload,'$.experimentId')=?`, x.ExperimentID)
	case "filter", "result":
		return nil
	case "assignment":
		if err := requireStudy(ctx, tx, `SELECT NOT EXISTS(SELECT 1 FROM replay_branches WHERE session_id=? OR (parent_id=? AND ?<>'Discovery'))`, x.SessionID, x.SessionID, x.Phase); err != nil {
			return err
		}
		if err := rejectChallengeMutation(ctx, tx, x.SessionID); err != nil {
			return err
		}
		if x.Phase != "Forward" {
			if err := requireStudy(ctx, tx, `SELECT NOT EXISTS(SELECT 1 FROM journal_records WHERE kind='research' AND key=?)`, "reveal-"+x.ExperimentID); err != nil {
				return err
			}
		}
		if x.Phase == "Discovery" {
			return nil
		}
		if err := requireStudy(ctx, tx, `SELECT NOT EXISTS(SELECT 1 FROM journal_records j JOIN sessions s ON s.id=? WHERE j.kind='research' AND j.key=? AND json_extract(j.payload,'$.discoveryThrough')/86400>=s.start_ts/86400)`, x.SessionID, x.ExperimentID); err != nil {
			return err
		}
		return x.checkFresh(ctx, tx)
	}
	return studyConflict("unknown record")
}

// A closed confirmatory sample cannot be resumed or rewritten after its
// results have been seen. Discovery and standalone practice stay editable.
func rejectFinishedSample(ctx context.Context, tx *sql.Tx, id string) error {
	var locked bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM journal_records j JOIN sessions s ON s.id=?
 WHERE j.kind='research' AND j.key='session-'||s.id AND s.status='stopped'
 AND json_extract(j.payload,'$.phase') IN ('Validation','Holdout','Forward'))`, id).Scan(&locked)
	if err != nil {
		return err
	}
	if locked {
		return studyConflict("closed research sample: start a separate replay")
	}
	return nil
}

func checkStudyCheckpoint(ctx context.Context, tx *sql.Tx, id, status string, cfg json.RawMessage) error {
	var payload string
	err := tx.QueryRowContext(ctx, `SELECT payload FROM journal_records WHERE kind='research' AND key=?
 AND json_extract(payload,'$.phase') IN ('Validation','Holdout','Forward')`, "session-"+id).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var pin studyLink
	if err := json.Unmarshal([]byte(payload), &pin); err != nil {
		return err
	}
	var state struct {
		Fill struct {
			Config   costPin
			Position *json.RawMessage
			Orders   []json.RawMessage
		}
		BySymbol map[string]json.RawMessage
	}
	if json.Unmarshal(cfg, &state) != nil || pin.Cost == nil {
		return studyConflict("missing execution costs")
	}
	cost := state.Fill.Config
	if raw, ok := state.BySymbol[pin.Cost.Symbol]; ok {
		var pinned struct{ Config costPin }
		if err := json.Unmarshal(raw, &pinned); err != nil {
			return studyConflict("missing pinned fill")
		}
		cost = pinned.Config
	}
	if !reflect.DeepEqual(cost, *pin.Cost) {
		return studyConflict("this experiment requires its original symbol and costs")
	}
	if status == "stopped" {
		for _, raw := range state.BySymbol {
			var fill struct {
				Position *json.RawMessage
				Orders   []json.RawMessage
			}
			if json.Unmarshal(raw, &fill) != nil || fill.Position != nil || len(fill.Orders) > 0 {
				return studyConflict("close positions and cancel orders before finishing a sample")
			}
		}
	}
	if status == "stopped" && (state.Fill.Position != nil || len(state.Fill.Orders) > 0) {
		return studyConflict("close positions and cancel orders before finishing a sample")
	}
	return nil
}

func (x studyLink) checkFresh(ctx context.Context, tx *sql.Tx) error {
	var cfg []byte
	err := tx.QueryRowContext(ctx, `SELECT config_json FROM sessions s WHERE s.id=? AND s.kind='replay' AND s.status<>'stopped' AND s.cursor_ts=s.start_ts AND deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM trades WHERE session_id=s.id) AND NOT EXISTS(SELECT 1 FROM journal_revisions WHERE session_id=s.id)
 AND NOT EXISTS(SELECT 1 FROM replay_observation WHERE session_id=s.id AND (rewound OR furthest>s.start_ts))
 AND NOT EXISTS(SELECT 1 FROM journal_records j WHERE j.kind='research' AND json_extract(j.payload,'$.sessionId')=s.id)
 AND NOT EXISTS(SELECT 1 FROM sessions p WHERE p.id<>s.id AND p.symbol=s.symbol AND p.kind='replay' AND max(p.cursor_ts,COALESCE((SELECT furthest FROM replay_observation WHERE session_id=p.id),0))>=s.start_ts AND p.start_ts<=s.start_ts AND (p.start_ts<p.cursor_ts OR EXISTS(SELECT 1 FROM replay_observation WHERE session_id=p.id AND rewound)))`, x.SessionID).Scan(&cfg)
	if errors.Is(err, sql.ErrNoRows) {
		return studyConflict("use an untouched replay outside previous samples")
	}
	if err != nil {
		return err
	}
	var runtime struct {
		Fill struct {
			Config   costPin
			Orders   []json.RawMessage
			Position *json.RawMessage
			Sequence int64
		}
	}
	if json.Unmarshal(cfg, &runtime) != nil || x.Cost == nil || !reflect.DeepEqual(runtime.Fill.Config, *x.Cost) || runtime.Fill.Position != nil || len(runtime.Fill.Orders) > 0 || runtime.Fill.Sequence > 0 {
		return studyConflict("unavailable costs or existing executions")
	}
	return nil
}

// HoldoutSealed keeps sealed reports out of every analytics handler, not just the Lab tab.
func (s *Store) HoldoutSealed(ctx context.Context, id string) (bool, error) {
	var sealed bool
	err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM journal_records a WHERE a.kind='research' AND a.key=? AND json_extract(a.payload,'$.phase')='Holdout'
 AND NOT EXISTS(SELECT 1 FROM journal_records r WHERE r.kind='research' AND r.key='reveal-'||json_extract(a.payload,'$.experimentId'))) OR EXISTS(SELECT 1 FROM challenge_days WHERE session_id=?) OR EXISTS(SELECT 1 FROM replay_branches WHERE session_id=?)`, "session-"+id, id, id).Scan(&sealed)
	return sealed, err
}
