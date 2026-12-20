package httpapi

import (
	"context"
	"encoding/json"
	"market-replay/internal/model"
	"net/http"
)

type branchStore interface {
	ForkReplay(context.Context, string, string, string, int64, json.RawMessage) (string, error)
	ReplayBranches(context.Context) ([]model.ReplayBranch, error)
}

func (s *Server) handleBranches(w http.ResponseWriter, r *http.Request) {
	store, ok := s.Store.(branchStore)
	if !ok {
		http.Error(w, "Replay branches unavailable", http.StatusNotImplemented)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet {
		branches, err := store.ReplayBranches(r.Context())
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, branches)
		return
	}
	body, err := readLimitedBody(r, maxWorkspaceSnapshotPayload)
	if err != nil {
		writeError(w, err)
		return
	}
	var in struct {
		Name     string
		Snapshot json.RawMessage
	}
	var wire struct {
		workspaceSnapshotWire
		CheckpointID string
	}
	parent := r.PathValue("id")
	if json.Unmarshal(body, &in) != nil || json.Unmarshal(in.Snapshot, &wire) != nil || wire.Owner.Kind != "replay" || wire.Owner.ID != parent || wire.Version != 1 || wire.CursorTs <= 0 || wire.CapturedAt <= 0 || !validOwnerID(wire.CheckpointID) {
		http.Error(w, "Invalid replay checkpoint", http.StatusBadRequest)
		return
	}
	name, err := normalizeSessionName(in.Name)
	if err != nil || name == "" {
		http.Error(w, "Invalid branch name", http.StatusBadRequest)
		return
	}
	id, err := store.ForkReplay(r.Context(), parent, name, wire.CheckpointID, wire.CursorTs, in.Snapshot)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"id": id})
}
