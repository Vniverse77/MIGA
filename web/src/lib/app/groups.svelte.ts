// The group screens' state: one GroupEngine, its records and the open timeline as reactive state.
// Messenger.svelte owns the relay and the account; this class owns everything that is only about groups.
// Protocol and rules: docs/PROTOCOL.md, "Groups (v1)"; the engine does the work, this class mirrors it for the UI.
import type { Att } from '../attach';
import { GroupEngine, type GroupEvent, type GroupTransport, type Notify } from '../group-engine';
import { IdbGroupStore } from '../group-store';
import type { Identity, Plain } from '../crypto';
import type { GroupMessage, GroupRecord, GroupSync } from '../groups';
import { cleanGroupUnread, GroupReads, type GroupUnread } from '../group-read';
import { isPageWriter, notifyDataRemoved, notifyDataSaved, type Contact } from '../storage';
import { inFront } from '../platform/front';
import { TYPING_EXPIRE_MS } from '../typing';

const KEY_UNREAD = 'miga.gunread';


export type GroupHost = {
	me: Identity;
	send: GroupTransport['send'];
	sendLive: GroupTransport['sendLive'];
	ready?: GroupTransport['ready'];
	room?: GroupTransport['room'];
	syncAll(m: GroupSync): void;
	contactOf(address: string): Contact | undefined;
	isBlocked(address: string): boolean;
	strict(): boolean;
	ownName(): string | undefined;
	/** The group chat is open and on screen right now. */
	viewing(gid: string): boolean;
	/** A message arrived that should be announced (never for a group that is being read). */
	announce(rec: GroupRecord, message: GroupMessage, notify: Notify): void;
	/** A group invite from someone who is not a contact (the Requests row and its notification). */
	invited(rec: GroupRecord): void;
	/** Group photo added, changed or removed. */
	onGroupPhoto?(gid: string, att: Att | null): void;
	/** Group messages or a group were removed locally, so media cleanup can run. */
	onMediaGone?(blobs?: string[], full?: boolean): void;
};

const readUnread = (): Record<string, GroupUnread> => {
	try {
		return cleanGroupUnread(JSON.parse(localStorage.getItem(KEY_UNREAD) ?? '{}'));
	} catch {
		return {};
	}
};

export class GroupsController {
	readonly store: IdbGroupStore;
	engine: GroupEngine;
	/** True only after initial load from IndexedDB succeeded (media GC waits for this). */
	loaded = $state(false);
	/** Blobs seen in incoming/sent group messages recently (protects mid-GC arrivals, cleared on delete). */
	private seenBlobs = new Map<string, number>();
	/** Every record, newest first. */
	records = $state.raw<GroupRecord[]>([]);
	/** The open group's timeline: messages and system lines. */
	timeline = $state.raw<GroupMessage[]>([]);
	/** Group id whose `timeline` has finished loading from storage, or null while loading. */
	loadedGid = $state<string | null>(null);
	/** Newest message (not a system line) per group, for the chat list. */
	last = $state.raw<Record<string, GroupMessage | undefined>>({});
	/** Who is typing right now, per group (addresses). */
	typing = $state.raw<Record<string, string[]>>({});
	unread = $state<Record<string, GroupUnread>>(readUnread());
	/** Names people shared inside groups (they are not contacts), by address. */
	sharedNames = $state.raw<Record<string, string>>({});
	/** Set by the host: the open chat (a gid or an address). */
	open: string | null = null;
	ready: Promise<void>;
	private timelineSeq = 0;
	private timers = new Map<string, ReturnType<typeof setTimeout>>();

	constructor(private h: GroupHost) {
		this.store = new IdbGroupStore(notifyDataSaved, notifyDataRemoved);
		this.engine = new GroupEngine({
			me: h.me,
			store: this.store,
			transport: { send: h.send, sendLive: h.sendLive, ready: h.ready, room: h.room, syncAll: h.syncAll },
			contactOf: (a) => h.contactOf(a),
			isBlocked: (a) => h.isBlocked(a),
			strict: () => h.strict(),
			ownName: () => h.ownName()
		});
		this.engine.onEvent = (e) => void this.onEvent(e);
		this.ready = this.engine.init().then(async () => {
			// A group I left: its leave copies are on the wire; the record goes once they are out.
			this.records = this.engine.list();
			for (const rec of this.records) if (rec.status === 'left') this.tidy(rec.state.id);
			if (this.open) await this.reloadTimeline();
			await this.reloadLast(true);
			this.loaded = true;
			this.h.onMediaGone?.(undefined, true);
		});
	}

