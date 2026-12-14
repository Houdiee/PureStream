package service

import (
	"context"

	"github.com/Houdiee/PureStream/api/internal/listing"
	"github.com/Houdiee/PureStream/api/internal/report"
	"github.com/Houdiee/PureStream/api/internal/repository"
	"github.com/Houdiee/PureStream/api/internal/segments"
)

type ReportService struct {
	reportRepo *repository.ReportRepository
}

func NewReportService(reportRepo *repository.ReportRepository) *ReportService {
	return &ReportService{reportRepo}
}

func (s *ReportService) ReplaceOwnReports(ctx context.Context, reporterHash, extensionVersion, network string, viewing listing.Listing, own report.OwnReports) error {
	return s.reportRepo.ReplaceOwnReports(ctx, reporterHash, extensionVersion, network, viewing, own.Normalize())
}

func (s *ReportService) DeleteReporter(ctx context.Context, reporterHash string) error {
	return s.reportRepo.DeleteReporter(ctx, reporterHash)
}

// The body of GET …/segments.
type SegmentsResponse struct {
	// Community segments from everyone else's reports.
	Segments []segments.Segment `json:"segments"`
	// The requester's own reports that apply.
	Own report.OwnReports `json:"own"`
}

func (s *ReportService) GetSegments(ctx context.Context, reporterHash string, viewing listing.Listing) (SegmentsResponse, error) {
	candidates, err := s.reportRepo.ReportsForListing(ctx, viewing)
	if err != nil {
		return SegmentsResponse{}, err
	}
	applicable := segments.ForListing(candidates, viewing)
	return SegmentsResponse{
		Segments: segments.CommunitySegments(applicable, reporterHash),
		Own:      report.OwnReportsOf(applicable, reporterHash),
	}, nil
}
