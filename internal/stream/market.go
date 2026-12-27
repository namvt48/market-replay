package stream

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"market-replay/internal/bars"
	"market-replay/internal/econ"
	"market-replay/internal/model"
)

// Không đổi riêng lịch trong khi các nguồn khác vẫn ghim vào snapshot cũ.
func (c *Client) Reload() error {
	return fmt.Errorf("restart to change the pinned market snapshot")
}
func (c *Client) Registry() (*bars.Registry, error) {
	var symbols []model.SymbolMeta
	if err := json.Unmarshal(c.Symbols, &symbols); err != nil {
		return nil, err
	}
	for _, m := range symbols {
		for tf := range m.Ranges {
			if len(c.Versions[m.Symbol+"."+tf]) != 71 {
				return nil, fmt.Errorf("missing series digest %s/%s", m.Symbol, tf)
			}
		}
	}
	return bars.RemoteRegistry(symbols, c.Versions, c.frames), nil
}

func (c *Client) frames(ctx context.Context, symbol, tf string, lo, hi int64) ([][]byte, error) {
	var frames [][]byte
	for lo <= hi {
		path := fmt.Sprintf("/api/v1/bars?symbol=%s&tf=%s&from=%d&to=%d&limit=20000", url.QueryEscape(symbol), url.QueryEscape(tf), lo, hi)
		r, err := c.Get(ctx, path)
		if err != nil {
			return nil, err
		}
		if r.Status != 200 {
			return nil, fmt.Errorf("range read: HTTP %d", r.Status)
		}
		if r.Header.Get("X-Bars-Count") == "0" {
			break
		}
		frames = append(frames, r.Body)
		if r.Header.Get("X-Bars-Truncated") != "1" {
			break
		}
		last, err := strconv.ParseInt(r.Header.Get("X-Bars-Last-Ts"), 10, 64)
		if err != nil || last < lo || last >= hi {
			return nil, fmt.Errorf("invalid range pagination")
		}
		lo = last + 1
	}
	return frames, nil
}
func (c *Client) Meta() econ.Meta { return c.Calendar }
func (c *Client) Week(req econ.WeekRequest) (econ.Week, error) {
	q := url.Values{"at": {strconv.FormatInt(req.At, 10)}, "cursorTs": {strconv.FormatInt(req.CursorTs, 10)}, "tz": {req.TimeZone}, "minImportance": {req.MinImportance}, "country": req.Countries}
	r, err := c.Get(context.Background(), "/api/v1/econ/week?"+q.Encode())
	var week econ.Week
	if err != nil {
		return week, err
	}
	if r.Status != 200 {
		return week, fmt.Errorf("calendar: HTTP %d", r.Status)
	}
	err = json.Unmarshal(r.Body, &week)
	return week, err
}

// Không chuyển tiếp header, cookie, đường dẫn tùy ý hoặc body của trình duyệt.
func (c *Client) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.EscapedPath()
	if path == "/api/v1/symbols" {
		w.Header().Set("Content-Type", "application/json")
		w.Write(c.Symbols)
		return
	}
	if path == "/api/v1/econ/meta" {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(c.Calendar)
		return
	}
	if len(r.RequestURI) > 2048 || !strings.HasPrefix(path, "/api/v1/") {
		http.Error(w, "invalid market query", 400)
		return
	}
	if r.URL.RawQuery != "" {
		path += "?" + r.URL.RawQuery
	}
	result, err := c.Get(r.Context(), path)
	if err != nil {
		if r.Context().Err() == nil {
			log.Printf("market read: %v", err)
			http.Error(w, "Market data unavailable. Check SSH and restart if the snapshot changed.", 502)
		}
		return
	}
	for _, k := range []string{"Content-Type", "X-Bars-Count", "X-Bars-Truncated", "X-Bars-First-Ts", "X-Bars-Last-Ts", "X-Chart-Bars-Count"} {
		if v := result.Header.Get(k); v != "" {
			w.Header().Set(k, v)
		}
	}
	w.Header().Set("Content-Encoding", "identity")
	w.Header().Set("X-Market-Snapshot", c.Revision)
	w.WriteHeader(result.Status)
	w.Write(result.Body)
}
