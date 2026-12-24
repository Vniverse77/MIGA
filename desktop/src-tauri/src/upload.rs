//! Attachment uploads of the Linux app, one piece at a time.
//!
//! The web view here takes a request body only as a whole and hands all of it to the network at once, so a text written
//! meanwhile waits behind it on a slow link. This does what the page does itself in other browsers (web/src/lib/transfer.ts):
//! `upload_piece` returns when the other side has received the piece, which the kernel knows, and the page then sends the next
//! one or lets something else go first. The bytes are encrypted already, and they only ever go to the relay.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use ureq::config::Config;
use ureq::unversioned::resolver::DefaultResolver;
use ureq::unversioned::transport::{Buffers, ConnectionDetails, Connector, LazyBuffers, NextTimeout, RustlsConnector, Transport};
use ureq::{Agent, SendBody};

const RELAY: &str = "https://miga.vniverse77.com/blob";
/// The largest file of the app (25 MiB) with its encryption tags.
const MAX_SIZE: u64 = 26 * 1024 * 1024;
/// So long without any progress means that the connection is dead.
const STALL: Duration = Duration::from_secs(20);

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Answer {
    status: u16,
    body: String,
}

/// What the connection, the request body and the commands share.
#[derive(Debug, Default)]
struct Line {
    sock: OnceLock<TcpStream>,
    /// The body has handed over everything it got and waits for more.
    idle: AtomicBool,
}

extern "C" {
    fn ioctl(fd: i32, request: std::ffi::c_ulong, ...) -> i32;
}
const SIOCOUTQ: std::ffi::c_ulong = 0x5411;

/// Bytes the other side has not confirmed yet.
fn unconfirmed(sock: &TcpStream) -> io::Result<i32> {
    let mut left = 0i32;
    // SAFETY: SIOCOUTQ writes one int to the pointer, and the descriptor is open as long as `sock` lives.
    match unsafe { ioctl(sock.as_raw_fd(), SIOCOUTQ, &mut left as *mut i32) } {
        0 => Ok(left),
        _ => Err(io::Error::last_os_error()),
    }
}

/// The ordinary TCP connection, with a second handle to it in `Line`.
#[derive(Debug)]
struct Tap(Arc<Line>);
struct TapStream(TcpStream, LazyBuffers);

impl std::fmt::Debug for TapStream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("TapStream")
    }
}

impl<In: Transport> Connector<In> for Tap {
    type Out = TapStream;
    fn connect(&self, details: &ConnectionDetails, _: Option<In>) -> Result<Option<TapStream>, ureq::Error> {
        let mut last = ureq::Error::HostNotFound;
        for addr in details.addrs.iter() {
            match TcpStream::connect_timeout(addr, Duration::from_secs(8)) {
                Ok(s) => {
                    s.set_nodelay(true)?;
                    s.set_write_timeout(Some(STALL))?;
                    s.set_read_timeout(Some(STALL * 3))?;
                    let _ = self.0.sock.set(s.try_clone()?);
                    return Ok(Some(TapStream(s, LazyBuffers::new(16 * 1024, 32 * 1024))));
                }
                Err(e) => last = e.into(),
            }
        }
        Err(last)
    }
}

impl Transport for TapStream {
    fn buffers(&mut self) -> &mut dyn Buffers {
        &mut self.1
    }
    fn transmit_output(&mut self, amount: usize, _: NextTimeout) -> Result<(), ureq::Error> {
        Ok(self.0.write_all(&self.1.output()[..amount])?)
    }
    fn await_input(&mut self, _: NextTimeout) -> Result<bool, ureq::Error> {
        let n = self.0.read(self.1.input_append_buf())?;
        self.1.input_appended(n);
        Ok(n > 0)
    }
    fn is_open(&mut self) -> bool {
        false // one connection, one upload
    }
}

/// The request body: what `upload_piece` puts in.
struct Pieces {
    from: Receiver<Vec<u8>>,
    now: Vec<u8>,
    at: usize,
    line: Arc<Line>,
}

impl Read for Pieces {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.at == self.now.len() {
            self.line.idle.store(true, Ordering::Release);
            // The sender is gone before everything came: cancelled. The length is announced, so the relay drops the rest.
            self.now = self.from.recv().map_err(|_| io::Error::from(io::ErrorKind::BrokenPipe))?;
            self.at = 0;
        }
        let n = out.len().min(self.now.len() - self.at);
        out[..n].copy_from_slice(&self.now[self.at..self.at + n]);
        self.at += n;
        Ok(n)
    }
}

struct Upload {
    pieces: Mutex<Sender<Vec<u8>>>,
    line: Arc<Line>,
    answer: Arc<OnceLock<Result<Answer, String>>>,
}

fn start(url: String, size: u64) -> Upload {
    let line = Arc::new(Line::default());
    let answer = Arc::new(OnceLock::new());
    let (pieces, from) = channel();
    let (l, a) = (line.clone(), answer.clone());
    std::thread::spawn(move || {
        let config = Config::builder().http_status_as_error(false).max_redirects(0).proxy(None).build();
        let connector = Connector::<()>::chain(Tap(l.clone()), RustlsConnector::default());
        let agent = Agent::with_parts(config, connector, DefaultResolver::default());
        let mut body = Pieces { from, now: vec![], at: 0, line: l };
        let sent = agent.put(&url).header("content-length", size.to_string()).send(SendBody::from_reader(&mut body));
        let _ = a.set(sent.map_err(|e| e.to_string()).and_then(|mut res| {
            let body = res.body_mut().with_config().limit(4096).read_to_string().map_err(|e| e.to_string())?;
            Ok(Answer { status: res.status().as_u16(), body })
        }));
    });
    Upload { pieces: Mutex::new(pieces), line, answer }
}

