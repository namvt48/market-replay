package httpapi

import (
	"encoding/json"
	"fmt"
	"market-replay/internal/bars"
	"net/http"
	"strings"
)

func (s *Server) records(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if r.Method == http.MethodGet {
			records, err := s.Store.ListRecords(r.Context(), kind)
			if err != nil {
				writeError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, records)
			return
		}
		key := r.PathValue("key")
		body, err := readLimitedBody(r, 2<<20)
		if err != nil {
			writeError(w, err)
			return
		}
		version, ok := recordVersion(kind, key, body)
		if !ok {
			writeError(w, fmt.Errorf("%w: invalid %s record", errBadRequest, kind))
			return
		}
		if kind == "research" {
			if err := s.validateStudy(r, body); err != nil {
				writeError(w, err)
				return
			}
			body, err = s.capturePlan(body)
			if err != nil {
				writeError(w, err)
				return
			}
		}
		if err := s.Store.PutRecord(r.Context(), kind, key, version, body); err != nil {
			writeError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func recordVersion(kind, key string, body []byte) (int64, bool) {
	var record struct {
		ID        string            `json:"id"`
		Type      string            `json:"type"`
		UpdatedAt int64             `json:"updatedAt"`
		TagGroups []json.RawMessage `json:"tagGroups"`
		Document  *struct {
			Trade       struct{ SourceType, SourceID, ID string }
			Screenshots []struct{ DataURL string }
		} `json:"document"`
	}
	if len(key) > 512 || key == "" || strings.ContainsAny(key, "\x00\r\n") || json.Unmarshal(body, &record) != nil || record.UpdatedAt <= 0 {
		return 0, false
	}
	if kind == "research" {
		switch record.Type {
		case "experiment", "assignment", "opportunity", "reveal", "filter", "result", "playbook":
			return record.UpdatedAt, key == record.ID && len(key) <= 100
		}
		return 0, false
	}
	if key == "tags" {
		return record.UpdatedAt, record.TagGroups != nil && record.Document == nil
	}
	if record.Document == nil {
		return 0, false
	}
	for _, image := range record.Document.Screenshots {
		if !imageRef.MatchString(image.DataURL) {
			return 0, false
		}
	}
	t := record.Document.Trade
	if t.SourceType != "session" && t.SourceType != "evaluation" && t.SourceType != "live" {
		return 0, false
	}
	return record.UpdatedAt, t.SourceID != "" && t.ID != "" && key == t.SourceType+":"+t.SourceID+":"+t.ID
}

func (s *Server) handleRevisions(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListRevisions(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleDataVersion(w http.ResponseWriter, r *http.Request) {
	sym, tf := r.URL.Query().Get("symbol"), r.URL.Query().Get("tf")
	var tag string
	err := s.Registry.WithDataset(sym, tf, func(f *bars.BarFile, _ *bars.Calendar, _ string) error { tag = f.ContentDigest(); return nil })
	if err != nil {
		writeError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]string{"tag": tag})
}
