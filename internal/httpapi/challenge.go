package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"time"
	"unicode/utf8"

	"market-replay/internal/bars"
	"market-replay/internal/econ"
	"market-replay/internal/model"
	"market-replay/internal/storage"
	"market-replay/internal/storage/sqlite"
)

type challengeStore interface {
	Challenges(context.Context) ([]sqlite.Challenge, error)
	DrawChallenge(context.Context, sqlite.ChallengeRules, []sqlite.ChallengeDay, *time.Location, int64) (string, error)
	LaunchChallenge(context.Context, string, *time.Location) (sqlite.ChallengeRun, error)
	CheckpointChallenge(context.Context, string, sqlite.ChallengeCheckpoint) error
	ChallengeResults(context.Context, string) ([]string, error)
}

func (s *Server) registerChallengeRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/challenges", s.handleChallenges)
	mux.HandleFunc("POST /api/v1/challenges", s.handleChallenges)
	mux.HandleFunc("POST /api/v1/challenges/{id}/launch", s.handleChallenges)
	mux.HandleFunc("PATCH /api/v1/challenges/{id}", s.handleChallenges)
	mux.HandleFunc("GET /api/v1/challenges/{id}/results", s.handleChallenges)
}

func (s *Server) handleChallenges(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	store, ok := s.Store.(challengeStore)
	if !ok || contextZoneErr != nil || s.Registry == nil {
		writeError(w, fmt.Errorf("challenge storage, clock or data unavailable"))
		return
	}
	id := r.PathValue("id")
	var value any
	var err error
	switch {
	case r.Method == http.MethodPatch:
		err = s.checkpointChallenge(r, store, id)
	case r.Method == http.MethodPost && id == "":
		value, err = s.drawChallenge(r, store)
	case r.Method == http.MethodPost:
		value, err = s.launchChallenge(r.Context(), store, id)
	case id == "":
		value, err = store.Challenges(r.Context())
	default:
		value, err = s.challengeResults(r.Context(), store, id)
	}
	if err != nil {
		writeErrorRespectingCancellation(w, err)
		return
	}
	if value == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusOK, value)
}

func (s *Server) checkpointChallenge(r *http.Request, store challengeStore, id string) error {
	body, err := readLimitedBody(r, 2<<20)
	if err != nil {
		return err
	}
	var p sqlite.ChallengeCheckpoint
	if json.Unmarshal(body, &p) != nil || len(p.Trades) > 50 || (p.Finish && len(p.Trades) > 0) {
		return fmt.Errorf("%w: invalid challenge checkpoint", errBadRequest)
	}
	if err := validateJournal(p.Trades); err != nil {
		return err
	}
	if err := s.captureEntries(r.Context(), p.Trades); err != nil {
		return err
	}
	return store.CheckpointChallenge(r.Context(), id, p)
}

func (s *Server) launchChallenge(ctx context.Context, store challengeStore, id string) (sqlite.ChallengeRun, error) {
	run, err := store.LaunchChallenge(ctx, id, contextNY)
	if err != nil {
		return run, err
	}
	version, err := s.Registry.Version(run.Rules.Symbol, run.Rules.Feed)
	if err == nil && run.Rules.Digest != version {
		err = fmt.Errorf("%w: restore the original local feed to resume", storage.ErrJournalConflict)
	}
	return run, err
}

type challengeResult struct {
	StartTs int64         `json:"startTs"`
	Trades  []model.Trade `json:"trades"`
}

func (s *Server) challengeResults(ctx context.Context, store challengeStore, id string) ([]challengeResult, error) {
	ids, err := store.ChallengeResults(ctx, id)
	if err != nil {
		return nil, err
	}
	out := make([]challengeResult, 0, len(ids))
	for _, key := range ids {
		sess, err := s.Store.GetSession(ctx, key)
		if err != nil {
			return nil, err
		}
		trades, err := s.Store.ListTrades(ctx, key)
		if err != nil {
			return nil, err
		}
		out = append(out, challengeResult{StartTs: sess.StartTs, Trades: trades})
	}
	return out, nil
}

func (s *Server) drawChallenge(r *http.Request, store challengeStore) (string, error) {
	body, err := readLimitedBody(r, 4096)
	if err != nil {
		return "", err
	}
	var rules sqlite.ChallengeRules
	if json.Unmarshal(body, &rules) != nil {
		return "", fmt.Errorf("%w: invalid challenge rules", errBadRequest)
	}
	if err := s.prepareChallenge(&rules); err != nil {
		return "", err
	}
	var pool []sqlite.ChallengeDay
	first, e1 := time.ParseInLocation(time.DateOnly, rules.From, contextNY)
	last, e2 := time.ParseInLocation(time.DateOnly, rules.To, contextNY)
	if e1 != nil || e2 != nil || first.After(last) || last.After(first.AddDate(30, 0, 0)) {
		return "", fmt.Errorf("%w: invalid challenge dates", errBadRequest)
	}
	err = s.Registry.WithRange(r.Context(), rules.Symbol, rules.Feed, first.AddDate(0, 0, -7).Unix(), last.AddDate(0, 0, 7).Unix(), func(f *bars.BarFile, _ *bars.Calendar, _ string) error {
		rules.Digest = f.ContentDigest()
		var err error
		pool, err = s.challengePool(r.Context(), f, rules)
		return err
	})
	if err != nil {
		return "", err
	}
	return store.DrawChallenge(r.Context(), rules, pool, contextNY, randomSeed())
}

