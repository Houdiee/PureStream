package main

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"testing"
)

// A server whose database can't be reached isn't healthy, so a deploy that can't reach it never replaces one that
// can. Needs no database.
func TestHealthNeedsTheDatabase(t *testing.T) {
	db, err := sql.Open("pgx", "postgres://nobody@127.0.0.1:1/none?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	res := httptest.NewRecorder()
	routes(nil, db).ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/health", nil))
	check(t, "health without its database", http.StatusServiceUnavailable, res.Code)
}