	/** Live group media blobs currently in memory (open timeline, newest per group, and newly arrived). */
	liveBlobs(now = Date.now()): Set<string> {
		const out = new Set<string>();
		for (const [id, ts] of this.seenBlobs) {
			if (now - ts < 10 * 60 * 1000) out.add(id);
			else this.seenBlobs.delete(id);
		}
		for (const m of this.timeline) {
			if (m.att?.blob) out.add(m.att.blob);
		}
		for (const m of Object.values(this.last)) {
			if (m?.att?.blob) out.add(m.att.blob);
		}
		return out;
	}

	get(gid: string): GroupRecord | undefined {
		return this.records.find((r) => r.state.id === gid);
	}
	/** Records shown in the chat list: groups I am in, plus ones I was removed from (read only until I delete them). */
	get chats(): GroupRecord[] {
		return this.records.filter((r) => r.status !== 'invited' && r.status !== 'left');
	}
	get invites(): GroupRecord[] {
		return this.records.filter((r) => r.status === 'invited');
	}

	/** Name of a member: my contact name, else the name they shared in a group, else a short address. */
	nameOf = (address: string): string => {
		if (address === this.h.me.address) return '';
		const c = this.h.contactOf(address);
		return c?.name ?? this.sharedNames[address] ?? 'user ' + address.slice(0, 6);
	};

	private async reloadLast(initial = false): Promise<void> {
		const last: Record<string, GroupMessage | undefined> = {};
		const names: Record<string, string> = {};
		for (const rec of this.records) {
			const list = await this.engine.timeline(rec.state.id);
			if (initial) {
				const reads = new GroupReads(list, this.unread[rec.state.id]);
				this.cursors.set(rec.state.id, reads);
				if (this.unread[rec.state.id]) this.unread[rec.state.id] = reads.state;
			}
			last[rec.state.id] = list.findLast((m) => !m.sys) ?? list.at(-1);
			for (const m of list) if (m.name && !m.mine) names[m.from] = m.name;
		}
		this.last = last;
		this.sharedNames = { ...this.sharedNames, ...names };
	}

	setOpen(gid: string | null): void {
		if (this.open === gid) return;
		this.open = gid;
		this.timeline = [];
		this.loadedGid = null;
	}

	async reloadTimeline(): Promise<void> {
		const seq = ++this.timelineSeq;
		const gid = this.open;
		const valid = !!(gid && this.get(gid));
		const list = valid ? await this.engine.timeline(gid) : [];
		if (seq !== this.timelineSeq || this.open !== gid) return;
		this.timeline = list;
		this.loadedGid = valid ? gid : null;
	}

	private cursors = new Map<string, GroupReads>();

	private cursor(gid: string) {
		let reads = this.cursors.get(gid);
		if (!reads) this.cursors.set(gid, (reads = new GroupReads()));
		return reads;
	}

	advance(gid: string, upTo: number, ids?: string[]) {
		if (!isPageWriter() || !this.get(gid)) return;
		const reads = this.cursor(gid);
		reads.advance(upTo, ids);
		this.unread[gid] = reads.state;
		this.persistUnread();
	}

	private persistUnread(): void {
		if (!isPageWriter()) return;
		try {
			localStorage.setItem(KEY_UNREAD, JSON.stringify($state.snapshot(this.unread)));
		} catch {
			// Not remembered across a reload; the counters still work.
		}
	}

	clearUnread(gid: string): void {
		if (!this.unread[gid]) return;
		this.cursors.delete(gid);
		delete this.unread[gid];
		this.persistUnread();
	}

