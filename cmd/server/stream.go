package main

import (
	"context"
	"log"
	"net/http"
	"strings"
	"time"

	"market-replay/internal/httpapi"
	"market-replay/internal/stream"
)

// Cho phép tải HTML và assets khi SSH đang xác thực. Không dùng catalog rỗng
// để mở hoặc ghi đè workspace trong lúc chờ.
func streamingHandler(base *httpapi.Server, c *stream.Client) http.Handler {
	shell := base.Handler()
	ready := make(chan struct{})
	var app http.Handler
	go func() {
		defer close(ready)
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		if err := c.Connect(ctx); err != nil {
			log.Printf("market connect: %v", err)
			return
		}
		reg, err := c.Registry()
		if err != nil {
			log.Printf("market catalog: %v", err)
			return
		}
		server := &httpapi.Server{Registry: reg, Econ: c, Market: c, Store: base.Store, DBPath: base.DBPath, WebFS: base.WebFS}
		app = server.Handler()
		log.Printf("market ready: %d symbols snapshot=%s", len(reg.Symbols()), c.Revision)
	}()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" || r.URL.Path == "/" || strings.HasPrefix(r.URL.Path, "/assets/") {
			shell.ServeHTTP(w, r)
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-ready:
		}
		if app == nil {
			http.Error(w, "Market Replay: cannot connect to private data service. Check SSH and restart.", 503)
			return
		}
		app.ServeHTTP(w, r)
	})
}
