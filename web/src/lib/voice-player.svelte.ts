// Playing voice messages: one audio element for the whole app, so only one can play at a time.
import { loadHeard, loadVoiceSpeed, saveHeard, saveVoiceSpeed } from './storage';

export const SPEEDS = [1, 1.5, 2];
/** Ids of played messages kept on this device. */
const HEARD_MAX = 3000;

class VoicePlayer {
	/** The one that is loaded (playing or paused), '' for none. */
	id = $state('');
	playing = $state(false);
	/** Position 0..1. */
	at = $state(0);
	speed = $state(loadVoiceSpeed(SPEEDS));
	failed = $state('');
	private heard = $state.raw<ReadonlySet<string>>(new Set(loadHeard()));
	private audio: HTMLAudioElement | null = null;
	private url = '';
	private ms = 0;

	/** `ms` is the length from the message: a browser may only know it after a while. */
	play(id: string, file: Blob, ms: number, from = 0): void {
		if (this.id !== id) {
			this.stop();
			const a = new Audio();
			this.audio = a;
			this.url = URL.createObjectURL(file);
			this.id = id;
			this.ms = ms;
			this.at = from;
			a.onended = () => this.audio === a && this.stop();
			a.onpause = () => this.audio === a && (this.playing = false);
			a.onplay = () => this.audio === a && ((this.playing = true), this.follow(a));
			a.onerror = () => {
				if (this.audio !== a) return;
				this.stop();
				this.failed = id;
			};
			a.src = this.url;
			if (from > 0) a.currentTime = (from * ms) / 1000;
		}
		this.failed = '';
		dispatchEvent(new Event('miga-play')); // a running recording would only record the speaker
		const a = this.audio!;
		a.defaultPlaybackRate = a.playbackRate = this.speed;
		a.play().catch((e) => {
			// Refused before a tap, or replaced by another one: just not playing. A file it cannot read comes through `onerror`.
			if (this.audio === a && e?.name !== 'AbortError') this.playing = false;
		});
	}

	private follow(a: HTMLAudioElement): void {
		if (this.audio !== a || a.paused) return;
		this.at = Math.min(1, (a.currentTime * 1000) / this.ms);
		requestAnimationFrame(() => this.follow(a));
	}

	pause(): void {
		this.audio?.pause();
	}

	seek(id: string, at: number): void {
		if (this.id !== id || !this.audio) return;
		this.at = at;
		this.audio.currentTime = (at * this.ms) / 1000;
	}

	stop(): void {
		const a = this.audio;
		this.audio = null;
		a?.pause();
		a?.removeAttribute('src');
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = this.id = '';
		this.playing = false;
		this.at = 0;
	}

	nextSpeed(): void {
		this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length];
		saveVoiceSpeed(this.speed);
		if (this.audio) this.audio.playbackRate = this.speed;
	}

	/** Only this device knows what was played: nothing is told to the sender. */
	wasHeard = (blob: string): boolean => this.heard.has(blob.slice(0, 12));

	markHeard(blob: string): void {
		if (this.wasHeard(blob)) return;
		const all = [...this.heard, blob.slice(0, 12)].slice(-HEARD_MAX);
		this.heard = new Set(all);
		saveHeard(all);
	}
}

export const voicePlayer = new VoicePlayer();
