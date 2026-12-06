package repository

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"io/fs"
	"log/slog"

	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
)

// The schema, as numbered migrations applied in order (docs/api.md, Migrations). A shipped migration never
// changes: migrations.sum and its test catch an edit.
//
//go:embed migrations/*.sql
var migrationFiles embed.FS

// Migrate brings the database to the latest schema: each migration not yet applied, in order, each in its own
// transaction, recorded in goose_db_version. A Postgres advisory lock makes servers starting at once wait for
// each other. A failure leaves the database as it was before that migration.
func Migrate(ctx context.Context, db *sql.DB) error {
	migrations, err := fs.Sub(migrationFiles, "migrations")
	if err != nil {
		return err
	}
	locker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		return err
	}
	provider, err := goose.NewProvider(goose.DialectPostgres, db, migrations, goose.WithSessionLocker(locker))
	if err != nil {
		return err
	}
	applied, err := provider.Up(ctx)
	// On a failure, the ones applied before it are in the error.
	var partial *goose.PartialError
	if errors.As(err, &partial) {
		applied = partial.Applied
	}
	for _, result := range applied {
		slog.Info("Applied migration", "file", result.Source.Path, "duration", result.Duration)
	}
	return err
}
