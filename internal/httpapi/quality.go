package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"market-replay/internal/bars"
)

func (s *Server) handleDataQuality(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.Registry == nil {
		writeError(w, bars.ErrUnknownSymbolTF)
		return
	}
	q := r.URL.Query()
	if len(q) == 0 {
		writeJSON(w, http.StatusOK, s.Registry.QualitySources())
		return
	}
	if len(q) != 2 || len(q["symbol"]) != 1 || len(q["tf"]) != 1 {
		writeError(w, fmt.Errorf("%w: select one symbol and timeframe", errBadRequest))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	report, err := s.Registry.Quality(ctx, q.Get("symbol"), q.Get("tf"), time.Now().UTC())
	if err != nil {
		if !errors.Is(err, bars.ErrUnknownSymbolTF) && ctx.Err() == nil {
			log.Printf("data quality: %v", err)
			err = errors.New("cannot inspect the source file; check the server log")
		}
		writeErrorRespectingCancellation(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}
