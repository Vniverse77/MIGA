// MIGA relay: forwards and briefly stores end-to-end encrypted messages.
// It never sees plaintext. See docs/PROTOCOL.md.
package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	_ "modernc.org/sqlite"
)

const (
	authPrefix            = "miga-auth-v0:"
	maxBody               = 24000
	maxFrameBytes         = 32 << 10
	maxQueue              = 1000
	messageTTL            = 30 * 24 * time.Hour
	maxAhead              = 10 * 60 * 1000 // ms, see stamp
	watchTokenTTL         = 90 * 24 * time.Hour
	maxWatchTokensPerUser = 16
	maxPendingWakes       = 50
	idleTimeout           = 90 * time.Second
	writeTimeout          = 5 * time.Second
	rateWindow            = 10 * time.Second
	rateLimit             = 30
	ephLimit              = 10 // ephemeral frames per connection per second
)

var (
	idPattern    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	watchPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{32,128}$`)
)

type frame struct {
	T     string `json:"t"`
	Nonce string `json:"nonce,omitempty"`
	Pub   string `json:"pub,omitempty"`
	Sig   string `json:"sig,omitempty"`
	To    string `json:"to,omitempty"`
	From  string `json:"from,omitempty"`
	ID    string `json:"id,omitempty"`
	Body  string `json:"body,omitempty"`
	TS    int64  `json:"ts,omitempty"`
	Err   string `json:"err,omitempty"`
	Found *bool  `json:"found,omitempty"`
	// Eph marks an ephemeral frame (live typing): forwarded only to devices that are online right
	// now, never queued or stored, never acknowledged.
	Eph    bool   `json:"eph,omitempty"`
	Token  string `json:"token,omitempty"`
	Silent bool   `json:"silent,omitempty"`
}

type server struct {
	db      *sql.DB
	origins []string
	g       *guard // per-IP and global limits; nil allows everything

	mu       sync.RWMutex
	clients  map[string]map[*peer]struct{}
	watchers map[string]map[*peer]string // connection -> token_hash

	// Held while a message is stored and pushed, or deleted and dropped: an unsend cannot slip in between.
	storeMu sync.Mutex

	stampMu sync.Mutex
	lastTS  int64
}

func main() {
	if len(os.Args) == 3 && os.Args[1] == "backup" {
		if err := backupDB(env("MIGA_DB", "miga.db"), os.Args[2]); err != nil {
			log.Fatalf("backup: %v", err)
		}
		return
	}
	addr := env("MIGA_ADDR", "127.0.0.1:8787")
	dbPath := env("MIGA_DB", "miga.db")
	static := os.Getenv("MIGA_STATIC")

	db, err := sql.Open("sqlite", "file:"+dbPath+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	db.SetMaxOpenConns(1)
	if err := createSchema(db); err != nil {
		log.Fatalf("create table: %v", err)
	}

	s := &server{
		db:       db,
		clients:  map[string]map[*peer]struct{}{},
		watchers: map[string]map[*peer]string{},
	}
	if o := os.Getenv("MIGA_ORIGINS"); o != "" {
		s.origins = strings.Split(o, ",")
	}
	lim := limitsFromEnv()
	s.g = newGuard(lim, os.Getenv("MIGA_TRUST_PROXY") == "1")
	s.refreshQueueTotal()
	s.resumeClock(time.Now().UnixMilli())
	go s.g.pruneLoop()
	go s.purgeLoop()
	go func() {
		for { // acks free space; keep the global estimate honest
			time.Sleep(time.Minute)
			s.refreshQueueTotal()
		}
	}()

	blobDir := env("MIGA_BLOBS", filepath.Join(filepath.Dir(dbPath), "blobs"))
	blobs, err := newBlobStore(db, blobDir, lim.BlobQuota, s.origins)
	if err != nil {
		log.Fatalf("blob store: %v", err)
	}
	blobs.g, blobs.rateMax, blobs.maxActive = s.g, lim.BlobPerWindow, lim.BlobUploads
	go blobs.cleanupLoop()

	mux := http.NewServeMux()
	mux.HandleFunc("/ws", s.handleWS)
	blobs.register(mux)
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok\n")) })
	if static != "" {
		mux.Handle("/", securityHeaders(http.FileServer(noListing{http.Dir(static)}), os.Getenv("MIGA_TRUST_PROXY") == "1"))
	}

	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	log.Printf("miga relay listening on %s (db=%s static=%q)", addr, dbPath, static)
	log.Fatal(srv.ListenAndServe())
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// Content Security Policy for the static site and web app, by kind of response.
//
// HTML pages: SvelteKit embeds a <meta> policy in every prerendered page, with the hash of the one inline bootstrap script
// (it differs per page and per build). A browser enforces header and meta together, so for HTML this header carries what a
// <meta> cannot (frame-ancestors) plus the non-script directives, and leaves script-src to the page's own policy.
//
// Everything else (workers, the service worker, scripts, SVG, 404 text): no <meta> exists, so the header IS the policy.
// Scripts and workers get `default-src 'none'; script-src 'self'; connect-src 'self'` (the service worker fetches its own
// origin); an SVG gets `script-src 'none'`, so opening it directly cannot run script on the app's origin.
// host is the request host: the web app talks to the relay on its own origin (ws[s]://host/ws).
var hostOK = regexp.MustCompile(`^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+)(:[0-9]{1,5})?$`)

func staticCSP(host string, secure bool) string {
	connect := "'self'"
	if hostOK.MatchString(host) {
		scheme := "ws://"
		if secure {
			scheme = "wss://"
		}
		connect += " " + scheme + host
	}
	return "frame-ancestors 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; " +
		"connect-src " + connect + "; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; " +
		"worker-src 'self' blob:; manifest-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'"
}

// Policies by what is actually sent (decided in WriteHeader from the status and Content-Type, not from the URL: a 404 or a
// redirect on a page-like path has no <meta> either).
const (
	svgCSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
	// Firefox applies a stylesheet's own response policy to the stylesheet itself and to what it loads (fonts, images).
	cssCSP   = "default-src 'none'; style-src 'self'; font-src 'self' data:; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'"
	assetCSP = "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
)

// cspWriter sets Content-Security-Policy when the status line is written.
type cspWriter struct {
	http.ResponseWriter
	host        string
	secure      bool
	wroteHeader bool
}

func (w *cspWriter) WriteHeader(code int) {
	if !w.wroteHeader {
		w.wroteHeader = true
		ct := strings.ToLower(w.Header().Get("Content-Type"))
		switch {
		case code == http.StatusNotModified:
			// A 304 carries no body: the browser keeps the policy it stored with the page (a different one here would replace it).
		case (code == http.StatusOK || code == http.StatusPartialContent) && strings.HasPrefix(ct, "text/html"):
			w.Header().Set("Content-Security-Policy", staticCSP(w.host, w.secure))
		case strings.HasPrefix(ct, "text/css"):
			w.Header().Set("Content-Security-Policy", cssCSP)
		case strings.HasPrefix(ct, "image/svg+xml"):
			w.Header().Set("Content-Security-Policy", svgCSP)
		default: // scripts, workers, 404 and redirect bodies, everything else: the header is the whole policy
			w.Header().Set("Content-Security-Policy", assetCSP)
		}
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *cspWriter) Write(b []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(b)
}

// securityHeaders wraps the static file server. X-Forwarded-Proto is only believed behind a trusted proxy.
func securityHeaders(next http.Handler, trustProxy bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Frame-Options", "DENY")
		secure := r.TLS != nil || (trustProxy && r.Header.Get("X-Forwarded-Proto") == "https")
		next.ServeHTTP(&cspWriter{ResponseWriter: w, host: r.Host, secure: secure}, r)
	})
}

// noListing hides directories that have no index.html, so the file server never prints a directory listing.
type noListing struct{ fs http.FileSystem }

func (n noListing) Open(name string) (http.File, error) {
	f, err := n.fs.Open(name)
	if err != nil {
		return nil, err
	}
	if st, err := f.Stat(); err == nil && st.IsDir() {
		if idx, err := n.fs.Open(strings.TrimSuffix(name, "/") + "/index.html"); err != nil {
			f.Close()
			return nil, os.ErrNotExist
		} else {
			idx.Close()
		}
	}
	return f, nil
}

func isAddr(s string) bool {
	if len(s) != 64 || s != strings.ToLower(s) {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func (s *server) handleWS(w http.ResponseWriter, r *http.Request) {
	if s.g != nil {
		ip := clientIP(r, s.g.trustProxy)
		if !s.g.connRate.allow(ip, time.Now()) || !s.g.conns.acquire(ip, s.g.l.MaxConnsPerIP) {
			// Before the upgrade: cheap, and clients treat a failed connect as "offline, retry later".
			http.Error(w, "too many connections", http.StatusTooManyRequests)
			return
		}
		defer s.g.conns.release(ip)
	}
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.origins})
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(maxFrameBytes)
	ctx := r.Context()

	// Challenge-response: the client proves it owns the secret key of its address.
	nonce := make([]byte, 32)
	if _, err := rand.Read(nonce); err != nil {
		return
	}
	nonceHex := hex.EncodeToString(nonce)
	if send(c, frame{T: "challenge", Nonce: nonceHex}) != nil {
		return
	}
	var a frame
	if read(ctx, c, &a, 15*time.Second) != nil {
		c.Close(websocket.StatusPolicyViolation, "auth expected")
		return
	}
	if a.T == "watch" {
		s.handleWatch(ctx, c, a)
		return
	}
	if a.T != "auth" || !isAddr(a.Pub) {
		c.Close(websocket.StatusPolicyViolation, "auth expected")
		return
	}
	pub, _ := hex.DecodeString(a.Pub)
	sig, err := hex.DecodeString(a.Sig)
	if err != nil || len(sig) != ed25519.SignatureSize ||
		!ed25519.Verify(ed25519.PublicKey(pub), []byte(authPrefix+nonceHex), sig) {
		c.Close(websocket.StatusPolicyViolation, "bad signature")
		return
	}
	me := a.Pub

	if send(c, frame{T: "ready"}) != nil {
		return
	}
	// From here on only p.run writes to the connection: first what waited, then what arrives.
	p := newPeer(c, func(since int64) []frame { return s.pending(me, since) })
	s.register(me, p)
	defer s.unregister(me, p)
	stop := make(chan struct{})
	defer close(stop)
	go p.run(stop)

	ip := ""
	if s.g != nil {
		ip = clientIP(r, s.g.trustProxy)
	}
	ipOK := func() bool { return s.g == nil || s.g.msgRate.allow(ip, time.Now()) }
	windowStart, sent := time.Now(), 0
	ephStart, ephSent := time.Now(), 0
	for ok := true; ok; {
		var f frame
		if read(ctx, c, &f, idleTimeout) != nil {
			return
		}
		switch f.T {
		case "ping":
			ok = p.answer(frame{T: "pong"})
		case "ack":
			if isAddr(f.From) && idPattern.MatchString(f.ID) {
				s.db.Exec(`DELETE FROM messages WHERE rcpt=? AND sender=? AND id=?`, me, f.From, f.ID)
			}
		case "watch_reg":
			if !watchPattern.MatchString(f.Token) {
				ok = p.answer(frame{T: "error", Err: "bad_frame"})
				continue
			}
			if err := s.registerWatchToken(me, f.Token); err != nil {
				log.Printf("watch_reg: %v", err)
				ok = p.answer(frame{T: "error", Err: "bad_frame"})
				continue
			}
			ok = p.answer(frame{T: "watch_ok"})
		case "watch_del":
			if watchPattern.MatchString(f.Token) {
				s.deleteWatchToken(me, f.Token)
			}
			ok = p.answer(frame{T: "watch_ok"})
		case "unsend":
			if now := time.Now(); now.Sub(windowStart) > rateWindow {
				windowStart, sent = now, 0
			}
			sent++
			switch {
			case sent > rateLimit || !ipOK():
				ok = p.answer(frame{T: "error", Err: "rate_limited", ID: f.ID})
			case !isAddr(f.To) || !idPattern.MatchString(f.ID):
				ok = p.answer(frame{T: "error", Err: "bad_frame", ID: f.ID})
			default:
				ok = s.unsend(p, me, f)
			}
		case "send":
			if f.Eph {
				// Separate, per-second budget so live typing cannot use up the message limit.
				if now := time.Now(); now.Sub(ephStart) > time.Second {
					ephStart, ephSent = now, 0
				}
				ephSent++
				if ephSent <= ephLimit && isAddr(f.To) && f.Body != "" && len(f.Body) <= maxBody {
					s.forwardEphemeral(me, f)
				}
				continue // silent: no "sent", no errors, nothing stored
			}
			if now := time.Now(); now.Sub(windowStart) > rateWindow {
				windowStart, sent = now, 0
			}
			sent++
			switch {
			case sent > rateLimit || !ipOK():
				ok = p.answer(frame{T: "error", Err: "rate_limited", ID: f.ID})
			case !isAddr(f.To) || !idPattern.MatchString(f.ID) || f.Body == "":
				ok = p.answer(frame{T: "error", Err: "bad_frame", ID: f.ID})
			case len(f.Body) > maxBody:
				ok = p.answer(frame{T: "error", Err: "too_large", ID: f.ID})
			default:
				ok = s.accept(p, me, ip, f)
			}
		default:
			ok = p.answer(frame{T: "error", Err: "bad_frame"})
		}
	}
}

// stamp makes the time of a message from the clock: always later than the one before. Clients sort by it, so two
// messages in one millisecond, or a clock that is set back, must not change the order.
//
// The rule has a limit, maxAhead: the last time counts only while it is at most that far ahead of the clock. So a clock
// that was set back by minutes changes nothing but adds a millisecond per message until it catches up, while one absurd
// time (a clock that was days ahead) is not carried on into every later message. Beyond the limit a right time wins over the order.
func (s *server) stamp(now int64) int64 {
	s.stampMu.Lock()
	defer s.stampMu.Unlock()
	if now <= s.lastTS && s.lastTS-now <= maxAhead {
		now = s.lastTS + 1
	}
	s.lastTS = now
	return now
}

// resumeClock continues after the newest waiting message when the relay starts, by the same rule as stamp.
func (s *server) resumeClock(now int64) {
	var last int64
	if err := s.db.QueryRow(`SELECT COALESCE(MAX(ts),0) FROM messages WHERE ts<=?`, now+maxAhead).Scan(&last); err != nil {
		log.Printf("last message time: %v", err)
		return
	}
	s.stampMu.Lock()
	defer s.stampMu.Unlock()
	s.lastTS = max(s.lastTS, last)
}

// accept stores a message and pushes it to the recipient if online. False: the sender's connection is over.
func (s *server) accept(p *peer, from, ip string, f frame) bool {
	lim := defaultLimits()
	if s.g != nil {
		lim = s.g.l
	}
	// Queue policy: when a recipient's queue is full, NEW messages are rejected ("queue_full");
	// queued messages are never evicted, they only leave on ack, unsend or after messageTTL.
	var queued int
	var queuedBytes int64
	if err := s.db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(LENGTH(body)),0) FROM messages WHERE rcpt=?`, f.To).Scan(&queued, &queuedBytes); err != nil {
		log.Printf("count queue: %v", err)
		return true
	}
	if queued >= lim.QueueMsgs || queuedBytes+int64(len(f.Body)) > lim.QueueBytes {
		return p.answer(frame{T: "error", Err: "queue_full", ID: f.ID})
	}
	if s.g != nil {
		if s.g.queueTotal.Load()+int64(len(f.Body)) > lim.QueueTotalBytes {
			return p.answer(frame{T: "error", Err: "queue_full", ID: f.ID})
		}
		// A message to a recipient who has nothing queued and is not online is the cheap way to
		// create junk queues for addresses nobody owns: budget it per IP.
		if queued == 0 && !s.online(f.To) && !s.g.newRcpt.allow(ip, time.Now()) {
			return p.answer(frame{T: "error", Err: "rate_limited", ID: f.ID})
		}
	}
	stored, err := s.store(from, f)
	if err != nil {
		log.Printf("store message: %v", err)
		return true
	}
	if stored && s.g != nil {
		s.g.queueTotal.Add(int64(len(f.Body)))
	}
	// Also for a duplicate id from a client retry, which is already stored and pushed. Last: a sender that is slow to
	// read must not delay the delivery.
	return p.answer(frame{T: "sent", ID: f.ID})
}

