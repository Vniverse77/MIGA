// Moves attachment bytes without filling the link, so a text message never waits long behind a photo or a video.
//
// A browser hands a whole file to the network at once. On a slow phone link it then sits in the queue of the link, and a
// text written now waits for all of it (measured at 256 kbit/s: 2 to 8 s). Here one piece at a time is on the way, about
// one second's worth, and the next follows when the relay has the last one. No change on the relay.
//
//   download: range requests (GET /blob/{id} always took them)
//   upload:   one PUT whose body is streamed; an empty request behind each piece comes back when the piece is through.
//             Needs HTTP/2 or later and a Chromium web view. Elsewhere the file goes out whole, as it always did.

const FIRST = 32 * 1024;
const SMALLEST = 16 * 1024;
const LARGEST = 1024 * 1024;

/** The next piece size. `ms`: time the last piece took without the round trip. Aims at about one second. */
export function nextSize(size: number, ms: number): number {
	const next = ms > 1600 ? size / 2 : ms < 250 ? size * 4 : ms < 600 ? size * 2 : size;
	return Math.min(LARGEST, Math.max(SMALLEST, next));
}

type Waiter = { rank: () => number; go: () => void };

/** One direction of the link. All transfers of that direction take turns; the one with the lowest rank goes first. */
export class Lane {
	size = FIRST;
	private rtt = 0;
	private rttAt = -Infinity;
	private running = 0;
	private picking = false;
	private waiting: Waiter[] = [];

	/** `ping`: an empty request to the relay. */
	constructor(private ping: () => Promise<unknown>) {}

	/** A slow link carries one piece at a time; on a fast one several files load side by side. */
	get limit(): number {
		return this.size >= 8 * FIRST ? 4 : 1;
	}

	private pick(): void {
		if (this.picking) return;
		this.picking = true;
		// Not at once: the transfer that just finished a piece asks again first.
		setTimeout(() => {
			this.picking = false;
			while (this.waiting.length && this.running < this.limit) {
				const next = this.waiting.reduce((a, b) => (b.rank() < a.rank() ? b : a));
				this.waiting.splice(this.waiting.indexOf(next), 1);
				this.running++;
				next.go();
			}
		}, 0);
	}

	/** `bytes` took `ms`. A piece smaller than the present size can only show that the link is faster, never that it is slower. */
	private learn(bytes: number, ms: number): void {
		if (bytes >= this.size) this.size = nextSize(this.size, ms);
		else if (bytes >= SMALLEST) this.size = Math.max(this.size, nextSize(this.size, (ms * this.size) / bytes));
	}
	/** The same for a file that went out whole. */
	note(bytes: number, ms: number): void {
		this.learn(Math.min(bytes, this.size), (ms * Math.min(bytes, this.size)) / bytes);
		this.pick();
	}

	/** Runs `piece` when it is its turn. `left`: bytes this transfer still has to move, the shortest goes first unless `rank` says otherwise. */
	async turn<T>(left: number, piece: (size: number) => Promise<T>, rank = () => left): Promise<T> {
		await new Promise<void>((go) => {
			this.waiting.push({ rank, go });
			this.pick();
		});
		try {
			if (left > this.size && Date.now() - this.rttAt > 60_000) {
				const t = Date.now();
				await this.ping();
				this.rtt = Date.now() - t;
				this.rttAt = Date.now();
			}
			const size = this.size;
			const t = Date.now();
			const out = await piece(size);
			const ms = Date.now() - t;
			this.rtt = Math.min(this.rtt, ms);
			if (size === this.size) this.learn(Math.min(left, size), ms - this.rtt);
			return out;
		} finally {
			this.running--;
			this.pick();
		}
	}
}

/** The relay refuses a third upload at a time from one address. */
export const MAX_UPLOADS = 2;

/** Lets as many jobs run side by side as `width` says (MAX_UPLOADS at most), the others wait in their order. */
export class Gate {
	private running = 0;
	private waiting: { urgent: boolean; go: () => void }[] = [];
	constructor(private width: () => number) {}

	/** Also to be called when the width may have grown. */
	next(): void {
		while (this.waiting.length && this.running < (this.waiting[0].urgent ? MAX_UPLOADS : Math.min(MAX_UPLOADS, this.width()))) {
			this.running++;
			this.waiting.shift()!.go();
		}
	}
	/** `urgent`: ahead of the others, and beside one of them on a slow link too. */
	async run<T>(job: () => Promise<T>, urgent = false): Promise<T> {
		await new Promise<void>((go) => {
			const at = urgent ? this.waiting.filter((w) => w.urgent).length : this.waiting.length;
			this.waiting.splice(at, 0, { urgent, go });
			this.next();
		});
		try {
			return await job();
		} finally {
			this.running--;
			this.next();
		}
	}
}

/** The relay answered something else than the bytes. */
export class HttpError extends Error {
	constructor(public status: number) {
		super(`HTTP ${status}`);
	}
}

type Progress = (done: number) => void;

let ranges = true;
/** So long without a byte means the connection is dead, whatever the system still thinks of it. */
const STALL_MS = 20_000;

/** What has arrived of a file. After a drop the same one goes back in, and the rest follows. */
export type Part = { bytes: Uint8Array; at: number };
export const newPart = (total: number): Part => ({ bytes: new Uint8Array(total), at: 0 });

