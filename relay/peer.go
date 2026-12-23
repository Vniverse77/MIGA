package main

import (
	"math"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const (
	peerQueue  = 64 // frames waiting for one connection; what does not fit stays in the database
	peerReply  = 32 // answers (sent, pong, error) waiting for one connection
	nothingNew = math.MaxInt64
)

// peer is one authenticated connection. Everything that goes to it after the handshake is written by one
// goroutine (run), so frames leave in the order they were queued and a slow receiver blocks nobody else.
//
// The queue is short on purpose: the database already holds every message until it is acknowledged. When the
// queue is full, or while older messages are still being read, push only remembers from which time on something
// is missing and run reads that part from the database again. A frame can then be sent twice (clients drop
// known ids, as they do after a reconnect), but it is never lost or overtaken, and memory stays bounded.
type peer struct {
	c      *websocket.Conn
	load   func(since int64) []frame // the waiting frames with ts >= since, oldest first
	reply  chan frame
	wake   chan struct{} // capacity 1: "queue or missing changed"
	closed chan struct{}

	mu      sync.Mutex
	queue   []frame
	missing int64 // smallest ts that was not queued, or nothingNew
}

// newPeer starts with everything missing: the first thing run does is to deliver what waited while the client was away.
func newPeer(c *websocket.Conn, load func(since int64) []frame) *peer {
	p := &peer{c: c, load: load, reply: make(chan frame, peerReply), wake: make(chan struct{}, 1), closed: make(chan struct{})}
	p.signal()
	return p
}

func (p *peer) signal() {
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

// push queues a stored frame. It never blocks.
func (p *peer) push(f frame) {
	p.mu.Lock()
	if p.missing != nothingNew || len(p.queue) >= peerQueue {
		p.missing = min(p.missing, f.TS)
	} else {
		p.queue = append(p.queue, f)
	}
	p.mu.Unlock()
	p.signal()
}

// pushLive queues an ephemeral frame, or forgets it when the receiver cannot keep up. It never blocks.
func (p *peer) pushLive(f frame) {
	p.mu.Lock()
	if p.missing == nothingNew && len(p.queue) < peerQueue {
		p.queue = append(p.queue, f)
	}
	p.mu.Unlock()
	p.signal()
}

// answer queues a reply to the client's own request. A client that sends requests but does not read the
// answers only holds up itself; after writeTimeout its connection is given up (false).
func (p *peer) answer(f frame) bool {
	select {
	case p.reply <- f:
		return true
	case <-p.closed:
		return false
	default:
	}
	t := time.NewTimer(writeTimeout)
	defer t.Stop()
	select {
	case p.reply <- f:
		return true
	case <-p.closed:
		return false
	case <-t.C:
		return false
	}
}

// next takes the oldest queued frame. When the queue is empty and something is missing, `since` says from when on.
func (p *peer) next() (f frame, ok bool, since int64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.queue) > 0 {
		f, p.queue = p.queue[0], p.queue[1:]
		if len(p.queue) == 0 {
			p.queue = nil // drop the array: an idle connection keeps no message bodies
		}
		return f, true, nothingNew
	}
	since, p.missing = p.missing, nothingNew
	return frame{}, false, since
}

// write sends one frame, after any answers that are waiting: a long backlog must not delay a pong.
func (p *peer) write(f frame) bool {
	for {
		select {
		case r := <-p.reply:
			if send(p.c, r) != nil {
				return false
			}
			continue
		default:
		}
		return send(p.c, f) == nil
	}
}

// run writes until the connection fails or stop is closed. A failed write closes the connection, which also
// ends the reading side; the client reconnects and gets everything it did not acknowledge.
func (p *peer) run(stop <-chan struct{}) {
	defer close(p.closed)
	defer p.c.CloseNow()
	for {
		select {
		case <-stop:
			return
		case r := <-p.reply:
			if send(p.c, r) != nil {
				return
			}
		case <-p.wake:
			for {
				f, ok, since := p.next()
				if ok {
					if !p.write(f) {
						return
					}
					continue
				}
				if since == nothingNew {
					break
				}
				for _, m := range p.load(since) {
					select {
					case <-stop:
						return
					default:
					}
					if !p.write(m) {
						return
					}
				}
			}
		}
	}
}