func (s *Server) prepareChallenge(r *sqlite.ChallengeRules) error {
	name, err := normalizeSessionName(r.Name)
	if err != nil || name == "" || utf8.RuneCountInString(name) > 60 {
		return fmt.Errorf("%w: choose a name of 1–60 characters", errBadRequest)
	}
	r.Name = name
	switch r.Mode {
	case "random", "month", "high", "low", "news", "rules":
	case "prop":
		if r.MaxTrades > 3 || r.RiskCents > 25000 || r.LossCents > 75000 {
			return fmt.Errorf("%w: prop limits are 3 trades, $250 per trade and $750 per day", errBadRequest)
		}
	default:
		return fmt.Errorf("%w: choose a challenge mode", errBadRequest)
	}
	if r.Count < 1 || r.Count > 250 || r.MaxTrades < 1 || r.MaxTrades > 50 ||
		r.RiskCents < 1 || r.RiskCents > r.LossCents || r.LossCents > 5000000 {
		return fmt.Errorf("%w: invalid count or risk limits", errBadRequest)
	}
	for _, meta := range s.Registry.Symbols() {
		if meta.Symbol != r.Symbol {
			continue
		}
		r.Feed = "1m"
		if _, ok := meta.Ranges["5s"]; ok {
			r.Feed = "5s"
		}
		r.Cost = sqlite.ChallengeCost{Symbol: r.Symbol, TickValueCents: int64(math.Round(meta.TickSize * meta.PointValue * 100)),
			CommissionPerSideCents: int64(math.Round(meta.CommissionPerSide * 100)), SlippageTicks: int64(meta.DefaultSlippageTicks),
			StartingEquityCents: 5000000, MaxContracts: 1000}
		if r.Cost.TickValueCents < 1 || meta.Currency != "USD" {
			return fmt.Errorf("%w: select a USD instrument with a cent-valued tick", errBadRequest)
		}
		return nil
	}
	return bars.ErrUnknownSymbolTF
}

func (s *Server) challengePool(ctx context.Context, f *bars.BarFile, rules sqlite.ChallengeRules) ([]sqlite.ChallengeDay, error) {
	from, e1 := time.ParseInLocation(time.DateOnly, rules.From, contextNY)
	to, e2 := time.ParseInLocation(time.DateOnly, rules.To, contextNY)
	open, e3 := time.Parse("15:04", rules.Open)
	closeAt, e4 := time.Parse("15:04", rules.Close)
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil || from.After(to) || from.Unix() < 0 || to.Unix() > 1<<32-1 ||
		closeAt.Sub(open) < 3*time.Minute || to.After(from.AddDate(30, 0, 0)) {
		return nil, fmt.Errorf("%w: choose up to 30 years and at least 3 minutes within one New York day", errBadRequest)
	}
	pool := make([]sqlite.ChallengeDay, 0)
	incomplete := make(map[string]bool)
	for day := from; !day.After(to); day = day.AddDate(0, 0, 1) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if day.Weekday() == time.Saturday || day.Weekday() == time.Sunday {
			continue
		}
		start := day.Add(time.Duration(open.Hour()*60+open.Minute()) * time.Minute).Unix()
		end := start + int64(closeAt.Sub(open)/time.Second)
		d, ok := coveredDay(f, start, end, rules)
		month := day.Format("2006-01")
		if !ok {
			if i := f.IndexAtOrAfter(start); i < f.Count() && f.TsAt(i) < end {
				incomplete[month] = true
			}
			continue
		}
		if rules.Mode == "news" {
			news, err := s.newsDay(day, start)
			if err != nil {
				return nil, err
			}
			if !news {
				continue
			}
		}
		d.Month = month
		first := day.AddDate(0, 0, 1-day.Day())
		d.CompleteMonth = !from.After(first) && !to.Before(first.AddDate(0, 1, -1)) &&
			f.TsAt(0) <= first.Unix() && f.TsAt(f.Count()-1) >= first.AddDate(0, 1, -1).Unix()
		pool = append(pool, d)
	}
	for i := range pool {
		pool[i].CompleteMonth = pool[i].CompleteMonth && !incomplete[pool[i].Month]
	}
	return pool, nil
}

// Require every minute to be represented. A missing 5s print inside the
// minute is not a synthetic trade. Force flatten at the last real bar open.
func coveredDay(f *bars.BarFile, start, end int64, rules sqlite.ChallengeRules) (sqlite.ChallengeDay, bool) {
	first, after := f.IndexAtOrAfter(start), f.IndexAtOrAfter(end)
	day := sqlite.ChallengeDay{Start: start}
	if after-first < 3 || f.TsAt(first) != start || f.TsAt(after-1) < end-60 {
		return day, false
	}
	day.End = f.TsAt(after - 1)
	previous := start - 1
	lo, hi := f.LowAt(first), f.HighAt(first)
	for i := first; i < after; i++ {
		ts := f.TsAt(i)
		if ts <= previous || ts/60-previous/60 > 1 {
			return day, false
		}
		previous = ts
		if rules.Mode == "high" || rules.Mode == "low" {
			lo, hi = min(lo, f.LowAt(i)), max(hi, f.HighAt(i))
		}
	}
	day.Range = int64(hi) - int64(lo)
	return day, true
}

func (s *Server) newsDay(day time.Time, start int64) (bool, error) {
	if s.Econ == nil {
		return false, fmt.Errorf("%w: no local economic calendar", errBadRequest)
	}
	week, err := s.Econ.Week(econ.WeekRequest{At: start, TimeZone: contextNY.String(), CursorTs: start - 1,
		Countries: []string{"US"}, MinImportance: econ.ImportanceHigh})
	if err != nil {
		return false, err
	}
	for _, event := range week.Events {
		if event.Ts >= day.Unix() && event.Ts < day.AddDate(0, 0, 1).Unix() {
			return true, nil
		}
	}
	return false, nil
}