/** Downloads `total` bytes in pieces. A relay or web view that will not do ranges gets one plain request. */
export async function download(lane: Lane, url: string, total: number, onProgress: Progress, part = newPart(total), rank?: () => number): Promise<Uint8Array> {
	const out = part.bytes;
	let at = part.at;
	while (at < total) {
		const done = await lane.turn(total - at, async (size) => {
			const end = Math.min(total, at + size);
			const whole = !ranges || (at === 0 && end === total);
			let res: Response;
			const stop = new AbortController();
			let stall = setTimeout(() => stop.abort(), STALL_MS);
			try {
				try {
					res = await fetch(url, { signal: stop.signal, ...(whole ? {} : { headers: { Range: `bytes=${at}-${end - 1}` } }) });
				} catch (e) {
					if (whole || at > 0) throw e;
					res = await fetch(url, { signal: stop.signal }); // refused before it left (a web view that asks permission for `Range`), or no network: this throws too
					ranges = false;
				}
				if (!res.ok) throw new HttpError(res.status);
				if (res.status !== 206) part.at = at = 0; // the whole file came
				const reader = res.body?.getReader();
				if (!reader) throw new HttpError(res.status);
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					clearTimeout(stall);
					stall = setTimeout(() => stop.abort(), STALL_MS);
					if (at + value.length > total) {
						void reader.cancel();
						throw new HttpError(416); // not the file the message describes
					}
					out.set(value, at);
					part.at = at += value.length;
					onProgress(at / total);
				}
				return res.status !== 206 || at < end;
			} finally {
				clearTimeout(stall);
			}
		}, rank);
		if (done) break;
	}
	if (at !== total) throw new HttpError(416);
	return out;
}

/** True where a request body can be streamed. Without HTTP/2 the request itself still fails, see `NoStream`. */
function canStream(): boolean {
	try {
		let asked = false;
		const init = { method: 'POST', body: new ReadableStream(), get duplex() { asked = true; return 'half'; } };
		// Without support the stream is turned into the text "[object ReadableStream]", which gets a content type.
		return !new Request('https://localhost', init as RequestInit).headers.has('Content-Type') && asked;
	} catch {
		return false;
	}
}
let streams: boolean | undefined;
/** Failed in a row. One can be the phone changing networks, two mean that this way does not work here. */
let misses = 0;
function miss(): NoStream {
	if (++misses >= 2) streams = false;
	return new NoStream();
}

/** One upload through the shell of the Linux app, whose web view cannot stream (src-tauri/src/upload.rs). */
export type Pipe = {
	/** Resolves when the other side has the bytes. */
	piece(bytes: Uint8Array): Promise<void>;
	end(): Promise<{ status: number; body: string }>;
	cancel(): void;
};

/** `uploadPaced` with the pieces handed to the shell. Throws NoStream when the file must go out whole, for instance because the relay refused it: only that way tells why. */
export async function uploadPiped(lane: Lane, pipe: Pipe, data: Uint8Array, onProgress: Progress, signal: AbortSignal, rank?: () => number): Promise<Response> {
	try {
		for (let at = 0; at < data.length; ) {
			await lane.turn(data.length - at, async (size) => {
				signal.throwIfAborted();
				await pipe.piece(data.slice(at, at + size));
				at = Math.min(data.length, at + size);
			}, rank);
			if (at < data.length) onProgress(at / data.length);
		}
		signal.throwIfAborted();
		const { status, body } = await pipe.end();
		return new Response(body, { status });
	} catch (e) {
		pipe.cancel();
		throw signal.aborted ? e : new NoStream();
	}
}

/** Streaming is not possible on this connection; nothing useful was sent. */
export class NoStream extends Error {}

/** Uploads in pieces. Resolves with the relay's answer. Throws NoStream when the caller must send the file whole. */
export async function uploadPaced(lane: Lane, url: string, data: Uint8Array, onProgress: Progress, signal: AbortSignal, rank?: () => number): Promise<Response> {
	streams ??= url.startsWith('https:') && canStream();
	if (!streams) throw new NoStream();
	let at = 0;
	let moved = false;
	let answer: Promise<Response>;
	const body = new ReadableStream<Uint8Array>(
		{
			async pull(c) {
				await lane.turn(data.length - at, async (size) => {
					signal.throwIfAborted();
					c.enqueue(data.slice(at, at + size));
					at = Math.min(data.length, at + size);
					if (at === data.length) {
						c.close();
						await answer.catch(() => {});
					} else {
						// Sent behind the piece on the same connection: its answer means the piece is through.
						const back = await fetch(url, { method: 'OPTIONS', signal });
						if (back.ok) moved = true;
						onProgress(at / data.length);
					}
				}, rank);
			}
		},
		{ highWaterMark: 0 }
	);
	answer = fetch(url, { method: 'PUT', body, duplex: 'half', signal } as RequestInit);
	let res: Response;
	try {
		res = await answer;
	} catch (e) {
		if (signal.aborted || moved) throw e;
		throw miss(); // no HTTP/2 here, or no network, which the plain upload then reports
	}
	// An answer the relay never gives comes from something in between that does not take a body of unknown length.
	if (![201, 413, 429, 503, 507].includes(res.status)) {
		throw miss();
	}
	misses = 0;
	return res;
}