impl Upload {
    /// Returns when the other side has the piece, or when the request is over; then the next call fails.
    fn piece(&self, bytes: Vec<u8>) -> Result<(), String> {
        self.line.idle.store(false, Ordering::Release);
        self.pieces.lock().unwrap().send(bytes).map_err(|_| "closed".to_string())?;
        let (mut last, mut since) = (i32::MAX, Instant::now());
        while self.answer.get().is_none() {
            if let Some(sock) = self.line.sock.get() {
                let left = unconfirmed(sock).map_err(|e| e.to_string())?;
                if left == 0 && self.line.idle.load(Ordering::Acquire) {
                    break;
                }
                if left != last {
                    (last, since) = (left, Instant::now());
                }
            }
            if since.elapsed() > STALL {
                return Err("stalled".into());
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        Ok(())
    }

    fn end(&self) -> Result<Answer, String> {
        let since = Instant::now();
        while since.elapsed() < STALL * 3 {
            if let Some(a) = self.answer.get() {
                return a.clone();
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        Err("no answer".into())
    }
}

/// Closes the connection of an upload that was cancelled or failed.
impl Drop for Upload {
    fn drop(&mut self) {
        if let Some(s) = self.line.sock.get() {
            let _ = s.shutdown(Shutdown::Both);
        }
    }
}

#[derive(Default)]
pub struct Uploads(Mutex<HashMap<u32, Arc<Upload>>>);
static NEXT: AtomicU32 = AtomicU32::new(1);

impl Uploads {
    fn get(&self, id: u32) -> Result<Arc<Upload>, String> {
        self.0.lock().unwrap().get(&id).cloned().ok_or_else(|| "unknown upload".into())
    }
}

#[tauri::command]
pub fn upload_start(size: u64, all: tauri::State<'_, Uploads>) -> Result<u32, String> {
    if size == 0 || size > MAX_SIZE {
        return Err("bad size".into());
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    all.0.lock().unwrap().insert(id, Arc::new(start(RELAY.into(), size)));
    Ok(id)
}

#[tauri::command(async)]
pub fn upload_piece(request: Request<'_>, all: tauri::State<'_, Uploads>) -> Result<(), String> {
    let id = request.headers().get("upload").and_then(|v| v.to_str().ok()?.parse().ok()).ok_or("no id")?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("no bytes".into()) };
    all.get(id)?.piece(bytes.clone())
}

#[tauri::command(async)]
pub fn upload_end(id: u32, all: tauri::State<'_, Uploads>) -> Result<Answer, String> {
    let answer = all.get(id)?.end();
    upload_cancel(id, all);
    answer
}

#[tauri::command]
pub fn upload_cancel(id: u32, all: tauri::State<'_, Uploads>) {
    all.0.lock().unwrap().remove(&id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A server for one request: `slow` waits before it reads each 64 KB; `early` answers 413 after the head.
    fn serve(slow: Duration, early: bool) -> (String, std::thread::JoinHandle<usize>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/blob", l.local_addr().unwrap());
        let job = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let (mut all, mut buf) = (vec![], vec![0u8; 65536]);
            loop {
                let n = s.read(&mut buf).unwrap_or(0);
                all.extend_from_slice(&buf[..n]);
                let Some(head) = all.windows(4).position(|w| w == b"\r\n\r\n") else { continue };
                let text = String::from_utf8_lossy(&all[..head]).to_lowercase();
                let want: usize = text.lines().find_map(|l| l.strip_prefix("content-length: ")).unwrap().parse().unwrap();
                let got = all.len() - head - 4;
                if early || got == want || n == 0 {
                    let status = if early { "413 Too Large" } else { "201 Created" };
                    let _ = write!(s, "HTTP/1.1 {status}\r\ncontent-length: 11\r\nconnection: close\r\n\r\n{{\"id\":\"ab\"}}");
                    return got;
                }
                std::thread::sleep(slow);
            }
        });
        (url, job)
    }

    #[test]
    fn sends_all_pieces_and_returns_the_answer() {
        let (url, job) = serve(Duration::ZERO, false);
        let u = start(url, 300_000);
        for _ in 0..3 {
            u.piece(vec![7; 100_000]).unwrap();
            assert_eq!(unconfirmed(u.line.sock.get().unwrap()).unwrap(), 0);
        }
        assert_eq!(u.end().unwrap(), Answer { status: 201, body: "{\"id\":\"ab\"}".into() });
        assert_eq!(job.join().unwrap(), 300_000);
    }

    #[test]
    fn a_piece_waits_for_the_other_side() {
        let (url, _) = serve(Duration::from_millis(5), false);
        let u = start(url, 40_000_000);
        let t = Instant::now();
        // More than the buffers of both sides hold, so it cannot be through before the server has read a good part.
        u.piece(vec![7; 20_000_000]).ok();
        assert!(t.elapsed() > Duration::from_millis(500), "{:?}", t.elapsed());
    }

    #[test]
    fn a_refusal_and_a_dead_server_end_the_wait() {
        let (url, _) = serve(Duration::ZERO, true);
        let u = start(url, 100_000_000);
        // The rest cannot leave any more. The page then sends the file its other way, which reports the 413.
        assert!((0..100).any(|_| u.piece(vec![7; 100_000]).is_err()));
        assert!(u.end().is_err());
        let gone = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let u = start(format!("http://{gone}/blob"), 1000);
        let _ = u.piece(vec![7; 1000]);
        assert!(u.end().is_err());
    }

    #[test]
    fn a_cancelled_upload_is_cut_off() {
        let (url, job) = serve(Duration::ZERO, false);
        let u = start(url, 300_000);
        u.piece(vec![7; 1000]).unwrap();
        drop(u);
        assert_eq!(job.join().unwrap(), 1000);
    }
}
