package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLocalFlow(t *testing.T) {
	s, root := newTestServerWithDataDir(t)
	s.DataDir = root
	handler := s.Handler()
	get := func(path, remote string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "http://localhost"+path, nil)
		r.RemoteAddr = remote
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s: status %d, want %d", path, w.Code, status)
		}
		return w
	}
	const local = "127.0.0.1:9000"
	const path = "/api/v1/flow?symbol=NQ&day=2026-02-02"
	const symbols = "/api/v1/symbols"
	if strings.Contains(get(symbols, local, 200).Body.String(), "localFootprint") {
		t.Fatal("advertised absent data")
	}
	get(path, local, 404)
	dir := filepath.Join(root, "flow", "NQ", "2026-02")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	const body = "[[1769990400,[[99,2,1],[102,4,3]]]]"
	file := filepath.Join(dir, "02.json")
	if err := os.WriteFile(file, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(get(symbols, local, 200).Body.String(), `"localFootprint":true`) {
		t.Fatal("local symbol capability missing")
	}
	got := get(path, "[::1]:9000", 200)
	if got.Body.String() != body || got.Header().Get("Content-Type") != "application/json" || got.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("unexpected flow response %s %v", got.Body.String(), got.Header())
	}
	const remote = "192.0.2.1:9000"
	get(path, remote, 404)
	if strings.Contains(get(symbols, remote, 200).Body.String(), "localFootprint") {
		t.Fatal("advertised local flow remotely")
	}
	for _, query := range []string{"", "symbol=NQ", "symbol=NQ&day=2026-02-29", "symbol=..%2FNQ&day=2026-02-02", "symbol=NQ&day=2026-02-02&day=2026-02-03"} {
		get("/api/v1/flow?"+query, local, 400)
	}
	get("/api/v1/flow?symbol=ES&day=2026-02-02", local, 404)
	get("/api/v1/flow?symbol=NQ&day=2026-02-03", local, 404)
	if err := os.Symlink(file, filepath.Join(dir, "04.json")); err != nil {
		t.Fatal(err)
	}
	get("/api/v1/flow?symbol=NQ&day=2026-02-04", local, 404)
	if err := os.WriteFile(file, []byte("[["), 0o600); err != nil {
		t.Fatal(err)
	}
	get(path, local, 422)
	if err := os.Truncate(file, 32<<20+1); err != nil {
		t.Fatal(err)
	}
	get(path, local, 413)
}