// store puts a message into the queue and pushes it to whoever is online. False: this id is already waiting.
func (s *server) store(from string, f frame) (bool, error) {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	ts := s.stamp(time.Now().UnixMilli())
	res, err := s.db.Exec(`INSERT OR IGNORE INTO messages (rcpt, sender, id, body, ts, silent) VALUES (?,?,?,?,?,?)`,
		f.To, from, f.ID, f.Body, ts, f.Silent)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, nil
	}
	out := frame{T: "msg", From: from, ID: f.ID, Body: f.Body, TS: ts}
	wake := frame{T: "wake", From: from, ID: f.ID, TS: ts}
	s.mu.RLock()
	for rc := range s.clients[f.To] {
		rc.push(out)
	}
	if !f.Silent {
		for wc := range s.watchers[f.To] {
			wc.push(wake)
		}
	}
	s.mu.RUnlock()
	return true, nil
}

// forwardEphemeral pushes a frame to the recipient's connected devices and forgets it.
func (s *server) forwardEphemeral(from string, f frame) {
	out := frame{T: "msg", From: from, Body: f.Body, TS: time.Now().UnixMilli(), Eph: true}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for rc := range s.clients[f.To] {
		rc.pushLive(out)
	}
}

// unsend deletes a message that is still queued. Only its original sender can do that:
// the sender comes from the authenticated connection, never from the frame. Copies waiting for a slow receiver go too.
func (s *server) unsend(p *peer, from string, f frame) bool {
	s.storeMu.Lock()
	res, err := s.db.Exec(`DELETE FROM messages WHERE rcpt=? AND sender=? AND id=?`, f.To, from, f.ID)
	if err == nil {
		s.mu.RLock()
		for rc := range s.clients[f.To] {
			rc.drop(from, f.ID)
		}
		s.mu.RUnlock()
	}
	s.storeMu.Unlock()
	if err != nil {
		log.Printf("unsend: %v", err)
		return true
	}
	n, _ := res.RowsAffected()
	found := n > 0
	return p.answer(frame{T: "unsent", ID: f.ID, Found: &found})
}

