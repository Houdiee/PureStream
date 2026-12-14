package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Houdiee/PureStream/api/internal/handler"
	"github.com/Houdiee/PureStream/api/internal/repository"
	"github.com/Houdiee/PureStream/api/internal/service"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/joho/godotenv"
)

func initDatabase(connectionString string) *sql.DB {
	db, err := sql.Open("pgx", connectionString)
	if err != nil {
		slog.Error("Failed to open database", "error", err)
		os.Exit(1)
	}

	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(time.Hour)

	if err := repository.Migrate(context.Background(), db); err != nil {
		slog.Error("Failed to migrate the database", "error", err)
		os.Exit(1)
	}
	return db
}

// The API's routes.
func routes(reportHandler *handler.ReportHandler, db *sql.DB) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("PUT /listings/{kind}/reports", reportHandler.PutReports)
	mux.HandleFunc("GET /listings/{kind}/segments", reportHandler.GetSegments)
	mux.HandleFunc("DELETE /reports", reportHandler.DeleteReports)
	// Healthy only while the database answers: a deploy that can't reach it fails its health check, and the server
	// it was to replace keeps serving.
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := db.PingContext(ctx); err != nil {
			http.Error(w, "Database unreachable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	return mux
}

// How long requests in flight get to finish once the server is told to stop.
const shutdownTimeout = 10 * time.Second

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level:     slog.LevelInfo,
		AddSource: true,
	}))
	slog.SetDefault(logger)

	// Optional: in production the variables come from the environment.
	if err := godotenv.Load(".env.local"); err != nil {
		logger.Info("No .env.local file loaded, using the environment", "error", err)
	}

	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		logger.Error("DATABASE_URL is not set")
		os.Exit(1)
	}

	db := initDatabase(databaseURL)
	defer db.Close()

	reportRepo := repository.NewReportRepository(db)
	reportService := service.NewReportService(reportRepo)
	reportHandler := handler.NewReportHandler(reportService)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	// In production, behind Cloudflare: a Cloudflare rule adds this secret to every request (handler.FromOrigin), so the
	// server refuses any that reach it another way. It also keys the hash of each visitor's network. Unset only in
	// development, said with PURESTREAM_DEV=1, where a key made at start serves (the day's counts then start again
	// with the server): a production server missing it would take requests from anywhere and count every visitor as
	// one network.
	originSecret := os.Getenv("ORIGIN_SECRET")
	if originSecret == "" && os.Getenv("PURESTREAM_DEV") != "1" {
		logger.Error("ORIGIN_SECRET is not set (for local development, set PURESTREAM_DEV=1)")
		os.Exit(1)
	}
	networkKey := []byte(originSecret)
	if originSecret == "" {
		networkKey = make([]byte, 32)
		_, _ = rand.Read(networkKey)
	}

	// No CORS headers: the extension's requests are allowed by its host permissions, and no web page should make them
	// (a site could otherwise send them from its visitors' browsers, each from another address).
	server := &http.Server{
		Addr:         ":" + port,
		Handler:      handler.FromOrigin(originSecret, networkKey, routes(reportHandler, db)),
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
	}

	// Stopped by the host (SIGTERM, as a deploy replaces this server) or Ctrl+C: new requests are refused and those
	// in flight finish, then the database is closed.
	stopping, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	stopped := make(chan struct{})
	go func() {
		<-stopping.Done()
		// A second signal during the drain stops the server at once.
		stop()
		ctx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		defer cancel()
		if err := server.Shutdown(ctx); err != nil {
			slog.Error("Requests were still running at shutdown", "error", err)
		}
		close(stopped)
	}()

	slog.Info("Running server", "port", port)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		slog.Error("Failed to start server", "error", err)
		os.Exit(1)
	}
	<-stopped
	slog.Info("Server stopped")
}
