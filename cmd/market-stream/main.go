// Dịch vụ chỉ đọc, chỉ lắng nghe trên Unix socket trong thư mục riêng.
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"
	_ "time/tzdata"

	"github.com/klauspost/compress/zstd"
	"market-replay/internal/bars"
	"market-replay/internal/econ"
	"market-replay/internal/httpapi"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
func run() error {
	if len(os.Args) != 3 {
		return fmt.Errorf("usage: market-stream prepare|serve DIR")
	}
	dir := os.Args[2]
	if os.Args[1] == "prepare" {
		if err := prepare(dir); err != nil {
			return err
		}
	} else if os.Args[1] != "serve" {
		return fmt.Errorf("invalid operation")
	}
	rev, err := os.ReadFile(filepath.Join(dir, ".unified"))
	if err != nil || !hexHash.Match(rev) {
		return fmt.Errorf("missing revision")
	}
	reg, err := bars.NewRegistry(dir)
	if err != nil {
		return err
	}
	defer reg.Close()
	if warnings := reg.Warnings(); len(warnings) > 0 {
		return fmt.Errorf("invalid index: %v", warnings)
	}
	cal, err := econ.Open(dir)
	if err != nil {
		return err
	}
	versions := map[string]string{}
	for _, src := range reg.QualitySources() {
		key := src.Symbol + "." + src.TF
		digest, err := os.ReadFile(filepath.Join(dir, "bin", key+".sha256"))
		if err != nil {
			return err
		}
		versions[key] = string(digest)
	}
	log.Printf("snapshot=%s series=%d events=%d", rev, len(versions), cal.Meta().Count)
	if os.Args[1] == "prepare" {
		return nil
	}
	api := &httpapi.Server{Registry: reg, Econ: cal, DataDir: dir}
	handler, err := service(api, string(rev), versions)
	if err != nil {
		return err
	}
	listener, err := net.Listen("unix", "/run/market-stream/data.sock")
	if err != nil {
		return err
	}
	defer listener.Close()
	var protocols http.Protocols
	protocols.SetUnencryptedHTTP2(true)
	protocols.SetHTTP1(true)
	srv := http.Server{Protocols: &protocols, Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 5 * time.Minute, WriteTimeout: 100 * time.Second, MaxHeaderBytes: 16384}
	return srv.Serve(listener)
}

type reply struct {
	bytes.Buffer
	header http.Header
	status int
}

func (w *reply) Header() http.Header  { return w.header }
func (w *reply) WriteHeader(code int) { w.status = code }

func service(api *httpapi.Server, rev string, versions map[string]string) (http.Handler, error) {
	enc, err := zstd.NewWriter(nil, zstd.WithEncoderConcurrency(2), zstd.WithEncoderLevel(zstd.SpeedFastest))
	if err != nil {
		return nil, err
	}
	routes := api.MarketHandler()
	slots := make(chan struct{}, 8)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || len(r.RequestURI) > 2048 {
			http.NotFound(w, r)
			return
		}
		if r.URL.Path != "/catalog" && r.Header.Get("X-Snapshot") != rev {
			http.Error(w, "snapshot changed", 409)
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		case <-r.Context().Done():
			return
		}
		// Chỉ đường hầm Unix mới gọi được mux này; không có listener TCP.
		r.Host = "localhost"
		r.RemoteAddr = "127.0.0.1:0"
		out := &reply{header: make(http.Header), status: 200}
		if r.URL.Path == "/catalog" {
			r.URL.Path = "/api/v1/symbols"
			routes.ServeHTTP(out, r)
			symbols := json.RawMessage(out.Bytes())
			out = &reply{header: make(http.Header), status: 200}
			out.header.Set("Content-Type", "application/json")
			if err := json.NewEncoder(out).Encode(map[string]any{"revision": rev, "symbols": symbols, "versions": versions, "calendar": api.Econ.Meta()}); err != nil {
				http.Error(w, "catalog", 500)
				return
			}
		} else {
			routes.ServeHTTP(out, r)
		}
		if r.Context().Err() != nil {
			return
		}
		for _, k := range []string{"Content-Type", "X-Bars-Count", "X-Bars-First-Ts", "X-Bars-Last-Ts", "X-Bars-Truncated", "X-Chart-Bars-Count"} {
			if v := out.header.Get(k); v != "" {
				w.Header().Set(k, v)
			}
		}
		body := enc.EncodeAll(out.Bytes(), nil)
		w.Header().Set("X-Digest", fmt.Sprintf("%x", sha256.Sum256(body)))
		w.Header().Set("X-Snapshot", rev)
		w.Header().Set("Content-Encoding", "zstd")
		w.WriteHeader(out.status)
		w.Write(body)
	}), nil
}
