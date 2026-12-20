package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"market-replay/internal/model"
)

var timeframePattern = regexp.MustCompile(`^(\d+)(s|m|h|d|w|M)$`)

const maxSessionNameRunes = 80

func normalizeSessionName(value string) (string, error) {
	name := strings.TrimSpace(value)
	if utf8.RuneCountInString(name) > maxSessionNameRunes {
		return "", fmt.Errorf("%w: name must be at most %d characters", errBadRequest, maxSessionNameRunes)
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return "", fmt.Errorf("%w: name must not contain control characters", errBadRequest)
		}
	}
	return name, nil
}

func validTimeframe(value string) bool {
	match := timeframePattern.FindStringSubmatch(value)
	if match == nil {
		return false
	}
	multiplier, err := strconv.Atoi(match[1])
	if err != nil || multiplier < 1 {
		return false
	}
	switch match[2] {
	case "s":
		return multiplier%5 == 0 && multiplier <= 55
	case "m":
		return multiplier <= 1440
	case "h":
		return multiplier <= 12
	case "d":
		return multiplier <= 365
	case "w":
		return multiplier <= 52
	case "M":
		return multiplier <= 12
	default:
		return false
	}
}

type createSessionRequest struct {
	Symbol  string          `json:"symbol"`
	Tf      string          `json:"tf"`
	StartTs int64           `json:"startTs"`
	Config  json.RawMessage `json:"config"`
	Name    string          `json:"name"`
	// Kind and InitialBalanceCents are optional so pre-existing clients keep
	// working unchanged: an empty Kind defaults to model.SessionKindReplay
	// (see storage.Store.CreateSession), matching every session created
	// before analytics needed to tell replay and evaluation apart.
	Kind                string `json:"kind"`
	InitialBalanceCents *int64 `json:"initialBalanceCents"`
}

// handleCreateSession serves POST /api/v1/sessions -> {id}. The server
// assigns the id and the initial Active/zero-equity state (model.Session
// via storage.Store.CreateSession) — the client never supplies either.
func (s *Server) handleCreateSession(w http.ResponseWriter, r *http.Request) {
	var req createSessionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, fmt.Errorf("%w: invalid JSON body: %v", errBadRequest, err))
		return
	}
	if req.Symbol == "" || req.Tf == "" {
		writeError(w, fmt.Errorf("%w: symbol and tf are required", errBadRequest))
		return
	}
	if !validTimeframe(req.Tf) {
		writeError(w, fmt.Errorf("%w: tf must be 5-55s (multiple of 5), 1-1440m, 1-12h, 1-365d, 1-52w, or 1-12M", errBadRequest))
		return
	}
	if req.Kind != "" && !model.ValidSessionKind(req.Kind) {
		writeError(w, fmt.Errorf("%w: kind must be %q, %q, or %q", errBadRequest, model.SessionKindReplay, model.SessionKindEval, model.SessionKindLive))
		return
	}
	name, err := normalizeSessionName(req.Name)
	if err != nil {
		writeError(w, err)
		return
	}

	sess, err := s.Store.CreateSession(r.Context(), model.Session{
		Name: name, Symbol: req.Symbol, Tf: req.Tf, StartTs: req.StartTs, Config: req.Config,
		Kind: req.Kind, InitialBalanceCents: req.InitialBalanceCents,
	})
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"id": sess.ID})
}

func (s *Server) handleListSessions(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("summary") == "true" {
		summaries, err := listSessionSummaries(r.Context(), s.Store)
		if err != nil {
			writeError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, summaries)
		return
	}
	sessions, err := s.Store.ListSessions(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sessions)
}

func (s *Server) handleListDeletedSessions(w http.ResponseWriter, r *http.Request) {
	sessions, err := s.Store.ListDeletedSessions(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sessions)
}

func (s *Server) handleDeleteEmptySessions(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("empty") != "true" {
		writeError(w, fmt.Errorf("%w: empty=true is required", errBadRequest))
		return
	}
	deleted, err := s.Store.DeleteEmptySessions(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"deleted": deleted})
}

func (s *Server) handlePatchSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	r.Body = http.MaxBytesReader(w, r.Body, maxJournalBody)
	var patch model.SessionPatch
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		writeError(w, fmt.Errorf("%w: invalid JSON body: %v", errBadRequest, err))
		return
	}
	if patch.Status != nil && !model.ValidSessionStatus(*patch.Status) {
		writeError(w, fmt.Errorf("%w: status must be active, paused, or stopped", errBadRequest))
		return
	}
	if patch.Name != nil {
		name, err := normalizeSessionName(*patch.Name)
		if err != nil {
			writeError(w, err)
			return
		}
		patch.Name = &name
	}
	if patch.Config != nil && !json.Valid(*patch.Config) {
		writeError(w, fmt.Errorf("%w: config must be valid JSON", errBadRequest))
		return
	}
	if ts := patch.RewindFromTs; ts != nil && (patch.CursorTs == nil || *ts < 0 || *ts > 1<<32-1) {
		writeError(w, fmt.Errorf("%w: invalid replay rewind checkpoint", errBadRequest))
		return
	}
	if delta := patch.JournalAppend; delta != nil {
		if patch.CursorTs == nil || delta.BaseCount < 1 || delta.BaseCount > maxJournalTrades-len(delta.Trades) || len(delta.Trades) == 0 || delta.AfterID == "" {
			writeError(w, fmt.Errorf("%w: invalid journal segment", errBadRequest))
			return
		}
		if err := validateJournal(delta.Trades); err != nil {
			writeError(w, err)
			return
		}
		if err := s.captureEntries(r.Context(), delta.Trades); err != nil {
			writeErrorRespectingCancellation(w, err)
			return
		}
	}
	if err := s.Store.UpdateSession(r.Context(), id, patch); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleDeleteSession(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteSession(r.Context(), r.PathValue("id")); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRestoreSession(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.RestoreSession(r.Context(), r.PathValue("id")); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "restored"})
}

