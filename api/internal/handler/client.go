package handler

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net"
	"net/http"
	"net/netip"
)

// The header a Cloudflare rule adds to every request it passes on, holding the origin secret.
const OriginHeader = "X-Origin-Secret"

type networkKey struct{}

// Where a request comes from, for the limit on new reporters: the visitor's network, as a keyed hash (never the
// address). With an origin secret set (production, behind Cloudflare), every request must carry it, except the health
// check Railway calls directly, and the visitor's address is Cloudflare's CF-Connecting-IP: anyone reaching the server
// another way could set that header to anything. Without a secret (development), it's the connection's own address.
func FromOrigin(secret string, key []byte, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		address, _, _ := net.SplitHostPort(r.RemoteAddr)
		if secret != "" && r.URL.Path != "/health" {
			if subtle.ConstantTimeCompare([]byte(r.Header.Get(OriginHeader)), []byte(secret)) != 1 {
				http.Error(w, "Not allowed", http.StatusForbidden)
				return
			}
			address = r.Header.Get("CF-Connecting-IP")
		}
		mac := hmac.New(sha256.New, key)
		mac.Write([]byte(networkOf(address)))
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), networkKey{}, hex.EncodeToString(mac.Sum(nil)))))
	})
}

// An IPv4 address is its own network; an IPv6 one counts by its /64, since one home connection gets a whole /64.
// Anything unreadable shares one network.
func networkOf(address string) string {
	ip, err := netip.ParseAddr(address)
	if err != nil {
		return ""
	}
	ip = ip.Unmap()
	if ip.Is4() {
		return ip.String()
	}
	prefix, err := ip.Prefix(64)
	if err != nil {
		return ""
	}
	return prefix.String()
}

// The hashed network FromOrigin found for this request.
func networkFrom(ctx context.Context) string {
	network, _ := ctx.Value(networkKey{}).(string)
	return network
}
