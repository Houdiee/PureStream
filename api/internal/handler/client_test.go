package handler

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestNetworkOf(t *testing.T) {
	cases := map[string]string{
		"203.0.113.7":                  "203.0.113.7",
		"::ffff:203.0.113.7":           "203.0.113.7",
		"2001:db8:aa:bb:1:2:3:4":       "2001:db8:aa:bb::/64",
		"2001:db8:aa:bb:ffff:ffff::99": "2001:db8:aa:bb::/64",
		"not an address":               "",
	}
	for address, want := range cases {
		if got := networkOf(address); got != want {
			t.Errorf("networkOf(%q) = %q, want %q", address, got, want)
		}
	}
}

// What FromOrigin passes on: the status, and the hashed network the request was counted under.
func throughOrigin(secret string, request *http.Request) (int, string) {
	var network string
	next := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { network = networkFrom(r.Context()) })
	recorder := httptest.NewRecorder()
	FromOrigin(secret, []byte("key"), next).ServeHTTP(recorder, request)
	return recorder.Code, network
}

func request(path, secret, visitor string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, path, nil)
	if secret != "" {
		r.Header.Set(OriginHeader, secret)
	}
	if visitor != "" {
		r.Header.Set("CF-Connecting-IP", visitor)
	}
	return r
}

func TestFromOrigin(t *testing.T) {
	const secret = "origin secret"
	path := "/listings/movie/segments"
	if status, _ := throughOrigin(secret, request(path, "", "203.0.113.7")); status != http.StatusForbidden {
		t.Errorf("without the secret: %d, want 403", status)
	}
	if status, _ := throughOrigin(secret, request(path, "wrong", "203.0.113.7")); status != http.StatusForbidden {
		t.Errorf("with a wrong secret: %d, want 403", status)
	}
	if status, _ := throughOrigin(secret, request("/health", "", "")); status != http.StatusOK {
		t.Errorf("the health check without the secret: %d, want 200 (Railway calls it directly)", status)
	}
	_, one := throughOrigin(secret, request(path, secret, "2001:db8:aa:bb::1"))
	_, sameHome := throughOrigin(secret, request(path, secret, "2001:db8:aa:bb::2"))
	_, another := throughOrigin(secret, request(path, secret, "2001:db8:aa:cc::1"))
	if one != sameHome || one == another {
		t.Errorf("one IPv6 home is one network, another home another: %q %q %q", one, sameHome, another)
	}
	// In development, without a secret, the connection's own address counts and the header is ignored.
	_, forged := throughOrigin("", request(path, "", "198.51.100.1"))
	_, own := throughOrigin("", request(path, "", ""))
	if forged != own {
		t.Errorf("without a secret the visitor header must be ignored")
	}
}
