package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket/wsjson"
)

func num(id string) int {
	n := -1
	fmt.Sscanf(id, "m%d", &n)
	return n
}

// Live messages of one sender arrive in the order the relay took them, burst after burst.
func TestLivePushKeepsOrder(t *testing.T) {
	for round := 0; round < 60; round++ {
		_, url := testServer(t)
		a, b := dial(t, url), dial(t, url)
		for i := 0; i < 25; i++ {
			a.write(t, frame{T: "send", To: b.addr, ID: fmt.Sprintf("m%d", i), Body: fmt.Sprintf("%2000d", i)})
		}
		for next := 0; next < 25; {
			f, ok := b.readFor(3 * time.Second)
			if i := num(f.ID); !ok || i > next {
				t.Fatalf("round %d: message %d is %q (ok %v)", round, next, f.ID, ok)
			} else if i == next {
				next++
			} // smaller: sent twice (it arrived while the backlog was read), which clients ignore
		}
		a.c.CloseNow()
		b.c.CloseNow()
	}
}

// fill stores n messages for rcpt and pushes them like accept does, without its queue checks (they add up the
// whole queue for every message, which takes long under -race).
func fill(t *testing.T, s *server, from, rcpt string, first, n, size int) {
	t.Helper()
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	body := strings.Repeat("x", size)
	var out []frame
	for i := first; i < first+n; i++ {
		f := frame{T: "msg", From: from, ID: fmt.Sprintf("m%d", i), Body: body, TS: time.Now().UnixMilli()}
		if _, err := tx.Exec(`INSERT INTO messages (rcpt, sender, id, body, ts, silent) VALUES (?,?,?,?,?,0)`, rcpt, from, f.ID, body, f.TS); err != nil {
			t.Fatal(err)
		}
		out = append(out, f)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for p := range s.clients[rcpt] {
		for _, f := range out {
			p.push(f)
		}
	}
}

func randAddr(t *testing.T) string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(b)
}

// A receiver that stops reading holds up nobody, keeps a bounded queue, and still gets everything in order.
func TestSlowReceiver(t *testing.T) {
	s, url := testServer(t)
	slow, fast := dial(t, url), dial(t, url)
	slow.c.SetReadLimit(maxFrameBytes)
	from := randAddr(t)
	const n = 1500
	start := time.Now()
	fill(t, s, from, slow.addr, 0, n, 12000) // 18 MB: far more than socket buffers and the queue hold
	other := dial(t, url)
	other.write(t, frame{T: "send", To: fast.addr, ID: "m0", Body: "x"})
	if f, ok := other.readFor(time.Second); !ok || f.T != "sent" {
		t.Fatalf("sender: %+v %v", f, ok)
	}
	if f, ok := fast.readFor(time.Second); !ok || f.ID != "m0" {
		t.Fatalf("other client: %+v %v", f, ok)
	}
	if d := time.Since(start); d > 4*time.Second {
		t.Fatalf("sending to a stuck receiver took %v", d)
	}
	s.mu.RLock()
	for p := range s.clients[slow.addr] {
		p.mu.Lock()
		q, backlog, missing, reading := len(p.queue), len(p.backlog), p.missing, p.gone != nil
		p.mu.Unlock()
		// The rest is still marked as missing, or the writer is already reading it from the database.
		if q > peerQueue || missing == nothingNew && backlog == 0 && !reading {
			t.Fatalf("queue %d, backlog %d, missing %d", q, backlog, missing)
		}
	}
	s.mu.RUnlock()

	next := 0
	for next < n {
		f, ok := slow.readFor(3 * time.Second)
		if !ok {
			t.Fatalf("stopped after %d messages", next)
		}
		switch i := num(f.ID); {
		case i == next:
			next++
		case i > next:
			t.Fatalf("message %d before %d", i, next)
		} // smaller: sent twice, which clients ignore
	}
}

// A receiver that never reads again is dropped after the write timeout, and its messages stay queued.
func TestDeadReceiverIsDropped(t *testing.T) {
	s, url := testServer(t)
	dead := dial(t, url)
	fill(t, s, randAddr(t), dead.addr, 0, 1500, 12000)
	for end := time.Now().Add(writeTimeout + 5*time.Second); s.online(dead.addr); time.Sleep(50 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("still registered")
		}
	}
	if n := queued(t, s); n != 1500 {
		t.Fatalf("%d messages left, want 1500", n)
	}
}

