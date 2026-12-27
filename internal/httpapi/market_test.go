package httpapi

import (
	"net/http/httptest"
	"testing"
)

func TestMarketOnlyMux(t *testing.T) {
	handler := new(Server).MarketHandler()
	for _, path := range []string{"/api/v1/sessions", "/api/v1/preferences", "/api/v1/backup/db", "/api/v1/watchlist", "/api/v1/drawings", "/api/v1/workspace-snapshots/home/home", "/"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 404 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
}