	private async onEvent(e: GroupEvent): Promise<void> {
		this.records = this.engine.list();
		if (e.type === 'group') {
			if (this.open === e.gid) await this.reloadTimeline();
			const rec = this.get(e.gid);
			if (rec?.status === 'left') this.tidy(e.gid);
			return;
		}
		if (e.type === 'request') {
			const rec = this.get(e.gid);
			if (rec) this.h.invited(rec);
			return;
		}
		if (e.type === 'filtered') return;
		if (e.type === 'typing') return this.setTyping(e.gid, e.from, e.on);
		if (e.type === 'live') return this.setTyping(e.gid, e.from, e.text.length > 0);
		if (e.type === 'photo') this.h.onGroupPhoto?.(e.gid, e.att);
		if (e.type === 'message') {
			if (e.message.att?.blob) this.seenBlobs.set(e.message.att.blob, Date.now());
			if (e.message.name && !e.message.mine) this.sharedNames = { ...this.sharedNames, [e.message.from]: e.message.name };
			if (!e.message.sys) {
				this.last = { ...this.last, [e.gid]: e.message };
				this.setTyping(e.gid, e.message.from, false);
				const rec = this.get(e.gid);
				if (rec && rec.status === 'active' && !e.message.mine) {
					const seen = this.h.viewing(e.gid);
					// Only the viewport can mark a live message read, even in an open chat.
					if (this.cursor(e.gid).add(e.message, e.history)) {
						this.unread[e.gid] = this.cursor(e.gid).state;
						this.persistUnread();
					}
					if (e.notify !== 'silent' && !(seen && inFront())) this.h.announce(rec, e.message, e.notify);
				}
			}
		}
		if (e.type === 'deleted' && this.unread[e.gid]?.n) {
			this.cursor(e.gid).remove(e.ids);
			this.unread[e.gid] = this.cursor(e.gid).state;
			this.persistUnread();
		}
		if (this.open === e.gid) await this.reloadTimeline();
		if (e.type === 'edited' || e.type === 'deleted') await this.reloadLast();
		if (e.type === 'deleted') {
			this.seenBlobs.clear();
			this.h.onMediaGone?.(e.blobs, !e.blobs?.length);
		}
	}

	private setTyping(gid: string, from: string, on: boolean): void {
		const key = gid + from;
		clearTimeout(this.timers.get(key));
		this.timers.delete(key);
		const now = this.typing[gid] ?? [];
		const next = on ? [...new Set([...now, from])] : now.filter((a) => a !== from);
		if (next.length !== now.length || on) this.typing = { ...this.typing, [gid]: next };
		if (on) this.timers.set(key, setTimeout(() => this.setTyping(gid, from, false), TYPING_EXPIRE_MS));
	}

	/** After leaving or declining: wait until the leave copies are out, then forget the group. */
	tidy(gid: string, tries = 40): void {
		setTimeout(async () => {
			if (this.engine.pendingCount() > 0 && tries > 0) return this.tidy(gid, tries - 1);
			const msgs = await this.store.listMessages(gid).catch(() => []);
			const blobs = msgs.flatMap((m) => (m.att?.blob ? [m.att.blob] : []));
			await this.engine.deleteLocal(gid);
			this.records = this.engine.list();
			this.clearUnread(gid);
			await this.reloadLast();
			this.h.onMediaGone?.(blobs, !blobs.length);
		}, 500);
	}

	// ── Wiring for the relay (Messenger calls these) ────────────────────────────────────────

	async handle(from: string, plain: Plain, ts: number): Promise<void> {
		await this.ready;
		await this.engine.handle(from, plain, ts);
	}
	handleLive(from: string, plain: Plain): void {
		this.engine.handleLive(from, plain);
	}
	async sent(wid: string): Promise<boolean> {
		if (!this.engine.owns(wid)) return false;
		await this.engine.onSent(wid);
		if (this.open) await this.reloadTimeline();
		return true;
	}
	async applySync(m: GroupSync): Promise<void> {
		await this.ready;
		await this.engine.applySync(m);
	}
	async snapshot(): Promise<GroupSync[]> {
		await this.ready;
		return this.engine.snapshot();
	}
	/** Records and messages for a backup file. */
	async forBackup(): Promise<{ groups: GroupRecord[]; groupChats: Record<string, GroupMessage[]> }> {
		await this.ready;
		const groups = this.engine.list();
		const groupChats: Record<string, GroupMessage[]> = {};
		for (const { state } of groups) groupChats[state.id] = await this.engine.timeline(state.id);
		return { groups, groupChats };
	}
	resend(): void {
		this.engine.resendPending();
	}
	reconnected(): void {
		this.engine.reconnected();
	}
}
