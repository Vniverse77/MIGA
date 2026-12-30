package main

import (
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"

	"github.com/coder/websocket"
)

// A handshake header made of separators must not make the server allocate far more than it received
// (GHSA-33vc-2298-wqj8, fixed in coder/websocket 1.8.16). It is reachable before authentication.
func TestHandshakeHeaderAllocation(t *testing.T) {
	const size = 900 << 10 // below the default 1 MiB header limit of net/http
	for _, header := range []string{"Connection", "Upgrade"} {
		t.Run(header, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/ws", nil)
			r.Header.Set("Connection", "Upgrade")
			r.Header.Set("Upgrade", "websocket")
			r.Header.Set("Sec-WebSocket-Version", "13")
			r.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
			r.Header.Add(header, strings.Repeat(",", size))
			var before, after runtime.MemStats
			runtime.GC()
			runtime.ReadMemStats(&before)
			// The recorder cannot be hijacked, so Accept stops after it has read the headers.
			_, _ = websocket.Accept(httptest.NewRecorder(), r, nil)
			runtime.ReadMemStats(&after)
			got := after.TotalAlloc - before.TotalAlloc
			t.Logf("%d KiB header -> %d KiB allocated", size>>10, got>>10)
			if got > 4*size {
				t.Errorf("allocated %d KiB for a %d KiB header", got>>10, size>>10)
			}
		})
	}
}
