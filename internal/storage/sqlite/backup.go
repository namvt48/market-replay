package sqlite

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
)

// The digest lives in the filename so publishing one link commits both the
// bytes and their checksum. Incomplete writes never enter the catalog.
var backupName = regexp.MustCompile(`^(auto|manual)-(\d{8}T\d{6}\.\d{9}Z)-[0-9a-f-]{36}-([0-9a-f]{64})(-locked)?\.db$`)

const backupTime = "20060102T150405.000000000Z"

var (
	ErrSnapshotInvalid = errors.New("snapshot checksum or SQLite integrity check failed")
	ErrSnapshotPrivate = errors.New("downloads are locked for snapshots with sealed holdouts, unfinished challenges or active evaluations")
)

type Snapshot struct {
	ID      string    `json:"id"`
	Created time.Time `json:"created"`
	Kind    string    `json:"kind"`
	Bytes   int64     `json:"bytes"`
	SHA256  string    `json:"sha256"`
	Locked  bool      `json:"locked"`
}

// The directory is private and specific to this configured database. No
// client-supplied filesystem paths are accepted, including on restore.
func backupDir(dbPath string, create bool) (string, error) {
	abs, err := filepath.Abs(dbPath)
	if err != nil {
		return "", err
	}
	dir := abs + ".backups"
	if create {
		if err := os.Mkdir(dir, 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return "", err
		}
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return "", err
	}
	if !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return "", errors.New("backup location must be a private directory")
	}
	return dir, nil
}

func ListSnapshots(dbPath string) ([]Snapshot, error) {
	items := []Snapshot{}
	dir, err := backupDir(dbPath, false)
	if errors.Is(err, os.ErrNotExist) {
		return items, nil
	}
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		parts := backupName.FindStringSubmatch(entry.Name())
		if parts == nil || !entry.Type().IsRegular() {
			continue
		}
		created, err := time.Parse(backupTime, parts[2])
		if err != nil {
			return nil, err
		}
		info, err := entry.Info()
		if err != nil {
			return nil, err
		}
		items = append(items, Snapshot{
			ID: entry.Name(), Kind: parts[1], Created: created, Bytes: info.Size(), SHA256: parts[3],
			Locked: parts[4] != "",
		})
	}
	slices.SortFunc(items, func(a, b Snapshot) int { return b.Created.Compare(a.Created) })
	return items, nil
}

