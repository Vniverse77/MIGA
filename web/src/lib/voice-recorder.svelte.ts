// Recording voice messages. One recorder per chat: leaving a chat pauses its recording and it waits there, in memory only.
// A pause ends the running stretch and switches the microphone off; going on adds another stretch (see `toVoiceFile`).
import { platform } from './platform';
import { voicePlayer } from './voice-player.svelte';
import { VOICE_BPS, VOICE_MAX_MS, VOICE_MIN_MS, packWave, toVoiceFile } from './voice';

const TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus'];
/** Time between two loudness readings. */
const TICK = 50;

const recorderType = (): string | undefined => (typeof MediaRecorder === 'undefined' ? undefined : TYPES.find((x) => MediaRecorder.isTypeSupported(x)));

/** The web view of the Linux app refuses the microphone without asking (it can still play). Elsewhere the browser decides. */
export const canRecord = (): boolean =>
	!!recorderType() && !!navigator.mediaDevices?.getUserMedia && !(platform.target === 'desktop' && /Linux/.test(navigator.userAgent));

export type VoiceFile = { data: Uint8Array; ms: number; wave: string };
export type RecError = 'denied' | 'nomic' | 'short';

export class VoiceRecorder {
	state = $state<'idle' | 'starting' | 'recording' | 'paused'>('idle');
	/** Recorded so far. */
	ms = $state(0);
	levels = $state.raw<number[]>([]);
	error = $state<RecError | ''>('');
	/** Only this stretch is sent (milliseconds): the ends can be cut off while paused. */
	from = $state(0);
	to = $state(0);

	private parts: Uint8Array[] = [];
	private live: { rec: MediaRecorder; stream: MediaStream; done: Promise<void>; off: () => void } | null = null;
	/** Changes with every start and cancel. */
	private run = 0;
	/** Changes with every cancel: a stretch that ends later belongs to nobody. */
	private life = 0;

	get full(): boolean {
		return this.ms >= VOICE_MAX_MS;
	}

	/** Starts, or goes on after a pause. */
	async start(): Promise<void> {
		if (this.state === 'starting' || this.state === 'recording' || this.full) return;
		const back = this.state;
		const run = ++this.run;
		this.state = 'starting';
		this.error = '';
		voicePlayer.stop();
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true }
			});
		} catch (e) {
			if (run !== this.run) return;
			this.state = back;
			this.error = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'nomic';
			return;
		}
		const release = () => stream.getTracks().forEach((x) => x.stop());
		if (run !== this.run) return release(); // cancelled while the question was open
		try {
			const rec = new MediaRecorder(stream, { mimeType: recorderType(), audioBitsPerSecond: VOICE_BPS });
			const chunks: Blob[] = [];
			rec.ondataavailable = (e) => void chunks.push(e.data);
			const life = this.life;
			const done = new Promise<void>((resolve) => {
				rec.onstop = async () => {
					const part = new Uint8Array(await new Blob(chunks).arrayBuffer());
					if (life === this.life) this.parts.push(part);
					resolve();
				};
			});
			rec.start(1000);
			this.live = { rec, stream, done, off: this.measure(stream, run) };
			this.state = 'recording';
			// The system took the microphone (a call, another app, unplugged): keep what is there.
			const lost = () => void this.pause();
			stream.getAudioTracks()[0].onended = lost;
			stream.getAudioTracks()[0].onmute = lost;
			if (hidden()) lost();
		} catch {
			release();
			this.state = back;
			this.error = 'nomic';
		}
	}

	/** Loudness and time. The recording does not depend on it: without an audio context the wave stays flat. */
	private measure(stream: MediaStream, run: number): () => void {
		const base = this.ms;
		const t0 = performance.now();
		let ctx: AudioContext | null = null;
		let read = () => 0;
		try {
			ctx = new AudioContext();
			const node = ctx.createAnalyser();
			node.fftSize = 2048;
			ctx.createMediaStreamSource(stream).connect(node);
			const buf = new Float32Array(node.fftSize);
			read = () => {
				node.getFloatTimeDomainData(buf);
				let sum = 0;
				for (const x of buf) sum += x * x;
				// -50 dB and below is silence, -5 dB is full.
				return Math.min(1, Math.max(0, (20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-9) + 50) / 45));
			};
		} catch {
			// flat wave
		}
		const levels = [...this.levels];
		const tick = () => {
			if (run !== this.run) return;
			this.ms = Math.min(VOICE_MAX_MS, base + performance.now() - t0);
			const level = read();
			while (levels.length < this.ms / TICK) levels.push(level); // timers may be late
			this.levels = levels.slice();
			if (this.full) void this.pause();
		};
		const timer = setInterval(tick, TICK);
		return () => {
			tick();
			clearInterval(timer);
			void ctx?.close().catch(() => {});
		};
	}

	/** Ends the running stretch and switches the microphone off. */
	async pause(): Promise<void> {
		const live = this.live;
		if (!live) return;
		this.live = null;
		live.off();
		this.state = 'paused';
		this.from = 0;
		this.to = this.ms;
		if (live.rec.state !== 'inactive') live.rec.stop();
		await (this.closing = live.done.finally(() => live.stream.getTracks().forEach((x) => x.stop())));
	}
	private closing: Promise<void> = Promise.resolve();

	/** The file as it would be sent now. */
	async file(): Promise<VoiceFile | null> {
		if (this.state === 'recording') await this.pause();
		await this.closing;
		const whole = this.from <= 0 && this.to >= this.ms;
		const out = toVoiceFile(this.parts, whole ? undefined : { from: this.from, to: this.to });
		if (!out) return null;
		const at = (ms: number) => Math.round((ms / Math.max(1, this.ms)) * this.levels.length);
		return { ...out, wave: packWave(whole ? this.levels : this.levels.slice(at(this.from), Math.max(at(this.from) + 1, at(this.to)))) };
	}

	/** Hands over the file and forgets it here. Null (with `error`) when there is nothing worth sending. */
	async finish(): Promise<VoiceFile | null> {
		const out = await this.file();
		if (out && out.ms >= VOICE_MIN_MS) {
			this.cancel();
			return out;
		}
		this.cancel();
		this.error = 'short';
		return null;
	}

	cancel(): void {
		this.run++;
		this.life++;
		const live = this.live;
		this.live = null;
		live?.off();
		if (live && live.rec.state !== 'inactive') live.rec.stop();
		live?.stream.getTracks().forEach((x) => x.stop());
		this.parts = [];
		this.levels = [];
		this.ms = this.from = this.to = 0;
		this.error = '';
		this.state = 'idle';
	}
}

const hidden = () => document.visibilityState === 'hidden';
const recorders = new Map<string, VoiceRecorder>();

export function recorderFor(chat: string): VoiceRecorder {
	let r = recorders.get(chat);
	if (!r) recorders.set(chat, (r = new VoiceRecorder()));
	return r;
}

/**
 * Nothing is ever recorded in the background: tab hidden, or the Android app left (`miga-pause`). A phone call or another
 * app that takes the microphone stops it too (`miga-call`), and so does playing a voice message. What was recorded stays.
 */
function pauseAll(): void {
	for (const r of recorders.values()) void r.pause();
}
if (typeof document !== 'undefined') {
	document.addEventListener('visibilitychange', () => hidden() && pauseAll());
	addEventListener('pagehide', pauseAll);
	addEventListener('miga-pause', pauseAll);
	addEventListener('miga-play', pauseAll);
	addEventListener('miga-call', () => {
		pauseAll();
		voicePlayer.pause();
	});
}
