package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"market-replay/internal/storage/sqlite"
)

func (s *Server) registerDataRoutes(mux *http.ServeMux) {
	protect := http.NewCrossOriginProtection()
	mux.HandleFunc("GET /api/v1/data-quality", s.handleDataQuality)
	mux.HandleFunc("GET /api/v1/backup/db", s.handleBackupDB)
	mux.HandleFunc("GET /api/v1/backups/{id}", s.handleBackupDB)
	mux.HandleFunc("GET /api/v1/backups", s.handleBackups)
	mutate := protect.Handler(http.HandlerFunc(s.handleBackups))
	mux.Handle("POST /api/v1/backups", mutate)
	mux.Handle("POST /api/v1/backups/{id}/restore", mutate)
}

func backupError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	message := "Database backup failed. Check server logs, permissions and available space."
	switch {
	case errors.Is(err, os.ErrNotExist):
		status, message = http.StatusNotFound, "Database or snapshot not found."
	case errors.Is(err, sqlite.ErrSnapshotInvalid):
		status, message = http.StatusUnprocessableEntity, err.Error()
	case errors.Is(err, sqlite.ErrSnapshotPrivate):
		status, message = http.StatusForbidden, err.Error()
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		writeErrorRespectingCancellation(w, err)
		return
	default:
		log.Printf("database backup: %v", err)
	}
	writeJSON(w, status, map[string]string{"error": message})
}

func (s *Server) handleBackupDB(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if s.DBPath == "" {
		backupError(w, os.ErrNotExist)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	f, digest, err := sqlite.DownloadSnapshot(ctx, s.DBPath, r.PathValue("id"))
	if err != nil {
		backupError(w, err)
		return
	}
	defer f.Close()
	filename := fmt.Sprintf("market-replay-backup-%s-%s.db", time.Now().UTC().Format(time.DateOnly), digest[:12])
	w.Header().Set("Content-Type", "application/x-sqlite3")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("X-Checksum-SHA256", digest)
	w.Header().Set("Content-Encoding", "identity")
	http.ServeContent(w, r, filename, time.Time{}, f)
}

func (s *Server) handleBackups(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.DBPath == "" {
		backupError(w, os.ErrNotExist)
		return
	}
	if r.Method != http.MethodPost {
		items, err := sqlite.ListSnapshots(s.DBPath)
		if err != nil {
			backupError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"directory": filepath.Base(s.DBPath) + ".backups", "snapshots": items,
		})
		return
	}
	if r.ContentLength != 0 || r.URL.RawQuery != "" {
		writeError(w, fmt.Errorf("%w: no body, path or options accepted", errBadRequest))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	var item sqlite.Snapshot
	var err error
	if id := r.PathValue("id"); id != "" {
		item, err = sqlite.RestoreSnapshot(ctx, s.DBPath, id)
	} else {
		item, err = sqlite.CreateSnapshot(ctx, s.DBPath, false)
	}
	if err != nil {
		backupError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}
