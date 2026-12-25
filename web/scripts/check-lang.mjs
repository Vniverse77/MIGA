// Browser check for landing language URLs. Uses the Chromium already on this machine.
// 1. Turkish browser, pick English on /, reload: English stays because the choice was saved.
// 2. Saved en, open /tr/, go to /app/ without a full reload: the app is English again.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../build', import.meta.url));
const chrome =
	process.env.CHROME ||
	'/home/vniverse77/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

const mime = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.txt': 'text/plain',
	'.webmanifest': 'application/manifest+json'
};

function fail(msg) {
	console.error(msg);
	process.exitCode = 1;
}

function serve(port) {
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
		let path = decodeURIComponent(url.pathname);
		if (path.endsWith('/')) path += 'index.html';
		const file = join(root, path);
		if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
			res.writeHead(404);
			res.end('not found');
			return;
		}
		res.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream' });
		res.end(readFileSync(file));
	});
	return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

async function cdp(wsUrl) {
	const ws = new WebSocket(wsUrl);
	await new Promise((resolve, reject) => {
		ws.addEventListener('open', resolve);
		ws.addEventListener('error', reject);
	});
	let next = 0;
	const pending = new Map();
	ws.addEventListener('message', (ev) => {
		const msg = JSON.parse(String(ev.data));
		if (msg.id && pending.has(msg.id)) {
			const { resolve, reject } = pending.get(msg.id);
			pending.delete(msg.id);
			if (msg.error) reject(new Error(msg.error.message));
			else resolve(msg.result);
		}
	});
	const send = (method, params = {}) =>
		new Promise((resolve, reject) => {
			const id = ++next;
			pending.set(id, { resolve, reject });
			ws.send(JSON.stringify({ id, method, params }));
		});
	return { send, close: () => ws.close() };
}

async function waitFor(fn, label, ms = 8000) {
	const start = Date.now();
	while (Date.now() - start < ms) {
		if (await fn()) return;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`timeout: ${label}`);
}

async function withPage(debugPort, lang, fn) {
	const dir = mkdtempSync(join(tmpdir(), 'miga-lang-'));
	const proc = spawn(
		chrome,
		[
			'--headless=new',
			'--disable-gpu',
			'--no-first-run',
			`--remote-debugging-port=${debugPort}`,
			`--user-data-dir=${dir}`,
			`--lang=${lang}`,
			`--accept-lang=${lang}`
		],
		{ stdio: 'ignore' }
	);
	try {
		await waitFor(async () => {
			try {
				const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
				return r.ok;
			} catch {
				return false;
			}
		}, 'chrome debug');
		const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
		const page = pages.find((p) => p.type === 'page') ?? pages[0];
		const client = await cdp(page.webSocketDebuggerUrl);
		await client.send('Page.enable');
		await client.send('Runtime.enable');
		const evaluate = async (expression) => {
			const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
				expression,
				awaitPromise: true,
				returnByValue: true
			});
			if (exceptionDetails) throw new Error(exceptionDetails.text ?? 'evaluate failed');
			return result.value;
		};
		await fn({ client, evaluate });
		client.close();
	} finally {
		proc.kill('SIGTERM');
		rmSync(dir, { recursive: true, force: true });
	}
}

if (!existsSync(join(root, 'index.html'))) {
	fail('web/build is missing; run npm run build first');
	process.exit(1);
}
if (!existsSync(chrome)) {
	fail(`Chromium not found at ${chrome}`);
	process.exit(1);
}

const sitePort = 8765;
const debugPort = 8766;
const server = await serve(sitePort);
const origin = `http://127.0.0.1:${sitePort}`;

try {
	await withPage(debugPort, 'tr', async ({ client, evaluate }) => {
		await client.send('Page.navigate', { url: `${origin}/` });
		await waitFor(() => evaluate('document.readyState === "complete"'), 'load /');
		await waitFor(() => evaluate('!!document.querySelector("button[aria-label]")'), 'lang button');
		await evaluate(`document.querySelector('.trigger')?.click()`);
		await waitFor(() => evaluate(`!!document.querySelector('a[href="/"][role="option"]')`), 'english link');
		await evaluate(`document.querySelector('a[href="/"][role="option"]').click()`);
		await waitFor(() => evaluate('location.pathname === "/" && document.documentElement.lang === "en"'), 'english after pick');
		const saved = await evaluate('localStorage.getItem("miga.lang")');
		if (saved !== 'en') throw new Error(`expected saved en, got ${saved}`);
		await client.send('Page.reload');
		await waitFor(() => evaluate('document.readyState === "complete"'), 'reload /');
		await waitFor(() => evaluate('document.documentElement.lang === "en"'), 'english after reload');
		const lead = await evaluate('document.querySelector(".lead")?.textContent ?? ""');
		if (!lead.includes('open-source app for private messaging')) {
			throw new Error(`reload kept the wrong language: ${lead}`);
		}
		console.log('ok: Turkish browser, pick English on /, reload stays English');
	});

	await withPage(debugPort + 1, 'tr', async ({ client, evaluate }) => {
		await client.send('Page.navigate', { url: `${origin}/` });
		await waitFor(() => evaluate('document.readyState === "complete"'), 'load / for storage');
		await evaluate('localStorage.setItem("miga.lang", "en")');
		await client.send('Page.navigate', { url: `${origin}/tr/` });
		await waitFor(() => evaluate('location.pathname === "/tr/" && document.documentElement.lang === "tr"'), 'tr page');
		const still = await evaluate('localStorage.getItem("miga.lang")');
		if (still !== 'en') throw new Error(`/tr/ changed saved language to ${still}`);
		await evaluate(`document.querySelector('a[href="/app/"]')?.click()`);
		await waitFor(() => evaluate('location.pathname.startsWith("/app")'), 'open app');
		await waitFor(() => evaluate('document.documentElement.lang === "en"'), 'app restored English');
		await client.send('Page.navigate', { url: `${origin}/tr/` });
		await waitFor(() => evaluate('location.pathname === "/tr/" && document.documentElement.lang === "tr"'), 'tr again');
		await evaluate(`document.querySelector('a.btn.outline[href="/download/"], a[href="/download/"]')?.click()`);
		await waitFor(() => evaluate('location.pathname.startsWith("/download")'), 'open download');
		await waitFor(() => evaluate('document.documentElement.lang === "en"'), 'download restored English');
		console.log('ok: saved en, /tr/ stays unsaved, /app/ and /download/ restore English');
	});

	await withPage(debugPort + 2, 'tr', async ({ client, evaluate }) => {
		await client.send('Page.navigate', { url: `${origin}/tr/` });
		await waitFor(() => evaluate('document.readyState === "complete" && document.documentElement.lang === "tr"'), 'tr unsaved');
		const saved = await evaluate('localStorage.getItem("miga.lang")');
		if (saved !== null) throw new Error(`/tr/ saved ${saved}`);
		await client.send('Page.navigate', { url: `${origin}/tk/` });
		await waitFor(() => evaluate('document.readyState === "complete" && document.documentElement.lang === "tk"'), 'tk unsaved');
		const savedTk = await evaluate('localStorage.getItem("miga.lang")');
		if (savedTk !== null) throw new Error(`/tk/ saved ${savedTk}`);
		console.log('ok: opening /tr/ or /tk/ saves nothing');
	});
} catch (err) {
	fail(String(err?.stack ?? err));
} finally {
	server.close();
}
