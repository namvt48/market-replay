package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"market-replay/internal/bars"
)

var imageRef = regexp.MustCompile(`^/api/v1/images/[A-Za-z0-9_-]+$`)

type studyCost struct {
	ExecutionModel         *executionAssumptions
	Symbol                 string
	TickValueCents         *int64
	CommissionPerSideCents *int64
	SlippageTicks          *float64
}

func (c *studyCost) valid() bool {
	return c != nil && c.Symbol != "" && c.TickValueCents != nil && *c.TickValueCents > 0 && c.CommissionPerSideCents != nil && *c.CommissionPerSideCents >= 0 && c.SlippageTicks != nil && *c.SlippageTicks >= 0 && c.ExecutionModel.valid()
}

type studyRecord struct {
	PlaybookID, Mood, Pitfalls, Example, Status                          string
	Rules                                                                []string
	Checks                                                               []bool
	Condition                                                            [][]string
	DiscoveryThrough                                                     int64
	Payload                                                              string
	Type, ID, SessionID, ExperimentID                                    string
	Strategy, Version, Hypothesis, Entry, Invalidation, Exit, Exclusions string
	MinDays, MaxDrawdownCents                                            int64
	MinR                                                                 *float64
	Phase, Tf, Feed, Dataset                                             string
	Policy                                                               json.RawMessage
	StartTs, Seed                                                        int64
	Cost                                                                 *studyCost
	Criteria, Symbol, Side, Setup, Thesis, Disposition, Captured         string
	CursorTs, Confidence, RiskCents                                      int64
	PriorTrades, PriorNetCents, CloseTicks                               *int64
	Bar                                                                  struct {
		Ts                             int64
		OpenTicks, LowTicks, HighTicks *int64
		Volume                         *float64
	}
}

func nonempty(values ...string) bool {
	for _, v := range values {
		if strings.TrimSpace(v) == "" || len(v) > 4000 {
			return false
		}
	}
	return true
}
func (item *studyRecord) validOpportunity() bool {
	switch item.Disposition {
	case "Planned", "Skipped", "Missed", "Invalidated", "Rule violation":
	default:
		return false
	}
	b := item.Bar
	return nonempty(item.SessionID, item.Setup, item.Thesis) && item.CursorTs > 0 && item.Confidence >= 1 && item.Confidence <= 5 && item.RiskCents > 0 &&
		(item.Side == "long" || item.Side == "short") && (item.Captured == "" || imageRef.MatchString(item.Captured)) &&
		item.PriorTrades != nil && *item.PriorTrades >= 0 && item.PriorNetCents != nil && item.CloseTicks != nil && item.Cost.valid() && item.Symbol == item.Cost.Symbol &&
		b.Ts > 0 && b.Ts <= item.CursorTs && b.OpenTicks != nil && b.LowTicks != nil && b.HighTicks != nil && b.Volume != nil
}
func (s *Server) validateStudy(r *http.Request, data []byte) error {
	var item studyRecord
	invalid := fmt.Errorf("%w: invalid study fields", errBadRequest)
	if json.Unmarshal(data, &item) != nil || len(item.SessionID) > 100 || len(item.ExperimentID) > 100 {
		return invalid
	}
	switch item.Type {
	case "experiment":
		if len(item.Condition) > 10 || (len(item.Condition) > 0) != (item.DiscoveryThrough > 0) {
			return invalid
		}
		for _, pair := range item.Condition {
			if len(pair) != 2 || !nonempty(pair...) || len([]rune(pair[0])) > 100 || len([]rune(pair[1])) > 100 {
				return invalid
			}
		}
		if !nonempty(item.Strategy, item.Version, item.Hypothesis, item.Entry, item.Invalidation, item.Exit, item.Exclusions) || item.MinDays < 2 || item.MaxDrawdownCents <= 0 || item.MinR == nil || *item.MinR < 0 {
			return invalid
		}
	case "playbook":
		if !nonempty(item.Strategy, item.Setup, item.Version, item.Hypothesis, item.Entry, item.Invalidation, item.Exit, item.Exclusions, item.Pitfalls) || len(item.Version) > 100 || len(item.Rules) == 0 || len(item.Rules) > 30 || !nonempty(item.Rules...) || item.Example != "" && !imageRef.MatchString(item.Example) {
			return invalid
		}
		switch item.Status {
		case "Draft", "Testing", "Approved", "Retired":
		default:
			return invalid
		}
	case "opportunity":
		switch item.Mood {
		case "", "Calm", "Focused", "Anxious", "Frustrated", "FOMO", "Fatigued":
		default:
			return invalid
		}
		if (item.PlaybookID == "") != (item.Checks == nil) || len(item.Checks) > 30 || len(item.PlaybookID) > 100 {
			return invalid
		}
		var plan struct {
			Policy *struct{ EntryTicks, StopTicks, TargetTicks, Qty, ExpiresTs int64 }
		}
		if json.Unmarshal(data, &plan) != nil {
			return invalid
		}
		if p := plan.Policy; p != nil {
			long := p.StopTicks < p.EntryTicks && p.EntryTicks < p.TargetTicks
			short := p.StopTicks > p.EntryTicks && p.EntryTicks > p.TargetTicks
			if p.Qty < 1 || p.Qty > 100000 || p.ExpiresTs <= item.CursorTs || p.ExpiresTs-item.CursorTs > 86400 || !(long && item.Side == "long" || short && item.Side == "short") {
				return invalid
			}
		}
		if !item.validOpportunity() {
			return invalid
		}
	case "result":
		if !nonempty(item.ExperimentID) || len(item.Payload) > 30000 || !json.Valid([]byte(item.Payload)) {
			return invalid
		}
	case "filter":
		if !nonempty(item.ExperimentID, item.Criteria) {
			return invalid
		}
	case "reveal":
		if !nonempty(item.ExperimentID) || item.ID != "reveal-"+item.ExperimentID {
			return invalid
		}
	case "assignment":
		var rule string
		if !nonempty(item.ExperimentID, item.SessionID, item.Tf, item.Dataset) || item.ID != "session-"+item.SessionID || item.Seed != 20250816 || json.Unmarshal(item.Policy, &rule) != nil || rule != "ledger-v2/stop-first" || item.StartTs <= 0 {
			return invalid
		}
		switch item.Phase {
		case "Discovery", "Validation", "Holdout", "Forward":
		default:
			return invalid
		}
		if item.Feed != "5s" && item.Feed != "1m" || item.Cost != nil && !item.Cost.valid() || item.Cost == nil && item.Phase != "Discovery" {
			return invalid
		}
		sess, err := s.Store.GetSession(r.Context(), item.SessionID)
		if err != nil {
			return err
		}
		if sess.StartTs != item.StartTs || sess.Tf != item.Tf || sess.Kind != "replay" {
			return invalid
		}
		if item.Dataset == "external" && item.Phase == "Discovery" {
			return nil
		}
		if item.Cost != nil && item.Cost.Symbol != sess.Symbol {
			return invalid
		}
		if item.Feed == "1m" {
			err := s.Registry.WithDataset(sess.Symbol, "5s", func(*bars.BarFile, *bars.Calendar, string) error { return nil })
			if err == nil {
				return invalid
			}
			if !errors.Is(err, bars.ErrUnknownSymbolTF) {
				return err
			}
		}
		return s.Registry.WithDataset(sess.Symbol, item.Feed, func(f *bars.BarFile, _ *bars.Calendar, _ string) error {
			if item.Dataset != f.ContentDigest() {
				return fmt.Errorf("%w: the feed has changed", errBadRequest)
			}
			return nil
		})
	default:
		return invalid
	}
	return nil
}
