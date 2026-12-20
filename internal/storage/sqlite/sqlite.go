// Package sqlite implements storage.Store using modernc.org/sqlite (pure
// Go, no cgo) — matching gex-dashboard's exact rationale: a single-user,
// low-write app gains nothing from mattn/go-sqlite3's cgo performance
// edge, and loses the static-binary/zero-toolchain deploy property that
// docs §8 depends on.
package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"

	_ "modernc.org/sqlite"

	"market-replay/internal/storage"
)

// Store is a storage.Store backed by a single SQLite file.
type Store struct {
	db *sql.DB
}

var _ storage.Store = (*Store)(nil)

// Open opens (creating if absent) the SQLite file at path. Callers must
// call Init before first use and Close when done.
//
// Connection-scoped PRAGMAs live in the DSN so database/sql applies them
// again whenever it replaces the underlying SQLite connection. Building the
// DSN through net/url is load-bearing: DB_PATH is user-configurable and raw
// '#', '?' or non-ASCII bytes must remain part of the filesystem path rather
// than being parsed as URI syntax.
//
// path is resolved to absolute before it reaches url.URL. A relative Path on
// a "file" URL serializes as "file://data/app.db" (net/url always emits the
// "//" authority marker there), which SQLite's own URI parser reads as
// "data" being the URI *authority*, not the first path segment — the DSN for
// the doc's own example config.yaml value ("data/app.db") fails to open with
// "invalid uri authority: data" before this resolves it. An absolute path
// serializes as "file:///abs/data/app.db" (empty authority, unambiguous)
// instead. filepath.Abs is a no-op on a path that's already absolute (every
// deployed config passes one via DATA_DIR/DB_PATH), so this only changes
// behavior for the relative-path case that was broken outright.
//
// MaxOpenConns is still pinned to 1 because a single user's sessions/trades
// writes do not need concurrent writers, and serialising them avoids
// self-inflicted SQLITE_BUSY failures inside this process.
func Open(path string) (*Store, error) {
	absPath, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("sqlite: resolve absolute path for %s: %w", path, err)
	}
	dsn := url.URL{Scheme: "file", Path: absPath}
	query := url.Values{}
	query.Add("_pragma", "foreign_keys(ON)")
	query.Add("_pragma", "synchronous(NORMAL)")
	query.Add("_pragma", "busy_timeout(5000)")
	dsn.RawQuery = query.Encode()

	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, fmt.Errorf("sqlite: open %s: %w", path, err)
	}
	db.SetMaxOpenConns(1)
	return &Store{db: db}, nil
}