func (s *Server) handlePermanentlyDeleteSession(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.PermanentlyDeleteSession(r.Context(), r.PathValue("id")); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Limit the decoded transaction and also cap input before allocation. A full
// replacement can include an imported journal with protection adjustments.
var maxJournalTrades = 100_000

const maxJournalBody = 96 << 20

// validateJournal checks the journal against the same rules the client's own
// schema enforces when it reads the journal back. Legacy sequence IDs are
// scoped to the session; UUIDs survive a round trip.
func validateJournal(trades []model.Trade) error {
	if len(trades) > maxJournalTrades {
		return fmt.Errorf("%w: journal has %d trades, limit is %d", errBadRequest, len(trades), maxJournalTrades)
	}
	for index, t := range trades {
		switch {
		case t.Symbol == "":
			return fmt.Errorf("%w: trade at index %d has no symbol", errBadRequest, index)
		case t.Side != "long" && t.Side != "short":
			return fmt.Errorf("%w: trade at index %d has side %q, want long or short", errBadRequest, index, t.Side)
		case t.InitialRiskCents != nil && *t.InitialRiskCents < 0 || t.StopSlippageCents != nil && *t.StopSlippageCents < 0:
			return fmt.Errorf("%w: trade at index %d has negative risk or slippage", errBadRequest, index)
		case t.FillTickValueCents < 0:
			return fmt.Errorf("%w: trade at index %d has negative tick value", errBadRequest, index)
		case t.Qty < 1:
			return fmt.Errorf("%w: trade at index %d has quantity %d, want at least 1", errBadRequest, index, t.Qty)
		case t.EntryTs < 0 || t.ExitTs < 0:
			return fmt.Errorf("%w: trade at index %d has a negative timestamp", errBadRequest, index)
		case t.ExitTs < t.EntryTs:
			// Not merely odd: the journal is ordered and cursor-bounded by
			// exit_ts, so a trade that exits before it enters corrupts both.
			return fmt.Errorf("%w: trade at index %d exits at %d, before its entry at %d", errBadRequest, index, t.ExitTs, t.EntryTs)
		case t.ExitReason != "" && t.ExitReason != "manual" && t.ExitReason != "stopLoss" && t.ExitReason != "takeProfit":
			return fmt.Errorf("%w: trade at index %d has invalid exit reason %q", errBadRequest, index, t.ExitReason)
		}
		for adjustmentIndex, adjustment := range t.ProtectionAdjustments {
			if adjustment.Role != "stopLoss" && adjustment.Role != "takeProfit" {
				return fmt.Errorf("%w: trade at index %d adjustment %d has invalid role %q", errBadRequest, index, adjustmentIndex, adjustment.Role)
			}
			if adjustment.Ts < t.EntryTs || adjustment.Ts > t.ExitTs {
				return fmt.Errorf("%w: trade at index %d adjustment %d is outside the position lifetime", errBadRequest, index, adjustmentIndex)
			}
		}
	}
	return nil
}

// handleReplaceTrades serves PUT /api/v1/sessions/{id}/trades. The body is
// the session's complete journal as the client-side fill engine currently
// holds it, and it replaces whatever was stored.
//
// Full replacement handles rewinds and imports. Ordinary checkpoints can
// append with an expected tail in PATCH. Locked samples reject both paths.
func (s *Server) handleReplaceTrades(w http.ResponseWriter, r *http.Request) {
	sessionID := r.PathValue("id")
	r.Body = http.MaxBytesReader(w, r.Body, maxJournalBody)
	var trades []model.Trade
	if err := json.NewDecoder(r.Body).Decode(&trades); err != nil {
		writeError(w, fmt.Errorf("%w: invalid JSON body: %v", errBadRequest, err))
		return
	}
	if err := validateJournal(trades); err != nil {
		writeError(w, err)
		return
	}
	// Existence still matters: a journal with no session cannot be read back.
	if _, err := s.Store.GetSession(r.Context(), sessionID); err != nil {
		writeError(w, err)
		return
	}

	if err := s.captureEntries(r.Context(), trades); err != nil {
		writeErrorRespectingCancellation(w, err)
		return
	}
	if err := s.Store.ReplaceTrades(r.Context(), sessionID, trades); err != nil {
		writeError(w, err)
		return
	}
	if r.Header.Get("Prefer") == "return=minimal" {
		w.Header().Set("Preference-Applied", "return=minimal")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// Echoes the cursor-bounded view, i.e. what a read would return now — not
	// necessarily every row written, since a journal write can legitimately
	// arrive before the cursor patch that makes its newest trade visible.
	stored, err := s.Store.ListTrades(r.Context(), sessionID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, stored)
}

func (s *Server) handleListTrades(w http.ResponseWriter, r *http.Request) {
	sessionID := r.PathValue("id")
	trades, err := s.Store.ListTrades(r.Context(), sessionID)
	if err != nil {
		writeError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, trades)
}
