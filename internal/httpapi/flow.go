package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"market-replay/internal/model"
)

const maxFlowBytes = 32 << 20

var flowSymbol = regexp.MustCompile(`^[A-Z0-9][A-Z0-9_-]{0,31}$`)

func localFlowRequest(r *http.Request) bool {
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || !net.ParseIP(peer).IsLoopback() || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		return false
	}
	host := r.URL.Hostname()
	if host == "" {
		host = (&url.URL{Host: r.Host}).Hostname()
	}
	return strings.EqualFold(host, "localhost") || net.ParseIP(host).IsLoopback()
}

type flowSymbolMeta struct {
	model.SymbolMeta
	LocalFootprint bool `json:"localFootprint,omitempty"`
}

func (s *Server) flowSymbols() []flowSymbolMeta {
	meta := s.Registry.Symbols()
	result := make([]flowSymbolMeta, len(meta))
	root, err := os.OpenRoot(s.DataDir)
	if err == nil {
		defer root.Close()
	}
	for i, m := range meta {
		result[i].SymbolMeta = m
		if root == nil || m.Symbol == "NQTV" || !flowSymbol.MatchString(m.Symbol) {
			continue
		}
		info, err := root.Lstat("flow/" + m.Symbol)
		result[i].LocalFootprint = err == nil && info.IsDir()
	}
	return result
}

func (s *Server) handleFlow(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if s.DataDir == "" || !localFlowRequest(r) {
		http.NotFound(w, r)
		return
	}
	q, err := url.ParseQuery(r.URL.RawQuery)
	sym, day := q.Get("symbol"), q.Get("day")
	_, dateErr := time.Parse(time.DateOnly, day)
	if err != nil || len(q) != 2 || len(q["day"]) != 1 || len(q["symbol"]) != 1 ||
		!flowSymbol.MatchString(sym) || dateErr != nil {
		http.Error(w, "invalid symbol or UTC day", http.StatusBadRequest)
		return
	}
	if _, ok := lookupSymbolMeta(s, sym); !ok || sym == "NQTV" {
		http.NotFound(w, r)
		return
	}
	root, err := os.OpenRoot(s.DataDir)
	if err != nil {
		http.Error(w, "local data unavailable", http.StatusInternalServerError)
		return
	}
	defer root.Close()
	serveFlowDay(w, root, "flow/"+sym+"/"+day[:7]+"/"+day[8:]+".json", '[')
}

var referenceFlow = regexp.MustCompile(`^(bars|big|calendar|ethVwap|rthVwap|fp|tape)-[0-9]+\.b64$`)
var referenceOptions = regexp.MustCompile(`^nq-[0-9]{8}-[a-z0-9]+-v1\.json$`)

// Chỉ phục vụ pack của cửa sổ VPS, không cho truy cập tùy ý vào cache.
func (s *Server) handleReference(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if s.DataDir == "" || !localFlowRequest(r) {
		http.NotFound(w, r)
		return
	}
	root, err := os.OpenRoot(s.DataDir)
	if err != nil {
		flowFileError(w, err)
		return
	}
	defer root.Close()
	if marker, err := root.Lstat(".unified"); err != nil || !marker.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	file := r.PathValue("file")
	switch {
	case referenceFlow.MatchString(file):
		serveFlowDay(w, root, "reference/feed-flow/pack-v1/"+file, 0)
	case referenceOptions.MatchString(file):
		serveFlowDay(w, root, "reference/feed-options/packs/"+file, '{')
	default:
		http.NotFound(w, r)
	}
}

func serveFlowDay(w http.ResponseWriter, root *os.Root, path string, opening byte) {
	// DATA_DIR có thể là liên kết tới bản đã kích hoạt; không theo liên kết bên trong.
	for i := range path {
		if path[i] != '/' {
			continue
		}
		dir, err := root.Lstat(path[:i])
		if err != nil || !dir.IsDir() {
			flowFileError(w, err)
			return
		}
	}
	info, err := root.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		flowFileError(w, err)
		return
	}
	if info.Size() > maxFlowBytes {
		http.Error(w, "footprint exceeds 32 MiB", http.StatusRequestEntityTooLarge)
		return
	}
	f, err := root.Open(path)
	if err != nil {
		flowFileError(w, err)
		return
	}
	defer f.Close()
	body := make([]byte, info.Size())
	if _, err := io.ReadFull(f, body); err != nil {
		flowFileError(w, err)
		return
	}
	if opening == 0 {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Write(body)
		return
	}
	data := bytes.TrimSpace(body)
	if len(data) == 0 || data[0] != opening || !json.Valid(data) {
		http.Error(w, "invalid footprint JSON", http.StatusUnprocessableEntity)
		return
	}
	// Đọc cục bộ: không nén lại cả ngày trên từng yêu cầu của worker.
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Encoding", "identity")
	w.Write(body)
}

func flowFileError(w http.ResponseWriter, err error) {
	if err == nil || errors.Is(err, os.ErrNotExist) {
		http.Error(w, "no local footprint", http.StatusNotFound)
		return
	}
	http.Error(w, "cannot read local footprint", http.StatusInternalServerError)
}