// pending returns the waiting messages with ts >= since in the order they were accepted (rowid breaks ties
// within one millisecond).
func (s *server) pending(rcpt string, since int64) []frame {
	rows, err := s.db.Query(`SELECT sender, id, body, ts FROM messages WHERE rcpt=? AND ts>=? ORDER BY ts, rowid`, rcpt, since)
	if err != nil {
		log.Printf("load queue: %v", err)
		return nil
	}
	defer rows.Close()
	var out []frame
	for rows.Next() {
		f := frame{T: "msg"}
		if rows.Scan(&f.From, &f.ID, &f.Body, &f.TS) == nil {
			out = append(out, f)
		}
	}
	return out
}

func (s *server) register(addr string, p *peer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.clients[addr] == nil {
		s.clients[addr] = map[*peer]struct{}{}
	}
	s.clients[addr][p] = struct{}{}
}

// createSchema creates the tables and adds what older databases lack.
func createSchema(db *sql.DB) error {
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS messages (
		rcpt   TEXT NOT NULL,
		sender TEXT NOT NULL,
		id     TEXT NOT NULL,
		body   TEXT NOT NULL,
		ts     INTEGER NOT NULL,
		PRIMARY KEY (rcpt, sender, id)
	);
	CREATE TABLE IF NOT EXISTS watch_tokens (
		rcpt       TEXT NOT NULL,
		token_hash TEXT NOT NULL,
		ts         INTEGER NOT NULL,
		PRIMARY KEY (rcpt, token_hash)
	)`); err != nil {
		return err
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('messages') WHERE name='silent'`).Scan(&n); err != nil || n > 0 {
		return err
	}
	// Rows queued before this column existed count as silent: nobody is woken for old, unknown traffic.
	_, err := db.Exec(`ALTER TABLE messages ADD COLUMN silent INTEGER NOT NULL DEFAULT 1`)
	return err
}

