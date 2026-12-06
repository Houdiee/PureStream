package handler

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"

	"github.com/Houdiee/PureStream/api/internal/listing"
	"github.com/Houdiee/PureStream/api/internal/report"
)

const (
	reporterIDHeader       = "X-Reporter-Id"
	extensionVersionHeader = "X-PureStream-Version"
)

func parseReporterHash(r *http.Request) (string, error) {
	id := r.Header.Get(reporterIDHeader)
	if id == "" {
		return "", errors.New("Reporter ID is required")
	}
	if !report.ValidReporterID(id) {
		return "", errors.New("Invalid reporter ID")
	}
	return report.HashReporterID(id), nil
}

// The version of the extension asking, on every request: stored with what it saves, so a release's reports can
// be found later.
func parseExtensionVersion(r *http.Request) (string, error) {
	version := r.Header.Get(extensionVersionHeader)
	if version == "" {
		return "", errors.New("Extension version is required")
	}
	if !report.ValidExtensionVersion(version) {
		return "", errors.New("Invalid extension version")
	}
	return version, nil
}

// A whole number, if given; whether it's in range is the listing's to say (listing.New).
func optionalInt(q url.Values, name string) (*int, error) {
	raw := q.Get(name)
	if raw == "" {
		return nil, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return nil, errors.New("Invalid " + name)
	}
	return &n, nil
}

// The listing from the {kind} path segment and ?platform=&title= and, for a show,
// &season=&episode=&episode_title=.
func parseListing(r *http.Request) (listing.Listing, error) {
	q := r.URL.Query()
	season, err := optionalInt(q, "season")
	if err != nil {
		return listing.Listing{}, err
	}
	episode, err := optionalInt(q, "episode")
	if err != nil {
		return listing.Listing{}, err
	}
	return listing.New(q.Get("platform"), listing.Kind(r.PathValue("kind")), q.Get("title"), season, episode, q.Get("episode_title"))
}
