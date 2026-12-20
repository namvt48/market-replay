// Package httpapi is the REST layer documented in docs §6.3: symbols,
// bars/bars-at/chunk/calendar (served from bars.Registry), sessions and
// their trade journals, and the watchlist (both from storage.Store), plus
// the embedded frontend's static files.
package httpapi

import (
	"io/fs"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"market-replay/internal/bars"
	"market-replay/internal/econ"
	"market-replay/internal/storage"
)

// Server wires a bars.Registry and storage.Store into the HTTP API.
type Server struct {
	Registry  *bars.Registry
	Store     storage.Store
	edgeCache edgeReportCache
	// Econ is the optional economic calendar. nil is fine: the endpoints then
	// report an unavailable calendar rather than failing, so an install with
	// no calendar data behaves exactly as it did before the feature existed.
	Econ   *econ.Store
	DBPath string // optional path to SQLite DB file for 1-click backup export
	WebFS  fs.FS  // static frontend files; nil is fine (no "/" route registered), used in tests
}

// Handler builds the *http.ServeMux for this Server. Go 1.22+'s enhanced
// ServeMux prefers the more specific literal pattern (e.g.
// "/api/v1/sessions") over a wildcard for the same prefix, so registration
// order here doesn't matter.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s.registerChallengeRoutes(mux)
	mux.HandleFunc("GET /api/v1/branches", s.handleBranches)
	mux.HandleFunc("POST /api/v1/sessions/{id}/branches", s.handleBranches)

	mux.HandleFunc("GET /healthz", s.handleHealthz)
	s.registerDataRoutes(mux)

	mux.HandleFunc("GET /api/v1/symbols", s.handleSymbols)
	mux.HandleFunc("POST /api/v1/market-context", s.handleMarketContexts)
	mux.HandleFunc("GET /api/v1/bars", s.handleBars)
	mux.HandleFunc("GET /api/v1/bars/at", s.handleBarsAt)
	mux.HandleFunc("GET /api/v1/chart-bars/at", s.handleChartBarsAt)
	mux.HandleFunc("GET /api/v1/calendar", s.handleCalendar)

	mux.HandleFunc("POST /api/v1/sessions", s.handleCreateSession)
	mux.HandleFunc("GET /api/v1/sessions", s.handleListSessions)
	mux.HandleFunc("GET /api/v1/sessions-deleted", s.handleListDeletedSessions)
	mux.HandleFunc("DELETE /api/v1/sessions", s.handleDeleteEmptySessions)
	mux.HandleFunc("POST /api/v1/sessions/{id}/restore", s.handleRestoreSession)
	mux.HandleFunc("DELETE /api/v1/sessions/{id}/permanent", s.handlePermanentlyDeleteSession)
	mux.HandleFunc("PATCH /api/v1/sessions/{id}", s.handlePatchSession)
	mux.HandleFunc("DELETE /api/v1/sessions/{id}", s.handleDeleteSession)
	mux.HandleFunc("PUT /api/v1/sessions/{id}/trades", s.handleReplaceTrades)
	mux.HandleFunc("GET /api/v1/sessions/{id}/trades", s.handleListTrades)
	mux.HandleFunc("GET /api/v1/sessions/{id}/revisions", s.handleRevisions)
	mux.HandleFunc("GET /api/v1/data-version", s.handleDataVersion)
	for _, kind := range []string{"reviews", "research"} {
		mux.HandleFunc("GET /api/v1/"+kind, s.records(kind))
		mux.HandleFunc("PUT /api/v1/"+kind+"/{key}", s.records(kind))
	}

	mux.HandleFunc("POST /api/v1/sessions/{id}/images", s.handleUploadJournalImage)
	mux.HandleFunc("GET /api/v1/sessions/{id}/images", s.handleListJournalImages)
	mux.HandleFunc("GET /api/v1/images/{id}", s.handleGetJournalImage)
	mux.HandleFunc("DELETE /api/v1/images/{id}", s.handleDeleteJournalImage)

	mux.HandleFunc("GET /api/v1/watchlist", s.handleGetWatchlist)
	mux.HandleFunc("PUT /api/v1/watchlist", s.handlePutWatchlist)

	mux.HandleFunc("POST /api/v1/drawings", s.handleUpsertDrawings)
	mux.HandleFunc("GET /api/v1/drawings", s.handleListDrawings)

	mux.HandleFunc("GET /api/v1/econ/meta", s.handleEconMeta)
	mux.HandleFunc("GET /api/v1/econ/week", s.handleEconWeek)

	mux.HandleFunc("GET /api/v1/analytics/sources", s.handleAnalyticsSources)
	mux.HandleFunc("GET /api/v1/analytics/performance", s.handleAnalyticsPerformance)
	mux.HandleFunc("GET /api/v1/analytics/drawdown", s.handleAnalyticsDrawdown)
	mux.HandleFunc("POST /api/v1/analytics/simulations/stop-loss", s.handleSimulationStopLoss)
	mux.HandleFunc("POST /api/v1/analytics/simulations/risk-reward", s.handleSimulationRiskReward)
	mux.HandleFunc("POST /api/v1/analytics/simulations/monte-carlo", s.handleSimulationMonteCarlo)
	mux.HandleFunc("GET /api/v1/analytics/edge", s.handleAnalyticsEdge)
	mux.HandleFunc("GET /api/v1/analytics/execution-discipline", s.handleAnalyticsExecution)

	mux.HandleFunc("GET /api/v1/preferences", s.handleListPreferences)
	mux.HandleFunc("PUT /api/v1/preferences/{key}", s.handlePutPreference)
	mux.HandleFunc("DELETE /api/v1/preferences/{key}", s.handleDeletePreference)

	mux.HandleFunc("GET /api/v1/drawing-templates", s.handleListDrawingTemplates)
	mux.HandleFunc("PUT /api/v1/drawing-templates/{id}", s.handlePutDrawingTemplate)
	mux.HandleFunc("DELETE /api/v1/drawing-templates/{id}", s.handleDeleteDrawingTemplate)

	mux.HandleFunc("PUT /api/v1/workspace-snapshots/{ownerType}/{ownerId}", s.handlePutWorkspaceSnapshot)
	mux.HandleFunc("GET /api/v1/workspace-snapshots/{ownerType}/{ownerId}", s.handleGetWorkspaceSnapshot)
	mux.HandleFunc("DELETE /api/v1/workspace-snapshots/{ownerType}/{ownerId}", s.handleDeleteWorkspaceSnapshot)

	if s.WebFS != nil {
		mux.Handle("GET /", withStaticCacheControl(http.FileServerFS(s.WebFS)))

		// Client-side screens under /start/ (e.g. /start/eval) have no
		// backing static file, so serve the SPA shell (index.html) and let
		// the frontend router render the screen. Go 1.22+'s ServeMux picks
		// the most specific pattern, so the literal /start/eval wins over
		// /start/, and both beat the "/" wildcard regardless of order.
		mux.HandleFunc("GET /start/eval", s.handleSPA)
		mux.HandleFunc("GET /start/", s.handleSPA)
		mux.HandleFunc("GET /analytics", s.handleSPA)
		mux.HandleFunc("GET /research", s.handleSPA)
		mux.HandleFunc("GET /home", s.handleSPA)
		mux.HandleFunc("GET /analytics/", s.handleSPA)
		mux.HandleFunc("GET /live", s.handleSPA)
		mux.HandleFunc("GET /live/", s.handleSPA)
	}

	return withCompression(withLogging(mux))
}