// Init creates every table (sessions/trades/watchlist from schema.go,
// drawings from drawings.go, preferences from preferences.go, drawing
// templates from drawing_templates.go, workspace snapshots from
// workspace_snapshots.go, journal images from journal_images.go) and
// enables WAL mode. Safe to call on every startup — every statement is
// CREATE ... IF NOT EXISTS.
func (s *Store) Init(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, schema); err != nil {
		return fmt.Errorf("sqlite: init schema: %w", err)
	}
	if err := s.migrateTradeVisualColumns(ctx); err != nil {
		return err
	}
	if err := s.migrateSessionAnalyticsColumns(ctx); err != nil {
		return err
	}
	if err := s.migrateSessionTrashColumn(ctx); err != nil {
		return err
	}
	if _, err := s.db.ExecContext(ctx, researchSchema+challengeSchema+branchSchema); err != nil {
		return fmt.Errorf("sqlite: init research schema: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, drawingsSchema); err != nil {
		return fmt.Errorf("sqlite: init drawings schema: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, preferencesSchema); err != nil {
		return fmt.Errorf("sqlite: init preferences schema: %w", err)
	}
	if err := s.initDrawingTemplatesSchema(ctx); err != nil {
		return err
	}
	if err := s.migrateDrawingTemplatesFromPreferences(ctx); err != nil {
		return err
	}
	if _, err := s.db.ExecContext(ctx, workspaceSnapshotsSchema); err != nil {
		return fmt.Errorf("sqlite: init workspace snapshots schema: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, journalImagesSchema); err != nil {
		return fmt.Errorf("sqlite: init journal images schema: %w", err)
	}
	// A process restart is a hard replay boundary. Preserve every journal,
	// but require an explicit Resume before it can accept more trades.
	if _, err := s.db.ExecContext(ctx, `UPDATE sessions SET status = ? WHERE status = ?`, "paused", "active"); err != nil {
		return fmt.Errorf("sqlite: pause active sessions on startup: %w", err)
	}
	return nil
}

func (s *Store) migrateSessionTrashColumn(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `PRAGMA table_info(sessions)`)
	if err != nil {
		return fmt.Errorf("sqlite: inspect sessions trash schema: %w", err)
	}
	hasDeletedAt := false
	for rows.Next() {
		var cid, notNull, primaryKey int
		var name, columnType string
		var defaultValue any
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultValue, &primaryKey); err != nil {
			return fmt.Errorf("sqlite: scan sessions trash schema: %w", err)
		}
		if name == "deleted_at" {
			hasDeletedAt = true
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("sqlite: iterate sessions trash schema: %w", err)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("sqlite: close sessions trash schema: %w", err)
	}
	if !hasDeletedAt {
		if _, err := s.db.ExecContext(ctx, `ALTER TABLE sessions ADD COLUMN deleted_at INTEGER`); err != nil {
			return fmt.Errorf("sqlite: add sessions.deleted_at: %w", err)
		}
	}
	if _, err := s.db.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS idx_sessions_deleted_created ON sessions(deleted_at, created_at DESC)`); err != nil {
		return fmt.Errorf("sqlite: add sessions trash index: %w", err)
	}
	return nil
}

// migrateTradeVisualColumns upgrades databases created before closed-position
// visuals were persisted. CREATE TABLE IF NOT EXISTS cannot add columns to an
// existing journal, so keep this small migration explicit and idempotent.
func (s *Store) migrateTradeVisualColumns(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `PRAGMA table_info(trades)`)
	if err != nil {
		return fmt.Errorf("sqlite: inspect trades schema: %w", err)
	}
	existing := make(map[string]bool)
	for rows.Next() {
		var cid, notNull, primaryKey int
		var name, columnType string
		var defaultValue any
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultValue, &primaryKey); err != nil {
			rows.Close()
			return fmt.Errorf("sqlite: scan trades schema: %w", err)
		}
		existing[name] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("sqlite: iterate trades schema: %w", err)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("sqlite: close trades schema rows: %w", err)
	}

	columns := []struct {
		name string
		ddl  string
	}{
		{name: "initial_stop_ticks", ddl: `ALTER TABLE trades ADD COLUMN initial_stop_ticks INTEGER`},
		{name: "initial_take_profit_ticks", ddl: `ALTER TABLE trades ADD COLUMN initial_take_profit_ticks INTEGER`},
		{name: "protection_adjustments_json", ddl: `ALTER TABLE trades ADD COLUMN protection_adjustments_json TEXT NOT NULL DEFAULT '[]'`},
		{name: "exit_reason", ddl: `ALTER TABLE trades ADD COLUMN exit_reason TEXT NOT NULL DEFAULT 'manual'`},
		{name: "ambiguous", ddl: `ALTER TABLE trades ADD COLUMN ambiguous INTEGER NOT NULL DEFAULT 0`},
		{name: "ordinal", ddl: `ALTER TABLE trades ADD COLUMN ordinal INTEGER NOT NULL DEFAULT 0`},
		{name: "market_json", ddl: `ALTER TABLE trades ADD COLUMN market_json TEXT`},
		{name: "entry_cost_cents", ddl: `ALTER TABLE trades ADD COLUMN entry_cost_cents INTEGER`},
		{name: "initial_risk_cents", ddl: `ALTER TABLE trades ADD COLUMN initial_risk_cents INTEGER`},
		{name: "stop_slippage_cents", ddl: `ALTER TABLE trades ADD COLUMN stop_slippage_cents INTEGER`},
		{name: "fill_tick_value_cents", ddl: `ALTER TABLE trades ADD COLUMN fill_tick_value_cents INTEGER NOT NULL DEFAULT 0`},
	}
	for _, column := range columns {
		if existing[column.name] {
			continue
		}
		if column.name == "ordinal" {
			if err := s.migrateTradeOrder(ctx, column.ddl); err != nil {
				return err
			}
			continue
		}
		if _, err := s.db.ExecContext(ctx, column.ddl); err != nil {
			return fmt.Errorf("sqlite: add trades.%s: %w", column.name, err)
		}
	}
	return nil
}

// Preserve the exact pre-migration read order for the next tail append.
func (s *Store) migrateTradeOrder(ctx context.Context, ddl string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, ddl); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `WITH ranks AS MATERIALIZED (
 SELECT rowid AS rid, ROW_NUMBER() OVER(PARTITION BY session_id ORDER BY created_at,rowid)-1 AS n FROM trades
 ) UPDATE trades SET ordinal=ranks.n FROM ranks WHERE trades.rowid=ranks.rid AND ranks.n>0`); err != nil {
		return fmt.Errorf("sqlite: rank old journal: %w", err)
	}
	return tx.Commit()
}

// migrateSessionAnalyticsColumns upgrades databases created before analytics
// needed to tell replay and evaluation sessions apart. Same idempotent
// PRAGMA-then-ALTER shape as migrateTradeVisualColumns, for the same reason:
// CREATE TABLE IF NOT EXISTS cannot add a column to an existing sessions
// table.
func (s *Store) migrateSessionAnalyticsColumns(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `PRAGMA table_info(sessions)`)
	if err != nil {
		return fmt.Errorf("sqlite: inspect sessions schema: %w", err)
	}
	existing := make(map[string]bool)
	for rows.Next() {
		var cid, notNull, primaryKey int
		var name, columnType string
		var defaultValue any
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultValue, &primaryKey); err != nil {
			rows.Close()
			return fmt.Errorf("sqlite: scan sessions schema: %w", err)
		}
		existing[name] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("sqlite: iterate sessions schema: %w", err)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("sqlite: close sessions schema rows: %w", err)
	}

	columns := []struct {
		name string
		ddl  string
	}{
		{name: "name", ddl: `ALTER TABLE sessions ADD COLUMN name TEXT NOT NULL DEFAULT ''`},
		{name: "kind", ddl: `ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'replay'`},
		{name: "initial_balance_cents", ddl: `ALTER TABLE sessions ADD COLUMN initial_balance_cents INTEGER`},
	}
	for _, column := range columns {
		if existing[column.name] {
			continue
		}
		if _, err := s.db.ExecContext(ctx, column.ddl); err != nil {
			return fmt.Errorf("sqlite: add sessions.%s: %w", column.name, err)
		}
	}
	return nil
}

func (s *Store) Close() error {
	return s.db.Close()
}
