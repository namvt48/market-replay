package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestLocalTrtrade(t *testing.T) {
	s, root := newTestServerWithDataDir(t)
	s.DataDir = root
	handler := s.Handler()
	const index = "/api/v1/trtrade"
	const day = index + "?symbol=NQ&kind=big&day=2026-02-02"
	const entries = `[["NQ","big","2026-02-02",1770040800,1770040801,2]]`
	const coverage = `{"version":1,"rows":[{"symbol":"NQ","day":"2026-02-02","kind":"big","status":"UNVERIFIED","matched":null,"total":null,"detail":"observed"}]}`
	const second = `[{"observed":1770040901,"data":[[1770040801,101,2,1,1,0,101,101]]}]`
	const data = `[{"observed":1770040900,"data":[[1770040800,100,25,1,2,0,100,100]]}]`
	get := func(path string, status int, modify func(*http.Request)) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Host = "localhost:18745"
		r.RemoteAddr = "[::1]:9000"
		if modify != nil {
			modify(r)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s: status %d, want %d", path, w.Code, status)
		}
		return w
	}
	get(index, 404, nil)
	dir := filepath.Join(root, "trtrade", "NQ", "big")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "2026-02-02.json")
	companion := filepath.Join(root, "trtrade", "QQQ", "spot")
	if err := os.MkdirAll(companion, 0o700); err != nil {
		t.Fatal(err)
	}
	coverageFile := filepath.Join(root, "trtrade", "coverage.json")
	const spot = `[{"observed":1770040901,"data":{"ticker":"QQQ","date":"2026-02-02","spot":[["09:30",500]]}}]`
	for path, body := range map[string]string{
		filepath.Join(root, "trtrade", "index.json"): entries,
		filepath.Join(dir, "2026-02-02.1.json"):      second,
		filepath.Join(companion, "2026-02-02.json"):  spot,
		coverageFile:                                 coverage,
		file:                                         data,
	} {
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	get(day, 404, nil)
	get(index+"?coverage=1", 404, nil)
	if err := os.WriteFile(filepath.Join(root, ".trtrade"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	for path, body := range map[string]string{
		index: entries, day: data, day + "&part=0": data, day + "&part=1": second,
		index + "?coverage=1":                          coverage,
		index + "?symbol=QQQ&kind=spot&day=2026-02-02": spot,
	} {
		w := get(path, 200, nil)
		h := w.Header()
		if w.Body.String() != body || h.Get("Content-Type") != "application/json" ||
			h.Get("Cache-Control") != "no-store" || h.Get("X-Content-Type-Options") != "nosniff" ||
			h.Get("Cross-Origin-Resource-Policy") != "same-origin" {
			t.Fatalf("unexpected response %s %v", w.Body.String(), h)
		}
		get(path, 404, func(r *http.Request) { r.Host = "example.org" })
		get(path, 404, func(r *http.Request) { r.RemoteAddr = "192.0.2.1:1234" })
		get(path, 404, func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") })
	}
	for _, query := range []string{
		"symbol=NQ", "symbol=NQ&kind=dark:2026-02-02&day=2026-02-02",
		"symbol=NQ&kind=big&day=2026-02-29", "symbol=..%2FNQ&kind=big&day=2026-02-02",
		"symbol=NQ&kind=big&day=2026-02-02&kind=heat", "symbol=NQ&kind=../market.sqlite3&day=2026-02-02",
		"symbol=NQ&kind=big&day=2026-02-02&extra=1", "%zz",
		"coverage=0", "coverage=1&part=0", "coverage=1&coverage=1", "coverage=1&symbol=NQ",
	} {
		get(index+"?"+query, 400, nil)
	}
	for _, part := range []string{"", "-1", "01", "1&part=1", "1.2", "..%2F1", "%2B1", "999999999999999999999"} {
		get(day+"&part="+part, 400, nil)
	}
	ref := filepath.Join(root, "reference", "feed-options", "packs")
	if err := os.MkdirAll(ref, 0o700); err != nil {
		t.Fatal(err)
	}
	const pack = "nq-20261202-options-v1.json"
	if err := os.WriteFile(filepath.Join(ref, pack), []byte(coverage), 0o600); err != nil {
		t.Fatal(err)
	}
	const endpoint = "/api/v1/reference/" + pack
	get(endpoint, 404, nil)
	if err := os.WriteFile(filepath.Join(root, ".unified"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if get(endpoint, 200, nil).Body.String() != coverage {
		t.Fatal("wrong reference payload")
	}
	get(endpoint, 404, func(r *http.Request) { r.RemoteAddr = "192.0.2.1:9000" })
	get(endpoint, 404, func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") })
	get("/api/v1/reference/app.db", 404, nil)
	get(day+"&part=2", 404, nil)
	get(index+"?symbol=ES&kind=big&day=2026-02-02", 404, nil)
	for _, kind := range []string{"ticks", "heat", "smile", "gex", "levels", "drift", "dark", "spot", "ivwalls", "premium"} {
		get(index+"?symbol=NQ&day=2026-02-02&kind="+kind, 404, nil)
	}
	if err := os.Symlink(dir, filepath.Join(root, "trtrade", "NQ", "ticks")); err != nil {
		t.Fatal(err)
	}
	get(index+"?symbol=NQ&day=2026-02-02&kind=ticks", 404, nil)
	if err := os.WriteFile(file, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	get(day, 422, nil)
	if err := os.WriteFile(coverageFile, []byte("[]"), 0o600); err != nil {
		t.Fatal(err)
	}
	get(index+"?coverage=1", 422, nil)
	if err := os.Truncate(file, 32<<20+1); err != nil {
		t.Fatal(err)
	}
	get(day, 413, nil)
}