func (s *server) unregister(addr string, p *peer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.clients[addr], p)
	if len(s.clients[addr]) == 0 {
		delete(s.clients, addr)
	}
}

func hashWatchToken(tok string) string {
	sum := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(sum[:])
}

func (s *server) registerWatchToken(rcpt, tok string) error {
	h := hashWatchToken(tok)
	now := time.Now().UnixMilli()
	if _, err := s.db.Exec(
		`INSERT INTO watch_tokens (rcpt, token_hash, ts) VALUES (?,?,?) ON CONFLICT(rcpt, token_hash) DO UPDATE SET ts=excluded.ts`,
		rcpt, h, now,
	); err != nil {
		return err
	}
	_, _ = s.db.Exec(
		`DELETE FROM watch_tokens WHERE rcpt=? AND token_hash NOT IN (SELECT token_hash FROM watch_tokens WHERE rcpt=? ORDER BY ts DESC LIMIT ?)`,
		rcpt, rcpt, maxWatchTokensPerUser,
	)
	return nil
}

func (s *server) deleteWatchToken(rcpt, tok string) {
	h := hashWatchToken(tok)
	_, _ = s.db.Exec(`DELETE FROM watch_tokens WHERE rcpt=? AND token_hash=?`, rcpt, h)
	s.mu.RLock()
	var drop []*peer
	for wc, wh := range s.watchers[rcpt] {
		if wh == h {
			drop = append(drop, wc)
		}
	}
	s.mu.RUnlock()
	for _, wc := range drop {
		go wc.c.Close(websocket.StatusNormalClosure, "revoked")
	}
}