// What waited comes first and in order, also when new messages arrive while it is being delivered. Pings are
// answered in between: a client gives up after 8 s without a frame.
func TestBacklogThenLive(t *testing.T) {
	s, url := testServer(t)
	b := dial(t, url)
	b.c.CloseNow()
	for s.online(b.addr) {
		time.Sleep(5 * time.Millisecond)
	}
	from := randAddr(t)
	fill(t, s, from, b.addr, 0, 400, 2000)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	b2 := dialAs(t, url, b.priv).c
	fill(t, s, from, b.addr, 400, 200, 2000)
	if err := wsjson.Write(ctx, b2, frame{T: "ping"}); err != nil {
		t.Fatal(err)
	}
	next, pongAt := 0, -1
	for next < 600 || pongAt < 0 {
		var f frame
		if err := wsjson.Read(ctx, b2, &f); err != nil {
			t.Fatalf("after %d: %v", next, err)
		}
		if f.T == "pong" {
			pongAt = next
			continue
		}
		if i := num(f.ID); i == next {
			next++
		} else if i > next {
			t.Fatalf("message %d before %d", i, next)
		}
	}
}

// unsend also takes back a copy that already waits in memory for a slow receiver: in the backlog read from the
// database, and in the queue of new messages.
func TestUnsendDropsWaitingCopies(t *testing.T) {
	s, url := testServer(t)
	slow, a := dial(t, url), dial(t, url)
	fill(t, s, a.addr, slow.addr, 0, 1500, 12000)
	time.Sleep(700 * time.Millisecond) // the socket is full now, the rest of the backlog is in memory
	fill(t, s, a.addr, slow.addr, 1500, 20, 100)
	gone := map[int]bool{1490: true, 1510: true}
	for i := range gone {
		a.write(t, frame{T: "unsend", To: slow.addr, ID: fmt.Sprintf("m%d", i)})
		if f, ok := a.readFor(2 * time.Second); !ok || f.T != "unsent" || f.Found == nil || !*f.Found {
			t.Fatalf("unsend m%d: %+v %v", i, f, ok)
		}
	}
	for last := -1; last < 1519; {
		f, ok := slow.readFor(3 * time.Second)
		if !ok {
			t.Fatalf("stopped after m%d", last)
		}
		last = num(f.ID)
		if gone[last] {
			t.Errorf("m%d was taken back (found) and still delivered", last)
		}
	}
}

func TestStampOnlyGoesForward(t *testing.T) {
	const h = 3_600_000
	s := &server{}
	for i, c := range [][2]int64{
		{9 * h, 9 * h}, {9 * h, 9*h + 1}, {9*h - 10, 9*h + 2}, {9*h + 50, 9*h + 50},
		{9*h - 60_000, 9*h + 51}, // corrected by a minute: the order stays
		{2 * h, 2 * h},           // it was hours ahead: follow the clock, or every message would carry a wrong time
		{2 * h, 2*h + 1},
	} {
		if got := s.stamp(c[0]); got != c[1] {
			t.Fatalf("step %d: clock %d gave %d, want %d", i, c[0], got, c[1])
		}
	}
}

// After a restart new messages still sort behind the waiting ones, even if the clock was set back meanwhile.
// One absurd time in the database does not pull the times of all later messages with it.
func TestStampAfterRestart(t *testing.T) {
	now := time.Now().UnixMilli()
	for _, c := range []struct {
		name    string
		waiting []int64
		want    int64
	}{
		{"empty", nil, now},
		{"older", []int64{now - 5000}, now},
		{"clock set back a minute", []int64{now - 5, now + 60_000}, now + 60_001},
		{"one from 2099", []int64{4_070_908_800_000}, now},
		{"both", []int64{now + 60_000, 4_070_908_800_000}, now + 60_001},
	} {
		s, _ := testServer(t)
		for i, ts := range c.waiting {
			if _, err := s.db.Exec(`INSERT INTO messages (rcpt, sender, id, body, ts, silent) VALUES ('r','s',?,'x',?,0)`, i, ts); err != nil {
				t.Fatal(err)
			}
		}
		s.resumeClock(now)
		if got := s.stamp(now); got != c.want {
			t.Errorf("%s: %d, want %d (%+d)", c.name, got, c.want, got-c.want)
		}
	}
}
