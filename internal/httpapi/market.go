package httpapi

import "net/http"

// Danh sách dương: không gắn Handler() của ứng dụng, kể cả khi Store nil.
func (s *Server) registerMarket(mux *http.ServeMux) {
	for path, handler := range map[string]http.HandlerFunc{
		"symbols": s.handleSymbols, "bars": s.handleBars, "bars/at": s.handleBarsAt, "chart-bars/at": s.handleChartBarsAt,
		"calendar": s.handleCalendar, "flow": s.handleFlow, "trtrade": s.handleTrtrade, "reference/{file}": s.handleReference,
		"data-version": s.handleDataVersion, "data-quality": s.handleDataQuality, "econ/meta": s.handleEconMeta, "econ/week": s.handleEconWeek,
	} {
		if s.Market != nil {
			handler = s.serveRemote
		}
		mux.HandleFunc("GET /api/v1/"+path, handler)
	}
}

func (s *Server) serveRemote(w http.ResponseWriter, r *http.Request) {
	if !localFlowRequest(r) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	s.Market.ServeHTTP(w, r)
}

func (s *Server) MarketHandler() http.Handler {
	mux := http.NewServeMux()
	s.registerMarket(mux)
	return mux
}