func (s *server) checkWatchToken(rcpt, tok string) (string, bool) {
	if !isAddr(rcpt) || !watchPattern.MatchString(tok) {
		return "", false
	}
	h := hashWatchToken(tok)
	cutoff := time.Now().Add(-watchTokenTTL).UnixMilli()
	var dummy int64
	if err := s.db.QueryRow(`SELECT ts FROM watch_tokens WHERE rcpt=? AND token_hash=? AND ts >= ?`, rcpt, h, cutoff).Scan(&dummy); err != nil {
		return "", false
	}
	_, _ = s.db.Exec(`UPDATE watch_tokens SET ts=? WHERE rcpt=? AND token_hash=?`, time.Now().UnixMilli(), rcpt, h)
	return h, true
}

func (s *server) registerWatcher(addr string, p *peer, tokenHash string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.watchers[addr] == nil {
		s.watchers[addr] = map[*peer]string{}
	}
	s.watchers[addr][p] = tokenHash
}

func (s *server) unregisterWatcher(addr string, p *peer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.watchers[addr], p)
	if len(s.watchers[addr]) == 0 {
		delete(s.watchers, addr)
	}
}

// pendingWakes returns a wake for the newest waiting message of each sender, oldest first.
func (s *server) pendingWakes(rcpt string, since int64) []frame {
	rows, err := s.db.Query(`SELECT sender, id, MAX(ts) AS t FROM messages WHERE rcpt=? AND silent=0 AND ts>=? GROUP BY sender ORDER BY t DESC LIMIT ?`, rcpt, since, maxPendingWakes)
	if err != nil {
		log.Printf("pending wakes: %v", err)
		return nil
	}
	defer rows.Close()
	var out []frame
	for rows.Next() {
		f := frame{T: "wake"}
		if rows.Scan(&f.From, &f.ID, &f.TS) != nil {
			break
		}
		out = append([]frame{f}, out...)
	}
	return out
}