// withStaticCacheControl sets a caching policy for the embedded frontend's
// static files. Vite fingerprints everything under /assets/ with a content
// hash (index-<hash>.js), so those files never change under a given URL —
// safe to cache for a year. Everything else (index.html, favicon.svg) has a
// stable URL whose content *can* change on the next deploy, so it must be
// revalidated every time; without this, http.FileServerFS has nothing to
// key a cache on anyway, since go:embed strips file mtimes (no
// Last-Modified/ETag), so browsers would otherwise fall back to
// unpredictable heuristic caching.
func withStaticCacheControl(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		next.ServeHTTP(w, r)
	})
}

// handleSPA serves the embedded frontend's index.html for SPA routes that
// have no backing static file. On a missing/invalid WebFS index, it 404s.
// Never cacheable, same reasoning as withStaticCacheControl's non-/assets/
// branch — this literally serves index.html's bytes under a different URL.
func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	index, err := fs.ReadFile(s.WebFS, "index.html")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	// Start the direct journal read while the browser parses the SPA bundle.
	// Never construct a response header from a raw query string, or prefetch
	// an unrevealed experiment. The normal API still runs its own checks.
	if r.URL.Path == "/research" && s.Store != nil {
		for _, path := range []string{"sessions?summary=true", "research"} {
			w.Header().Add("Link", "</api/v1/"+path+">; rel=preload; as=fetch; crossorigin")
		}
		if key, err := uuid.Parse(r.URL.Query().Get("session")); err == nil {
			id := key.String()
			if sealed, err := s.Store.HoldoutSealed(r.Context(), id); err == nil && !sealed {
				w.Header().Add("Link", "</api/v1/sessions/"+id+"/trades>; rel=preload; as=fetch; crossorigin")
			}
		}
	}
	w.Header().Set("Content-Type", "text/html")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	w.Write(index)
}
