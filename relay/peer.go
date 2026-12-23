package main

import (
	"math"
	"slices"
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
	backlog []frame // read from the database; goes out before queue
	queue   []frame
	missing int64           // smallest ts that was not queued, or nothingNew
	gone    map[msgKey]bool // taken back while the backlog is being read; nil when it is not
}

// newPeer starts with everything missing: the first thing run does is to deliver what waited while the client was away.
func newPeer(c *websocket.Conn, load func(since int64) []frame) *peer {
	p := &peer{c: c, load: load, reply: make(chan frame, peerReply), wake: make(chan struct{}, 1), closed: make(chan struct{})}
	p.signal()
	return p
}

type msgKey struct{ from, id string }

// drop forgets the waiting copy of a message that its sender took back (its database row is already deleted).
// Only a frame that is being written at this moment can still arrive.
func (p *peer) drop(from, id string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	is := func(f frame) bool { return f.From == from && f.ID == id }
	p.backlog = slices.DeleteFunc(p.backlog, is)
	p.queue = slices.DeleteFunc(p.queue, is)
	if p.gone != nil {
		p.gone[msgKey{from, id}] = true
	}
}

// refill reads the waiting messages with ts >= since into the backlog, without those taken back meanwhile.
func (p *peer) refill(since int64) {
	rows := p.load(since)
	p.mu.Lock()
	defer p.mu.Unlock()
	p.backlog = slices.DeleteFunc(rows, func(f frame) bool { return p.gone[msgKey{f.From, f.ID}] })
	p.gone = nil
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

// next takes the oldest waiting frame. When there is none and something is missing, `since` says from when on, and
// refill must follow.
func (p *peer) next() (f frame, ok bool, since int64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, q := range []*[]frame{&p.backlog, &p.queue} {
		if len(*q) == 0 {
			continue
		}
		f, (*q)[0] = (*q)[0], frame{}
		if *q = (*q)[1:]; len(*q) == 0 {
			*q = nil // drop the array: an idle connection keeps no message bodies
		}
		return f, true, nothingNew
	}
	if since, p.missing = p.missing, nothingNew; since != nothingNew {
		p.gone = map[msgKey]bool{}
	}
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
				select {
				case <-stop:
					return
				default:
				}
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
				p.refill(since)
			}
		}
	}
}