// handleWatch handles read-only wake subscriptions authenticated by an opaque watch token.
// Watchers receive only {t:"wake", from, id, ts} (never bodies or queued messages) and cannot write or ack.
func (s *server) handleWatch(ctx context.Context, c *websocket.Conn, a frame) {
	addr := a.Pub
	if addr == "" {
		addr = a.From
	}
	tokHash, ok := s.checkWatchToken(addr, a.Token)
	if !ok {
		c.Close(websocket.StatusPolicyViolation, "bad watch token")
		return
	}
	if send(c, frame{T: "watch_ok"}) != nil {
		return
	}
	// What came in while the watcher was away (no signal, service restart) must not stay unannounced: p.run starts with it.
	p := newPeer(c, func(since int64) []frame { return s.pendingWakes(addr, since) })
	s.registerWatcher(addr, p, tokHash)
	defer s.unregisterWatcher(addr, p)
	stop := make(chan struct{})
	defer close(stop)
	go p.run(stop)
	for {
		var f frame
		if read(ctx, c, &f, idleTimeout) != nil {
			return
		}
		switch f.T {
		case "ping":
			if !p.answer(frame{T: "pong"}) {
				return
			}
		default:
			if !p.answer(frame{T: "error", Err: "read_only"}) {
				return
			}
		}
	}
}

