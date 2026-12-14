package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/Houdiee/PureStream/api/internal/listing"
	"github.com/Houdiee/PureStream/api/internal/report"
	"github.com/Houdiee/PureStream/api/internal/service"
)

// report.MaxOwnReports reports fit comfortably; it only bounds a pathological body.
const maxRequestBodyBytes = 32 << 10 // 32 KiB

// A request's database work, waiting for a connection and for its reporter's lock included: a stuck database
// fails requests instead of holding every pooled connection. Timed from once the request is read, so a slow upload
// doesn't use it up.
const databaseTimeout = 5 * time.Second

type ReportHandler struct {
	service *service.ReportService
}

func NewReportHandler(reportService *service.ReportService) *ReportHandler {
	return &ReportHandler{reportService}
}

// Logged, and sent as a generic 500.
func writeServiceError(w http.ResponseWriter, err error, message string, viewing listing.Listing) {
	slog.Error(message, "error", err, "kind", viewing.Kind, "title", viewing.Title)
	http.Error(w, "Internal server error", http.StatusInternalServerError)
}

// What every /listings route needs: the reporter, their extension's version, and what they're watching.
type listingRequest struct {
	reporterHash     string
	extensionVersion string
	viewing          listing.Listing
}

// Writes a 400 and returns false when the request is malformed.
func parseRequest(w http.ResponseWriter, r *http.Request) (listingRequest, bool) {
	var req listingRequest
	reporterHash, err := parseReporterHash(r)
	if err == nil {
		req.reporterHash = reporterHash
		req.extensionVersion, err = parseExtensionVersion(r)
	}
	if err == nil {
		req.viewing, err = parseListing(r)
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return listingRequest{}, false
	}
	return req, true
}

func (h *ReportHandler) PutReports(w http.ResponseWriter, r *http.Request) {
	req, ok := parseRequest(w, r)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	var own report.OwnReports
	if err := json.NewDecoder(r.Body).Decode(&own); err != nil {
		if tooLarge := new(http.MaxBytesError); errors.As(err, &tooLarge) {
			http.Error(w, "Too many reports to save at once", http.StatusRequestEntityTooLarge)
			return
		}
		http.Error(w, "The reports sent couldn't be read", http.StatusBadRequest)
		return
	}
	if err := own.Validate(); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), databaseTimeout)
	defer cancel()
	if err := h.service.ReplaceOwnReports(ctx, req.reporterHash, req.extensionVersion, networkFrom(r.Context()), req.viewing, own); err != nil {
		if errors.Is(err, report.ErrTooManyListings) || errors.Is(err, report.ErrTooManyNewReporters) {
			http.Error(w, err.Error(), http.StatusTooManyRequests)
			return
		}
		writeServiceError(w, err, "Failed to save reports", req.viewing)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// DELETE /reports: every report the requester made, on every listing.
func (h *ReportHandler) DeleteReports(w http.ResponseWriter, r *http.Request) {
	reporterHash, err := parseReporterHash(r)
	if err == nil {
		_, err = parseExtensionVersion(r)
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), databaseTimeout)
	defer cancel()
	if err := h.service.DeleteReporter(ctx, reporterHash); err != nil {
		slog.Error("Failed to delete a reporter's reports", "error", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *ReportHandler) GetSegments(w http.ResponseWriter, r *http.Request) {
	req, ok := parseRequest(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), databaseTimeout)
	defer cancel()

	response, err := h.service.GetSegments(ctx, req.reporterHash, req.viewing)
	if err != nil {
		writeServiceError(w, err, "Failed to compute segments", req.viewing)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	// It holds the requester's own reports: never one viewer's reply served to another from a cache.
	w.Header().Set("Cache-Control", "no-store")
	if err := json.NewEncoder(w).Encode(response); err != nil {
		slog.Error("Failed to stream JSON response", "error", err, "kind", req.viewing.Kind, "title", req.viewing.Title)
	}
}
