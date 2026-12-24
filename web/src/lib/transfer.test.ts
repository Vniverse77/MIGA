import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { download, Gate, HttpError, Lane, newPart, nextSize, NoStream, uploadPaced } from './transfer.ts';
import { cipherSize, encryptFile } from './attach.ts';

const KB = 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.test('transfer: pieces aim at about a second and stay in bounds', () => {
	assertEquals(nextSize(32 * KB, 1000), 32 * KB); // 256 kbit/s
	assertEquals(nextSize(32 * KB, 4000), 16 * KB);
	assertEquals(nextSize(16 * KB, 9000), 16 * KB);
	assertEquals(nextSize(32 * KB, 10), 128 * KB);
	assertEquals(nextSize(1024 * KB, 10), 1024 * KB);
});

Deno.test('transfer: one piece at a time, the shortest transfer first, a failure frees the lane', async () => {
	const lane = new Lane(() => Promise.resolve());
	const log: string[] = [];
	let at = 0;
	let most = 0;
	const move = async (name: string, pieces: number) => {
		for (let left = pieces; left > 0; left--) {
			await lane.turn(left * 100 * KB, async () => {
				most = Math.max(most, ++at);
				await sleep(5);
				at--;
				lane.size = 32 * KB;
				log.push(name);
			});
		}
	};
	const video = move('video', 4);
	while (!log.length) await sleep(1);
	await Promise.all([video, move('photo', 2)]); // the second video piece may be on its way already
	assertEquals(most, 1);
	assertEquals(log.lastIndexOf('photo') <= 3, true, log.join());
	await assertRejects(() => lane.turn(1, () => Promise.reject(new Error('x'))));
	assertEquals(await lane.turn(1, () => Promise.resolve('free')), 'free');
});

/** A server for one file. `ranges: false` answers every request with the whole file. */
async function serve(file: Uint8Array, ranges: boolean, run: (url: string, seen: string[]) => Promise<void>): Promise<void> {
	const seen: string[] = [];
	const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen() {} }, (req) => {
		const range = /bytes=(\d+)-(\d+)/.exec(req.headers.get('range') ?? '');
		seen.push(`${req.method}${range ? ' ' + range[0] : ''}`);
		if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
		if (req.url.endsWith('/gone')) return new Response('', { status: 404 });
		if (!range || !ranges) return new Response(file.slice());
		return new Response(file.slice(+range[1], +range[2] + 1), { status: 206 });
	});
	try {
		await run(`http://127.0.0.1:${server.addr.port}/blob`, seen);
	} finally {
		await server.shutdown();
	}
}
const lane = (url: string) => new Lane(() => fetch(url, { method: 'OPTIONS' }));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

Deno.test('transfer: a download comes in pieces and is complete', async () => {
	const file = random(60 * KB);
	await serve(file, true, async (url, seen) => {
		const steps: number[] = [];
		assertEquals(await download(lane(url), url, file.length, (f) => steps.push(f)), file);
		assertEquals(seen.slice(0, 2), ['OPTIONS', 'GET bytes=0-32767']);
		assertEquals(seen.length >= 3, true);
		assertEquals(steps.at(-1), 1);
		// Small enough for one piece: a plain request.
		seen.length = 0;
		assertEquals((await download(lane(url), url, 60 * KB, () => {})).length, 60 * KB);
	});
});

Deno.test('transfer: whole answers, wrong sizes and missing files', async () => {
	const file = random(60 * KB);
	await serve(file, false, async (url) => {
		assertEquals(await download(lane(url), url, file.length, () => {}), file);
		for (const size of [file.length - 1, file.length + 1]) await assertRejects(() => download(lane(url), url, size, () => {}), HttpError);
		assertEquals((await assertRejects(() => download(lane(url), url + '/gone', 100, () => {}), HttpError)).status, 404);
	});
});

Deno.test('transfer: without HTTPS the file must go out whole', async () => {
	await assertRejects(() => uploadPaced(lane(''), 'http://127.0.0.1/blob', random(10), () => {}, new AbortController().signal), NoStream);
});

Deno.test('transfer: cipherSize is what encryptFile makes', () => {
	for (const n of [1, 64 * KB - 1, 64 * KB, 64 * KB + 1, 200_000]) assertEquals(encryptFile(new Uint8Array(n)).cipher.length, cipherSize(n));
});

Deno.test('transfer: a download that was cut off goes on where it stopped', async () => {
	const file = Uint8Array.from({ length: 200 * KB }, (_, i) => i * 31);
	const asked: string[] = [];
	let drop = true;
	const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen() {} }, (req) => {
		const range = /bytes=(\d+)-(\d+)/.exec(req.headers.get('range') ?? '');
		if (!range) return new Response(null, { status: 204 });
		asked.push(range[1]);
		const [from, to] = [+range[1], +range[2] + 1];
		if (from > 0 && drop) {
			drop = false; // half of this piece, then the connection breaks
			return new Response(new ReadableStream({ start(c) { c.enqueue(file.slice(from, from + 1000)); setTimeout(() => c.error(new Error('gone')), 20); } }), { status: 206 });
		}
		return new Response(file.slice(from, to), { status: 206 });
	});
	const url = `http://127.0.0.1:${server.addr.port}/blob`;
	const part = newPart(file.length);
	try {
		await assertRejects(() => download(lane(url), url, file.length, () => {}, part));
		assertEquals(part.at, 33 * KB - 24); // the first piece and the 1000 bytes
		assertEquals(await download(lane(url), url, file.length, () => {}, part), file);
		assertEquals(asked.slice(0, 3), ['0', String(32 * KB), String(33 * KB - 24)]);
		assertEquals(asked.filter((a) => a === '0').length, 1);
	} finally {
		await server.shutdown();
	}
});

Deno.test('transfer: what is on the screen comes first, and small files show that a link is fast', async () => {
	const lane = new Lane(() => Promise.resolve());
	const log: string[] = [];
	const far = 1e9;
	let seen = 'c';
	const get = (name: string) => lane.turn(20 * KB, async () => void log.push(name), () => (seen === name ? 0 : far));
	await Promise.all([get('a'), get('b'), get('c')]);
	assertEquals(log, ['c', 'a', 'b']);
	assertEquals(lane.limit > 1, true); // 20 KB in no time
	const slow = new Lane(() => Promise.resolve());
	slow.note(100 * KB, 3200); // 256 kbit/s, sent whole
	assertEquals(slow.limit, 1);
	slow.note(200 * KB, 100);
	slow.note(200 * KB, 100);
	assertEquals(slow.limit, 4);
});

Deno.test('transfer: files wait in their order, more run once the link is known to be fast', async () => {
	let width = 1;
	const gate = new Gate(() => width);
	const log: string[] = [];
	const job = (n: string, ms: number) => gate.run(async () => { log.push('+' + n); await sleep(ms); log.push('-' + n); if (n === 'x') throw new Error('x'); });
	const all = [job('1', 10), assertRejects(() => job('x', 5)), job('3', 30), job('4', 5)];
	await sleep(25);
	assertEquals(log.slice(0, 5), ['+1', '-1', '+x', '-x', '+3']);
	width = 4;
	gate.next();
	await Promise.all(all);
	assertEquals(log.slice(5), ['+4', '-4', '-3']);
});