func backupReader(path string, immutable bool) (*sql.DB, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	params := url.Values{"mode": {"ro"}, "_pragma": {"busy_timeout(5000)"}}
	if immutable {
		params.Set("immutable", "1")
	}
	dsn := url.URL{Scheme: "file", Path: abs, RawQuery: params.Encode()}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

// Unlike copying the .db file this sees committed WAL pages, even when a
// checkpoint cannot run. A separate reader leaves the journal writer free.
func vacuumSnapshot(ctx context.Context, source, target string) error {
	db, err := backupReader(source, false)
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.ExecContext(ctx, "VACUUM INTO ?", target)
	return err
}

func inspectSnapshot(ctx context.Context, path string, download bool) error {
	db, err := backupReader(path, true)
	if err != nil {
		return err
	}
	defer db.Close()
	var result string
	if err := db.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&result); err != nil {
		return err
	}
	if result != "ok" {
		return ErrSnapshotInvalid
	}
	var broken, private bool
	err = db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check),
 EXISTS(SELECT 1 FROM challenges WHERE completed<total)
 OR EXISTS(SELECT 1 FROM sessions WHERE kind='eval' AND status<>'stopped' AND deleted_at IS NULL)
 OR EXISTS(SELECT 1 FROM journal_records a WHERE kind='research' AND json_extract(a.payload,'$.phase')='Holdout'
 AND NOT EXISTS(SELECT 1 FROM journal_records r WHERE r.kind='research'
 AND r.key='reveal-'||json_extract(a.payload,'$.experimentId')))`).Scan(&broken, &private)
	if err != nil {
		return err
	}
	if broken {
		return ErrSnapshotInvalid
	}
	if download && private {
		return ErrSnapshotPrivate
	}
	return nil
}

func checksum(f *os.File) (string, int64, error) {
	hash := sha256.New()
	n, err := io.Copy(hash, f)
	if err != nil {
		return "", 0, err
	}
	_, err = f.Seek(0, io.SeekStart)
	return fmt.Sprintf("%x", hash.Sum(nil)), n, err
}

func discardTemp(f *os.File) {
	f.Close()
	unlinkTemp(f.Name())
}

func unlinkTemp(name string) {
	if err := os.Remove(name); err != nil {
		log.Printf("backup: cannot remove staging file: %v", err)
	}
}

func publishSnapshot(f *os.File, name string) error {
	dir, err := os.Open(filepath.Dir(f.Name()))
	if err != nil {
		return err
	}
	defer dir.Close()
	// Link is an atomic, no-replace publication even if a name collides.
	if err := os.Link(f.Name(), filepath.Join(dir.Name(), name)); err != nil {
		return err
	}
	return dir.Sync()
}

func CreateSnapshot(ctx context.Context, dbPath string, automatic bool) (Snapshot, error) {
	dir, err := backupDir(dbPath, true)
	if err != nil {
		return Snapshot{}, err
	}
	f, err := os.CreateTemp(dir, ".creating-*")
	if err != nil {
		return Snapshot{}, err
	}
	defer discardTemp(f)
	item := Snapshot{Kind: "manual", Created: time.Now().UTC()}
	if automatic {
		item.Kind = "auto"
	}
	if err := vacuumSnapshot(ctx, dbPath, f.Name()); err != nil {
		return Snapshot{}, err
	}
	if err := f.Sync(); err != nil {
		return Snapshot{}, err
	}
	if err := inspectSnapshot(ctx, f.Name(), true); errors.Is(err, ErrSnapshotPrivate) {
		item.Locked = true
	} else if err != nil {
		return Snapshot{}, err
	}
	item.SHA256, item.Bytes, err = checksum(f)
	if err != nil {
		return Snapshot{}, err
	}
	item.ID = strings.Join([]string{item.Kind, item.Created.Format(backupTime), uuid.NewString(), item.SHA256}, "-")
	if item.Locked {
		item.ID += "-locked"
	}
	item.ID += ".db"
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	if err := publishSnapshot(f, item.ID); err != nil {
		return Snapshot{}, err
	}
	return item, nil
}

func openSnapshot(dbPath, id string) (*os.File, string, error) {
	parts := backupName.FindStringSubmatch(id)
	if parts == nil {
		return nil, "", os.ErrNotExist
	}
	dir, err := backupDir(dbPath, false)
	if err != nil {
		return nil, "", err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, "", err
	}
	defer root.Close()
	info, err := root.Lstat(id)
	if err != nil {
		return nil, "", err
	}
	if !info.Mode().IsRegular() {
		return nil, "", ErrSnapshotInvalid
	}
	f, err := root.Open(id)
	return f, parts[3], err
}

// DownloadSnapshot returns a validated, rewound file. For the legacy
// one-click endpoint an empty id means a fresh, non-retained export.
func DownloadSnapshot(ctx context.Context, dbPath, id string) (*os.File, string, error) {
	var f *os.File
	var expected string
	var err error
	if id != "" {
		f, expected, err = openSnapshot(dbPath, id)
	} else {
		f, err = os.CreateTemp("", "market-replay-*.db")
		if err == nil {
			defer unlinkTemp(f.Name())
			err = vacuumSnapshot(ctx, dbPath, f.Name())
		}
	}
	if err != nil {
		if f != nil {
			f.Close()
		}
		return nil, "", err
	}
	digest, _, err := checksum(f)
	if err == nil && expected != "" && digest != expected {
		err = ErrSnapshotInvalid
	}
	if err == nil {
		err = inspectSnapshot(ctx, f.Name(), true)
	}
	if err != nil {
		f.Close()
		return nil, "", err
	}
	return f, digest, nil
}

// RestoreSnapshot makes an independent, writable copy. Check the output
// itself before publication. Never open the live database for writing, never
// give restored files a catalog name, and never replace any existing file.
func RestoreSnapshot(ctx context.Context, dbPath, id string) (Snapshot, error) {
	source, expected, err := openSnapshot(dbPath, id)
	if err != nil {
		return Snapshot{}, err
	}
	defer source.Close()
	dir := filepath.Dir(source.Name())
	f, err := os.CreateTemp(dir, ".restoring-*")
	if err != nil {
		return Snapshot{}, err
	}
	defer discardTemp(f)
	if _, err := io.Copy(f, source); err != nil {
		return Snapshot{}, err
	}
	if err := f.Sync(); err != nil {
		return Snapshot{}, err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return Snapshot{}, err
	}
	digest, n, err := checksum(f)
	if err != nil {
		return Snapshot{}, err
	}
	if digest != expected {
		return Snapshot{}, ErrSnapshotInvalid
	}
	if err := inspectSnapshot(ctx, f.Name(), false); err != nil {
		return Snapshot{}, err
	}
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	name := "restored-" + uuid.NewString() + ".db"
	if err := publishSnapshot(f, name); err != nil {
		return Snapshot{}, err
	}
	return Snapshot{ID: name, Kind: "restore", Created: time.Now().UTC(), SHA256: digest, Bytes: n}, nil
}

// AutoBackup runs on startup and at UTC day boundaries, with hourly retries
// after a failed attempt. Existing backups are never pruned or overwritten.
func AutoBackup(ctx context.Context, dbPath string) {
	for ctx.Err() == nil {
		now := time.Now().UTC()
		day := now.Truncate(24 * time.Hour)
		next := day.Add(24 * time.Hour)
		items, err := ListSnapshots(dbPath)
		found := slices.ContainsFunc(items, func(item Snapshot) bool {
			return item.Kind == "auto" && !item.Created.Before(day) && item.Created.Before(next)
		})
		if err == nil && !found {
			run, cancel := context.WithTimeout(ctx, 5*time.Minute)
			_, err = CreateSnapshot(run, dbPath, true)
			cancel()
		}
		if err != nil && ctx.Err() == nil {
			log.Printf("automatic database backup failed: %v", err)
			next = now.Add(time.Hour)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Until(next)):
		}
	}
}