func (s *server) online(addr string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.clients[addr]) > 0
}

// refreshQueueTotal recomputes the global queued-bytes estimate from the database.
func (s *server) refreshQueueTotal() {
	if s.g == nil {
		return
	}
	var n int64
	if err := s.db.QueryRow(`SELECT COALESCE(SUM(LENGTH(body)),0) FROM messages`).Scan(&n); err != nil {
		log.Printf("queue total: %v", err)
		return
	}
	s.g.queueTotal.Store(n)
}

func (s *server) purgeLoop() {
	for {
		cutoff := time.Now().Add(-messageTTL).UnixMilli()
		if _, err := s.db.Exec(`DELETE FROM messages WHERE ts < ?`, cutoff); err != nil {
			log.Printf("purge: %v", err)
		}
		watchCutoff := time.Now().Add(-watchTokenTTL).UnixMilli()
		if _, err := s.db.Exec(`DELETE FROM watch_tokens WHERE ts < ?`, watchCutoff); err != nil {
			log.Printf("purge watch_tokens: %v", err)
		}
		s.refreshQueueTotal()
		time.Sleep(time.Hour)
	}
}

func send(c *websocket.Conn, f frame) error {
	ctx, cancel := context.WithTimeout(context.Background(), writeTimeout)
	defer cancel()
	return wsjson.Write(ctx, c, f)
}

func read(ctx context.Context, c *websocket.Conn, f *frame, timeout time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	return wsjson.Read(ctx, c, f)
}

// backupDB writes a consistent copy of the database (safe while the relay runs) to dest, which
// must not exist yet. Usage: MIGA_DB=/var/lib/miga/miga.db miga-relay backup /path/file.db
func backupDB(dbPath, dest string) error {
	if _, err := os.Stat(dest); err == nil {
		return errors.New("destination exists")
	}
	db, err := sql.Open("sqlite", "file:"+dbPath+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	defer db.Close()
	if _, err := db.Exec(`VACUUM INTO ?`, dest); err != nil {
		return err
	}
	return os.Chmod(dest, 0o600)
}
