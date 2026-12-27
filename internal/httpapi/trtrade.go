package httpapi

import (
	"net/http"
	"net/url"
	"os"
	"strconv"
	"time"
)

func (s *Server) handleTrtrade(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if s.DataDir == "" || !localFlowRequest(r) {
		http.NotFound(w, r)
		return
	}
	path, opening := "trtrade/index.json", byte('[')
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err == nil && len(q) == 1 && len(q["coverage"]) == 1 && q.Get("coverage") == "1" {
		path, opening = "trtrade/coverage.json", '{'
	} else if r.URL.RawQuery != "" {
		if err != nil || !validTrtradeQuery(q) {
			http.Error(w, "invalid trtrade query", http.StatusBadRequest)
			return
		}
		sym := q.Get("symbol")
		_, ok := lookupSymbolMeta(s, sym)
		if !ok && sym == "QQQ" {
			// Cửa sổ đồng bộ có thể chỉ có nến NQ và các feed QQQ đi kèm.
			_, ok = lookupSymbolMeta(s, "NQ")
		}
		if !ok || sym == "NQTV" {
			http.NotFound(w, r)
			return
		}
		day := q.Get("day")
		if part := q.Get("part"); part != "" && part != "0" {
			day += "." + part
		}
		path = "trtrade/" + sym + "/" + q.Get("kind") + "/" + day + ".json"
	}
	root, err := os.OpenRoot(s.DataDir)
	if err != nil {
		http.Error(w, "local data unavailable", http.StatusInternalServerError)
		return
	}
	defer root.Close()
	marker, err := root.Lstat(".trtrade")
	if os.IsNotExist(err) {
		marker, err = root.Lstat(".unified")
	}
	if err != nil || !marker.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	serveFlowDay(w, root, path, opening)
}

func validTrtradeQuery(q url.Values) bool {
	if parts, ok := q["part"]; ok {
		n, err := strconv.Atoi(q.Get("part"))
		if len(q) != 4 || len(parts) != 1 || err != nil || n < 0 || strconv.Itoa(n) != parts[0] {
			return false
		}
	} else if len(q) != 3 {
		return false
	}
	if len(q["symbol"]) != 1 || len(q["kind"]) != 1 || len(q["day"]) != 1 {
		return false
	}
	switch q.Get("kind") {
	case "big", "ticks", "heat", "smile", "gex", "levels", "drift", "dark", "ivwalls", "premium", "spot":
		_, err := time.Parse(time.DateOnly, q.Get("day"))
		return err == nil && flowSymbol.MatchString(q.Get("symbol"))
	default:
		return false
	}
}
