<script lang="ts">
	import { PAGE, opening, drawn, hiddenAfter, grownCount, lineKey, readIndex, lowestVisible, afterDelete, reachedTime, cleanReadTime } from '../unread';
	import { holdOpening } from '../read-viewport';
	import { loadEnterSends, saveEnterSends, sendsOnEnter } from '../enter-key';
	import { platform } from '../platform';
	import { inFront, pageShown } from '../platform/front';
	import { createAway } from '../away';
	import { createReadSync } from '../read-sync';
	import { createSeenQueue } from '../seen-queue';
	import { holdEnd, keepEnd } from '../keep-end';
	import { clipboardAvailable, copyText, imagesFrom, nativeImage } from '../clipboard';
	import ConfirmDialog, { ask, askChoice, confirmOpen, dismissConfirm } from './ConfirmDialog.svelte';
	import LockScreen from './LockScreen.svelte';
	import LockSettings from './LockSettings.svelte';
	import { createLockRuntime } from './lock.svelte';
	import { chatHeldOpen, lockNoteBody } from '../app-lock';
	import BackupDialog from './BackupDialog.svelte';
	import BackupReminder from './BackupReminder.svelte';
	import BackupStatus from './BackupStatus.svelte';
	import ProtectAccount from './ProtectAccount.svelte';
	import { createAutoBackup } from '../autobackup.svelte';
	import RestoreDialog, { type Restored } from './RestoreDialog.svelte';
	import { replaceAccountBackup } from '../restore-after';
	import { dismissSheet, sheetOpen } from './Sheet.svelte';
	import { mergeContacts, type Snapshot } from '../backup-data';
	import { restoreGroups } from '../group-backup';
	import { IdbGroupStore } from '../group-store';
	import QrCode from './QrCode.svelte';
	import Attachment from './Attachment.svelte';
	import Album from './Album.svelte';
	import UploadPhoto from './UploadPhoto.svelte';
	import PhotoPreview, { type PickedFile } from './PhotoPreview.svelte';
	import { AlbumNotes, albumRows, albumSizes, albumStart, itemKey } from '../album';
	import Viewer from './Viewer.svelte';
	import { MAX_ATTACHMENT, VOICE_MIME, cleanAtt, type Att } from '../attach';
	import { isVoice, voiceSync } from '../voice';
	import { canRecord, recorderFor, type VoiceFile } from '../voice-recorder.svelte';
	import Voice from './Voice.svelte';
	import VoiceBar from './VoiceBar.svelte';
	import VoiceSending from './VoiceSending.svelte';
	import { AttachError, deleteMedia, deleteRemote, fetchMedia, inflightMediaIds, keepShown, mediaKeys, mediaTimestamps, prepare, saveMedia, upload, type Prepared } from '../media';
	import { collectGroupMedia, createMediaGcRunner, extractMessageMedia } from '../media-gc';
	import { isChatMuted } from '../chat-mute';
	import { formatAttLabel } from '../att-label';
	import { orderChatRows, wireContact } from '../chat-order';
	import { cleanSession, hasAnyChat, isGid, resolveSessionTarget, stepChatKey, type RestoredSession } from '../chat-nav';
	import { DRAFTS_KEY, DRAFT_SAVE_MS, deleteDraft, draftPreview as formatDraftPreview, loadDrafts, migrateSessionDraft, saveDraftEntry, setDraft, type DraftMap } from '../drafts';
	import { canDeliverToPeer } from '../send-guard';
	import { noticeDuration, whereNoticeShows, type NoticeKind, oneLine } from '../notice';
	import PhotoCrop from './PhotoCrop.svelte';
	import { avatarUrl, groupAvatarUrl } from '../avatar';
	import { GroupsController } from './groups.svelte';
	import Address from './Address.svelte';
	import ContactInfo from './ContactInfo.svelte';
	import PhotoPick from './PhotoPick.svelte';
	import GroupCreate from './GroupCreate.svelte';
	import GroupSettings from './GroupSettings.svelte';
	import MentionPicker from './MentionPicker.svelte';
	import { GroupError, MAX_MEMBERS, type GroupMessage, type GroupRecord, type SysLine } from '../groups';
	import type { Notify } from '../group-engine';
	import { canWrite, filterCandidates, insertMention, memberColor, mentionParts, mentionQuery, parseMentions, pickableContacts, profileTarget, rowPreview, type MemberAction } from '../group-ui';
	import { openResult, scanResult, verificationHolds, type VerifyResult } from '../verification';
	import { PHOTO_SIZE, hashBytes, clearGroupPhoto, clearOwnPhoto, clearPeerPhoto, loadGroupPhoto, loadOwnPhoto, loadPeerPhoto, loadPhotoSent, openImage, saveGroupPhoto, saveOwnPhoto, savePeerPhoto, savePhotoSent, type OwnPhoto } from '../photo';
	import Scanner from './Scanner.svelte';
	import { GLOBAL_LIMIT, messageKey, searchAll, searchMessages, segments, snippet } from '../search';
	import { appUrl, type Scanned } from '../qr';
	import { linkify } from '../links';
	import { cleanPreview, firstLink, type Preview } from '../preview';
	import { fetchLinkPreview, previewsAvailable, type Fetched } from '../previewfetch';
	import { autoLoad, backOnline, lowData } from '../lowdata.svelte';
	import { LEVELS } from '../autoload';
	import LinkCard from './LinkCard.svelte';
	import { eraseWireState, exportNegotiated, importNegotiated, localWireStore, setWireStore } from '../wire';
	import { VERSION_LABEL, VERSION_TITLE } from '../version';
	import { onDestroy, onMount, tick, untrack } from 'svelte';

	// Envelope v1 state (send counter, replay window, negotiation) lives in localStorage, one key per peer.
	// Only in the browser: the desktop/mobile build prerenders this component once at build time (no localStorage there).
	if (typeof localStorage !== 'undefined') setWireStore(localWireStore());
	import {
		bytesToHex,
		applyEdit,
		cleanReply,
		decrypt,
		decryptDeferred,
		decryptLive,
		encryptHello,
		editTime,
		encrypt,
		encryptDelete,
		encryptEdit,
		encryptLive,
		encryptTyping,
		encryptPhoto,
		encryptReceipt,
		MAX_TEXT,
		MAX_DELETE,
		cleanIds,
		hexToBytes,
		identityFromSecret,
		newIdentity,
		groupSafety,
		isAddress,
		randomId,
		safetyNumber,
		textFits,
		TooLargeError,
		type Identity,
		type Reply
	} from '../crypto';
	import {
		LINK_TTL_MS,
		cleanBlocked,
		cleanContact,
		cleanDeleteItems,
		cleanDevices,
		cleanMessage,
		cleanName,
		cleanProfile,
		deriveLink,
		formatLinkCode,
		guessDeviceLabel,
		mergeMessages,
		newLinkCode,
		normalizeLinkCode,
		open,
		removeMessages,
		seal,
		syncKey,
		type LinkBundle,
		type SyncMessage
	} from '../devices';
	import {
		addTombs,
		applyTombs,
		cleanCursor,
		cleanTombs,
		clearContactTomb,
		contactTombTs,
		countMessages,
		historyPage,
		historyPercent,
		tombFilter,
		type HistoryJob,
		type Tomb
	} from '../sync';
	import Logo from '../Logo.svelte';
	import { parseAppLink, parseFragment, routeInvitation, type Invitation } from '../applink';
	import {
		INVITE_LANGS,
		InviteSharer,
		clearPendingInvite,
		inviteText,
		loadInviteLang,
		loadPendingInvite,
		resolveInviteLang,
		saveInviteLang,
		savePendingInvite,
		type InviteLang
	} from '../invite';
	import Icon, { type IconName } from './Icon.svelte';
	import Shortcuts from './Shortcuts.svelte';
	import MessageSheet from './MessageSheet.svelte';
	import { swipeReply } from './swipe';
	import { appear, progress, quiet as quietAppear, swipeNav, type Handler, type Rules } from './gestures';
	import { pwa, promptInstall, setUnreadBadge } from '../pwa.svelte';
	import BackgroundSetting from './BackgroundSetting.svelte';
	import NotifyCheck from './NotifyCheck.svelte';
	import ReportSheet from './ReportSheet.svelte';
	import { closeTopLayer, layers, onShortcutKey, shortcutsOn, type ShortcutActions } from './shortcuts.svelte';
	import { getTheme, isLight, panelColor, shownPalette, toggleTheme } from '../theme.svelte';
	import Appearance from './Appearance.svelte';
	import { getLanguage, languages, t, type MessageKey } from '../i18n.svelte';
	import { isEmojiOnly } from '../emoji';
	import type { Component } from 'svelte';
	import type { NotifyCheckSnapshot, NotifyPermission } from '../platform/types';
	import { NotifyTestRunner, chatListHint, readNotifySnapshot, TEST_NOTIFY_TAG } from '../notify-check';
	import LangSelect from '../LangSelect.svelte';
	import LanguageList from './LanguageList.svelte';
	import { afterSend, Controls, holdBack, HOLD_MS, PACE_BULK, plan, RELAY_LIMIT, type Hold, type Track } from '../outbox';
	import { MAX_PINNED_CHATS, MAX_PINS, cleanPinState, emptyPinState, isPinned, pinKey, prunePins, toggleChatPin, togglePin, unpin, type PinState } from '../pins';
	import { TYPING_EXPIRE_MS, TYPING_IDLE, typingStep, type TypingMode, type TypingState } from '../typing';
	import { RelayClient, type Incoming, type RelayEvents, type Status } from '../relay';
	import {
		MAX_BLOCKED,
		createIdentity,
		eraseAll,
		flushWrites,
		flushWritesOk,
		writeMark,
		loadAutoBackupSkip,
		loadBackupInfo,
		saveAutoBackupSkip,
		loadData,
		loadTypingMode,
		saveTypingMode,
		savePins,
		loadFiltered,
		saveFiltered,
		loadStrict,
		saveStrict,
		loadDevice,
		loadDevices,
		loadIdentity,
		hasStoredIdentity,
		loadOpenLink,
		loadProfile,
		loadNotifyBannerDismissed,
		loadNotifyMode,
		loadReceipts,
		loadLinkPreviews,
		saveLinkPreviews,
		saveBackupInfo,
		saveBlocked,
		saveChats,
		saveContacts,
		saveDevices,
		saveHx,
		saveTombs,
		saveIdentity,
		saveOpenLink,
		saveProfile,
		saveMuted,
		saveNotifyBannerDismissed,
		saveNotifyMode,
		saveReceipts,
		saveUnread,
		type BackupInfo,
		type Chats,
		type Contact,
		type Device,
		type Message,
		type NotifyMode,
		type Profile,
		type Unread,
		storeReadable,
		storeState,
		setPageWriter,
		isPageWriter
	} from '../storage';
	import { createPageLock, type PageLockHandle } from '../page-lock';
	import { powDay, solvePow, type Pow } from '../pow';
	import { classify, needsPow, powKey } from '../requests';

	/** Sync traffic is paced to stay well under the relay's limit of 30 sends per 10 seconds. */
	const OUTBOX_MS = 400;
	const LINK_WAIT_MS = 30_000;
	const LINK_CONNECT_MS = 7_000;

	let identity = $state.raw<Identity | null>(null);
	let status = $state<Status>('offline');
	let contacts = $state<Contact[]>([]);
	let chats = $state<Chats>({});
	let profile = $state<Profile>({ name: '', share: true });
	let devices = $state<Device[]>([]);
	import {
		ABUSE_MAIL,
		ReportStore,
		buildMailtoUrl,
		configuredSupportAddress,
		mediaKindOf,
		sealReportMessage,
		type PendingReport,
		type ReportCandidate,
		type ReportDestination,
		type ReportEntryKind
	} from '../report';
	/** First-run acceptance of the Terms (Google Play User Generated Content policy). */
	let agreed = $state(false);
	let blocked = $state<string[]>([]);
	/** Message requests: unknown senders wait in Requests until accepted. `filtered` counts messages dropped for a bad or missing proof of work. */
	let filtered = $state(0);
	let strict = $state(false);
	/** Solved first-contact proofs (memory only) and the recipients being solved for right now. */
	const powCache = new Map<string, Pow>();
	let powBusy = $state<string[]>([]);
	/** Read receipts: send mine and show theirs. Off by default (anonymity first). */
	let receipts = $state(false);
	let enterSends = $state(loadEnterSends());
	/** What the other side sees while I type: nothing, "typing..." (default) or my live text. This device only. */
	let typingMode = $state<TypingMode>('typing');
	const liveOn = $derived(typingMode === 'live');
	/** Pinned messages and chats. Local to my devices, never sent to the other person. */
	let pins = $state<PinState>(emptyPinState());
	/** Chats whose person is typing right now ("typing..."), cleared by a stop frame, a message or a timeout. */
	let typingIn = $state<Record<string, true>>({});
	/** A new live line or typing row near the end keeps the chat scrolled to the end. */
	function stickToBottom(): void {
		void tick().then(() => {
			const el = scroller;
			if (pageLive && el && !farFromBottom && !suppressAutoScroll && away.follow()) el.scrollTop = el.scrollHeight;
		});
	}
	const ephTs = new Map<string, number>();
	const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
	function setTypingIn(peer: string, on: boolean): void {
		clearTimeout(typingTimers.get(peer));
		typingTimers.delete(peer);
		if (!on) {
			if (peer in typingIn) delete typingIn[peer];
			return;
		}
		typingIn[peer] = true;
		typingTimers.set(peer, setTimeout(() => setTypingIn(peer, false), TYPING_EXPIRE_MS));
	}
	/** Small private groups: one engine, mirrored by the controller (see groups.svelte.ts). */
	let gc = $state.raw<GroupsController | null>(null);
	let gCreateOpen = $state(false);
	let gSettingsOpen = $state(false);
	/** Info page of the open conversation's contact. */
	/** Whose profile page is open. An address of its own, so it also opens over a group, where no contact is active. */
	let infoFor = $state<string | null>(null);
	let newMenu = $state(false);
	let gMenu = $state<{ kind: 'sheet' | 'menu'; x: number; y: number; message: GroupMessage } | null>(null);
	let gMenuEl = $state<HTMLElement | null>(null);
	let caret = $state(0);
	let mentionIdx = $state(0);
	let mentionOff = $state(-1);
	/** The chat row long-press sheet (touch). */
	let chatSheet = $state<string | null>(null);
	/** What the open chat's other side is typing right now (never stored, never a message). */
	let liveIn = $state<{ peer: string; text: string } | null>(null);
	let liveInTimer: ReturnType<typeof setTimeout> | undefined;
	let composerFocused = $state(false);
	/** Unread incoming messages per chat; persisted with the chats. Control messages never count. */
	let unread = $state<Unread>({});
	/** Muted chats still count unread messages but never notify. Synced to linked devices. */
	let muted = $state<string[]>([]);
	let reportCtx = $state<{
		target: string;
		kind: ReportEntryKind;
		chatId?: string;
		groupId?: string;
		messageId?: string;
	} | null>(null);
	const reportStore = new ReportStore();
	const reportRetryAt = new Map<string, number>();
	let pendingReports = $state(reportStore.pending.map((p) => p.id));
	let sentReportIds = $state<string[]>([]);
	const supportAddress = configuredSupportAddress();

	let failedReports = $state<string[]>([]);
	const reportBodies = new Map<string, string>();
	const preparing = new Set<string>();
	const reportBinding = (r: Pick<PendingReport, 'id' | 'to' | 'target' | 'reason'>) =>
		['report', r.id, r.to, r.target, r.reason].join(':');

	function syncPendingReports(): void {
		pendingReports = reportStore.pending.map(p => p.id);
		failedReports = pendingReports.filter(id => reportStore.expired(id));
		for (const id of reportBodies.keys()) if (!pendingReports.includes(id)) reportBodies.delete(id);
	}

	function retryReport(id: string): void {
		if (!reportStore.retry(id)) return;
		reportBodies.delete(id);
		reportRetryAt.delete(id);
		syncPendingReports();
		pumpReports();
	}

	// Only an encrypted local draft survives restart. Rebuild a normal message with fresh proof after expiry.
	async function prepareReport(item: PendingReport): Promise<void> {
		const me = identity;
		if (!me || !sync || preparing.has(item.id)) return;
		preparing.add(item.id);
		try {
			const text = open<string>(sync, item.body, reportBinding(item));
			if (!supportAddress || item.to !== supportAddress || typeof text !== 'string') {
				reportStore.fail(item.id);
				return;
			}
			const pow = await solvePow(me.address, supportAddress, powDay());
			reportStore.load();
			if (identity !== me || !reportStore.pending.some(p => p.id === item.id && p.createdAt === item.createdAt)) return;
			reportBodies.set(item.id, sealReportMessage(me, supportAddress, item.id, text, pow));
		} catch {
			reportStore.fail(item.id);
		} finally {
			preparing.delete(item.id);
			syncPendingReports();
		}
		pumpReports();
	}

	function pumpReports(force = false): void {
		const now = Date.now();
		for (const item of reportStore.pending) {
			if (reportStore.expired(item.id)) {
				if (!failedReports.includes(item.id)) syncPendingReports();
				continue;
			}
			if (!relay?.isReady || (!force && (reportRetryAt.get(item.id) ?? 0) > now)) continue;
			if (relay.pacer.free(now) < 1) break;
			const body = reportBodies.get(item.id);
			if (!body) void prepareReport(item);
			else if (item.to === supportAddress && relay.send(supportAddress, item.id, body)) {
				reportRetryAt.set(item.id, now + 5000);
			}
		}
	}

	function cancelPendingReport(id: string): void {
		reportRetryAt.delete(id);
		const removed = reportStore.cancel(id);
		syncPendingReports();
		if (removed && removed.to === supportAddress && relay?.isReady) relay.unsend(removed.to, removed.id);
	}

	const reportDestination: ReportDestination = supportAddress
		? {
				kind: 'miga',
				address: supportAddress,
				async submit({ target, reason, payload }) {
					if (!identity || !sync) return { ok: false, error: 'offline_key' };
					const check = reportStore.checkLimit(target, reason);
					if (check !== 'ok') return { ok: false, error: check };
					const id = randomId();
					const body = seal(sync, payload, reportBinding({ id, to: supportAddress, target, reason }));
					const queued = reportStore.enqueue({
						id,
						to: supportAddress,
						target,
						reason,
						body,
						createdAt: Date.now()
					});
					if (queued !== 'ok') return { ok: false, error: queued };
					syncPendingReports();
					pumpReports();
					return { ok: true, id };
				},
				cancel: cancelPendingReport
			}
		: {
				kind: 'mail',
				email: ABUSE_MAIL,
				open: (subject, payload) => {
					platform.openExternal(buildMailtoUrl(ABUSE_MAIL, subject, payload));
				}
			};

	const reportCandidates = $derived.by<ReportCandidate[]>(() => {
		const r = reportCtx;
		if (!r) return [];
		if (r.groupId) {
			const list = activeGroup?.state.id === r.groupId ? gTimeline : [];
			return list
				.filter((m) => !m.sys && !m.mine && m.from === r.target)
				.map((m) => ({ id: m.id, ts: m.ts, text: m.text, edited: m.edited, media: mediaKindOf(m.att) }));
		}
		if (!r.chatId) return [];
		const peer = r.chatId;
		return (chats[peer] ?? [])
			.filter((m) => !m.mine)
			.map((m) => ({ id: m.id, ts: m.ts, text: m.text, edited: m.edited, media: mediaKindOf(m.att) }));
	});

	let notifyMode = $state<NotifyMode>('name');
	let notifyPerm = $state<NotifyPermission>('unsupported');
	const testRunner = new NotifyTestRunner({ platform });
	let notifySnap = $state<NotifyCheckSnapshot | null>(null);
	let bannerDismissed = $state(true);
	const notifyHint = $derived(notifySnap ? chatListHint(notifySnap, bannerDismissed) : 'none');
	/** The page can be seen (`pageShown`); read receipts are only sent while the chat can be seen. */
	let visible = $state(true);
	let active = $state<string | null>(null);
	let view = $state<'chat' | 'settings' | 'new' | 'verify' | 'requests'>('chat');
	/** What the safety number screen says: verified before, or the result of the last scan. */
	let verifyResult = $state<VerifyResult>(null);
	let menuOpen = $state(false);
	/** Actions of one message: a bottom sheet after a long-press on touch, a small menu at the cursor or the button for a mouse. */
	let msgMenu = $state<{ kind: 'sheet' | 'menu'; x: number; y: number; message: Message; at: number } | null>(null);
	let msgMenuEl = $state<HTMLElement | null>(null);
	/** Desktop right-click menu on a conversation row. */
	let ctx = $state<{ x: number; y: number; address: string } | null>(null);
	const isDesktop = platform.target === 'desktop';
	type SettingsPage = 'profile' | 'address' | 'appearance' | 'language' | 'notifications' | 'data' | 'privacy' | 'lock' | 'devices' | 'key' | 'about' | 'advanced';
	const appLock = createLockRuntime();
	let lockHeldPrev = false;
	let lockOnPrev = false;
	/** Phone layout: the settings list is one screen and each row opens a sub screen. Wide layout: list and page side by side. */
	let setPage = $state<SettingsPage | ''>('');
	let narrow = $state(false);
	// The phone app always uses the phone layout, one screen at a time, also on a wide screen (landscape, tablet, foldable):
	// no list beside the chat there. Everything of the list stays one Back or swipe away.
	const alwaysPhone = platform.target === 'mobile';
	$effect(() => {
		const mq = matchMedia('(max-width: 760px)');
		const check = (): void => {
			const z = Number(document.documentElement.dataset.zoom || '100');
			const cssZoom = document.documentElement.style.zoom && Number.isFinite(z) && z > 0 ? z / 100 : 1;
			narrow = alwaysPhone || mq.matches || document.documentElement.clientWidth / cssZoom <= 760;
		};
		check();
		mq.addEventListener('change', check);
		window.addEventListener('resize', check);
		window.addEventListener('miga-zoom', check);
		return () => {
			mq.removeEventListener('change', check);
			window.removeEventListener('resize', check);
			window.removeEventListener('miga-zoom', check);
		};
	});
	const phoneLayout = $derived(narrow);
	/** List and chat side by side when the window is wide enough (never the phone app, or desktop zoomed into narrow space). */
	const wide = $derived(!narrow);
	const curPage = $derived<SettingsPage | ''>(phoneLayout ? setPage : setPage || 'profile');
	$effect(() => {
		if (view !== 'settings') setPage = '';
	});
	const setGroups: { id: string; title?: MessageKey; pages: SettingsPage[] }[] = [
		// Erasing the account lives under Account > Advanced: findable (Play requires deletion inside the app), not in the open.
		{ id: 'account', title: 'set_g_account', pages: ['profile', 'address', 'advanced'] },
		{ id: 'prefs', title: 'set_g_prefs', pages: ['appearance', 'language', 'notifications', 'data', 'privacy'] },
		{ id: 'security', title: 'set_g_security', pages: ['lock', 'devices', 'key'] },
		{ id: 'about', pages: ['about'] }
	];
	const setTitle: Record<SettingsPage, MessageKey> = {
		profile: 'set_profile',
		address: 'your_address',
		appearance: 'set_theme',
		language: 'language',
		notifications: 'notif_title',
		data: 'low_title',
		privacy: 'set_privacy',
		lock: 'lock_title',
		devices: 'set_devices',
		key: 'set_key',
		about: 'set_about',
		advanced: 'set_advanced'
	};
	const setIcon: Record<SettingsPage, IconName> = {
		profile: 'user',
		address: 'scan',
		appearance: 'sun',
		language: 'globe',
		notifications: 'bell',
		data: 'download',
		privacy: 'eye',
		lock: 'lock',
		devices: 'laptop',
		key: 'key',
		about: 'info',
		advanced: 'settings'
	};
	function setSummary(p: SettingsPage): string {
		if (p === 'appearance') return t(`theme_${getTheme()}`);
		if (p === 'language') return languages.find((l) => l.code === getLanguage())?.name ?? '';
		if (p === 'notifications') return t(notifyPerm === 'granted' && notifySnap?.channel !== 'off' ? 'set_on' : 'set_off');
		if (p === 'data') return t(lowData.on ? 'set_on' : 'set_off');
		if (p === 'lock') return t(appLock.on ? 'set_on' : 'set_off');
		if (p === 'devices') return String(devices.length + 1);
		if (p === 'advanced') return t('set_erase');
		if (p === 'key' && needsBackup) return t('set_backup_short');
		return '';
	}
	/** Sun/moon button: the new look grows out of the button in a circle. Not in the desktop app: WebKitGTK freezes in a view transition. */
	function switchLight(e: MouseEvent): void {
		if (isDesktop || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return toggleTheme();
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const x = r.left + r.width / 2;
		const y = r.top + r.height / 2;
		const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
		const change = document.startViewTransition(async () => {
			toggleTheme();
			await tick();
		});
		change.ready
			.then(() =>
				document.documentElement.animate(
					{ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
					{ duration: 360, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' }
				)
			)
			.catch(() => {});
	}
	function settingsBack(): void {
		if (phoneLayout && setPage) setPage = '';
		else view = 'chat';
	}
	/** Arrow keys move through the section list on wide layouts. */
	function setNavKeys(e: KeyboardEvent): void {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button.set-row')];
		const i = rows.indexOf(document.activeElement as HTMLButtonElement);
		if (i < 0) return;
		e.preventDefault();
		const next = rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length];
		next.focus();
		if (!phoneLayout) setPage = next.dataset.set as SettingsPage;
	}
	function toggleSettings(): void {
		view = view === 'settings' ? 'chat' : 'settings';
	}
	let ready = $state(false);
	let pageIdle = $state(false);
	let pageGate = $state(true);
	let pageLock: PageLockHandle | null = null;
	let pageUnsent = $state(false);
	const pageLive = $derived(!appLock.held && !pageIdle && !pageGate);
	let drafts = $state<DraftMap>({});
	let draft = $state('');
	/** Text being edited for an existing message; kept separate from `draft` so editing never overwrites or creates a draft. */
	let editText = $state('');
	/** Caption inside PhotoPreview, tied to `picked.peer`. */
	let pickedCaption = $state('');
	let draftSaveTimer: ReturnType<typeof setTimeout> | undefined;
	/** Link previews (apps only): this device fetches the page of the first link in the draft; off = never. */
	let linkPreviews = $state(true);
	type DraftPreview = { peer: string; url: string; preview: Preview; prepared: Prepared | null; src: string };
	let draftPreview = $state<DraftPreview | null>(null);
	let previewTried = '';
	const previewSendingPeers = new Set<string>();
	const PREVIEW_WAIT_MS = 1200;
	function clearDraftPreview(): void {
		if (draftPreview?.src) URL.revokeObjectURL(draftPreview.src);
		draftPreview = null;
	}
	let draftDirtyPeer: string | null = null;
	function syncCurrentDraftToMap(now = Date.now()): void {
		if (erasing || replacingAccount) return;
		if (picked) {
			const reply = picked.peer === active ? (replyTo ? $state.snapshot(replyTo) : null) : (drafts[picked.peer]?.reply ?? null);
			drafts = setDraft(drafts, picked.peer, pickedCaption, reply, now);
			return;
		}
		if (!active) return;
		drafts = setDraft(drafts, active, draft, replyTo ? $state.snapshot(replyTo) : null, now);
	}
	function canPersistDrafts(): boolean {
		return ready && !pageIdle && !pageGate && !erasing && !replacingAccount && !!identity && hasStoredIdentity(bytesToHex(identity.secret)) && isPageWriter();
	}
	function persistDraftFor(peer: string): void {
		if (!peer || !canPersistDrafts()) return;
		const entry = drafts[peer] ? $state.snapshot(drafts[peer]) : null;
		drafts = saveDraftEntry(peer, entry);
	}
	function isSendingEmptyComposer(peer: string | null | undefined, text: string, reply: Reply | null | undefined): boolean {
		return !!peer && previewSendingPeers.has(peer) && !text.trim() && !reply;
	}
	function syncDraftsFromStorage(): void {
		if (!ready || erasing || replacingAccount || !identity) return;
		if (!hasStoredIdentity(bytesToHex(identity.secret))) {
			drafts = {};
			return;
		}
		const fresh = loadDrafts();
		if (draftDirtyPeer) {
			const pending = drafts[draftDirtyPeer];
			drafts = pending ? { ...fresh, [draftDirtyPeer]: pending } : fresh;
		} else {
			drafts = fresh;
		}
		if (active && !picked && draftDirtyPeer !== active && !isSendingEmptyComposer(active, draft, replyTo)) {
			const incoming = fresh[active];
			draft = incoming?.text ?? '';
			replyTo = incoming?.reply ? { ...incoming.reply } : null;
		}
	}
	function flushDraftsNow(): void {
		clearTimeout(draftSaveTimer);
		draftSaveTimer = undefined;
		const dirty = draftDirtyPeer;
		draftDirtyPeer = null;
		if (!canPersistDrafts()) return;
		const curPeer = picked ? picked.peer : active;
		let curChanged = false;
		if (curPeer) {
			const curText = picked ? pickedCaption : draft;
			const curReply = picked
				? (picked.peer === active ? (replyTo ? $state.snapshot(replyTo) : null) : (drafts[picked.peer]?.reply ?? null))
				: (replyTo ? $state.snapshot(replyTo) : null);
			if (!isSendingEmptyComposer(curPeer, curText, curReply)) {
				const prev = drafts[curPeer];
				curChanged = (prev?.text ?? '') !== curText || JSON.stringify(prev?.reply ?? null) !== JSON.stringify(curReply);
				if (curChanged) syncCurrentDraftToMap();
			}
		}
		if (curPeer && (curChanged || dirty === curPeer)) persistDraftFor(curPeer);
		if (dirty && dirty !== curPeer) persistDraftFor(dirty);
	}
	function scheduleDraftSave(): void {
		if (!canPersistDrafts()) return;
		const target = picked ? picked.peer : active;
		if (!target) return;
		syncCurrentDraftToMap();
		draftDirtyPeer = target;
		clearTimeout(draftSaveTimer);
		draftSaveTimer = setTimeout(() => {
			draftSaveTimer = undefined;
			const peer = draftDirtyPeer;
			draftDirtyPeer = null;
			if (peer) persistDraftFor(peer);
		}, DRAFT_SAVE_MS);
	}
	function clearStoredDraftFor(key: string): void {
		if (!key) return;
		const next = deleteDraft(drafts, key);
		const wasDirty = draftDirtyPeer === key;
		if (wasDirty) {
			clearTimeout(draftSaveTimer);
			draftSaveTimer = undefined;
			draftDirtyPeer = null;
		}
		if (next !== drafts || wasDirty) {
			drafts = next;
			persistDraftFor(key);
		}
	}
	function clearDraftFor(key: string): void {
		if (!key) return;
		if (active === key) {
			draft = '';
			replyTo = null;
		}
		if (picked?.peer === key) {
			picked = null;
			pickedCaption = '';
		}
		clearStoredDraftFor(key);
	}
	const peerSendEpoch = new Map<string, number>();
	let globalSendEpoch = 0;
	const previewUploadCancels = new Map<string, () => void>();
	function sendEpochOf(peer: string): number {
		return globalSendEpoch + (peerSendEpoch.get(peer) ?? 0);
	}
	function canDeliverTo(peer: string): boolean {
		const g = gc?.get(peer);
		return canDeliverToPeer(peer, {
			erasing,
			hasIdentity: !!identity,
			blocked,
			contacts,
			writableGroup: !!(g && canWrite(g))
		});
	}
	function cancelUploadsFor(peer?: string): void {
		if (peer) {
			peerSendEpoch.set(peer, (peerSendEpoch.get(peer) ?? 0) + 1);
			previewUploadCancels.get(peer)?.();
			previewUploadCancels.delete(peer);
			if (draftPreview?.peer === peer) clearDraftPreview();
			const gone = uploads.filter((u) => u.peer === peer);
			if (gone.length) {
				uploads = uploads.filter((u) => u.peer !== peer);
				for (const item of gone) {
					uploadData.get(item.key)?.cancel?.();
					uploadData.delete(item.key);
					if (item.url) URL.revokeObjectURL(item.url);
				}
			}
		} else {
			globalSendEpoch++;
			for (const cancel of previewUploadCancels.values()) cancel();
			previewUploadCancels.clear();
			clearDraftPreview();
			const gone = uploads;
			uploads = [];
			for (const item of gone) {
				uploadData.get(item.key)?.cancel?.();
				uploadData.delete(item.key);
				if (item.url) URL.revokeObjectURL(item.url);
			}
		}
	}
	function canKeepDraftFor(peer: string): boolean {
		if (!peer || erasing || replacingAccount || !identity || blocked.includes(peer)) return false;
		if (gc?.get(peer)) return true;
		return contacts.some((c) => c.address === peer && !c.request);
	}
	function restoreFailedDraft(peer: string, text: string, reply?: Reply): void {
		if (!canKeepDraftFor(peer) || (!text.trim() && !reply)) return;
		if (active === peer) {
			if (!draft.trim()) {
				draft = text;
			} else if (text.trim() && !draft.includes(text)) {
				draft = `${text}\n${draft}`.slice(0, MAX_TEXT);
			}
			if (!replyTo && reply) replyTo = { ...reply };
			drafts = setDraft(drafts, peer, draft, replyTo ? $state.snapshot(replyTo) : null);
			persistDraftFor(peer);
		} else {
			const prev = drafts[peer];
			const nextText = !prev?.text.trim()
				? text
				: text.trim() && !prev.text.includes(text)
					? `${text}\n${prev.text}`.slice(0, MAX_TEXT)
					: prev.text;
			const nextReply = prev?.reply ?? reply ?? null;
			drafts = setDraft(drafts, peer, nextText, nextReply);
			persistDraftFor(peer);
		}
	}
	function cancelPicked(): void {
		if (!picked) return;
		const peer = picked.peer;
		const cap = pickedCaption;
		picked = null;
		pickedCaption = '';
		if (active === peer) {
			draft = cap;
			drafts = setDraft(drafts, peer, draft, replyTo ? $state.snapshot(replyTo) : null);
		} else {
			drafts = setDraft(drafts, peer, cap, drafts[peer]?.reply ?? null);
		}
		persistDraftFor(peer);
	}
	/** The one place that changes `active`, swapping `draft`, `replyTo` and `editing` together so no effect sees a mixed pair. */
	function switchChat(next: string | null): void {
		if (next === active) return;
		liveUpdate(null, '');
		const dirty = draftDirtyPeer;
		draftDirtyPeer = null;
		clearTimeout(draftSaveTimer);
		draftSaveTimer = undefined;
		let touchedPeer: string | null = null;
		let touchedChanged = false;
		if (picked) {
			const pPeer = picked.peer;
			const pCap = pickedCaption;
			const pReply = pPeer === active ? (replyTo ? $state.snapshot(replyTo) : null) : (drafts[pPeer]?.reply ?? null);
			picked = null;
			pickedCaption = '';
			if (!isSendingEmptyComposer(pPeer, pCap, pReply)) {
				const prev = drafts[pPeer];
				touchedPeer = pPeer;
				touchedChanged = (prev?.text ?? '') !== pCap || JSON.stringify(prev?.reply ?? null) !== JSON.stringify(pReply);
				if (touchedChanged) drafts = setDraft(drafts, pPeer, pCap, pReply);
			}
		} else if (active) {
			const curReply = replyTo ? $state.snapshot(replyTo) : null;
			if (!isSendingEmptyComposer(active, draft, curReply)) {
				const prev = drafts[active];
				touchedPeer = active;
				touchedChanged = (prev?.text ?? '') !== draft || JSON.stringify(prev?.reply ?? null) !== JSON.stringify(curReply);
				if (touchedChanged) drafts = setDraft(drafts, active, draft, curReply);
			}
		}
		if (touchedPeer && (touchedChanged || dirty === touchedPeer)) persistDraftFor(touchedPeer);
		if (dirty && dirty !== touchedPeer) persistDraftFor(dirty);
		editing = null;
		editText = '';
		emojiOpen = false;
		gifOpen = false;
		clearDraftPreview();
		previewTried = '';
		clearNotice();
		const incoming = next && !(previewSendingPeers.has(next) && draftDirtyPeer !== next) ? drafts[next] : undefined;
		active = next;
		draft = incoming?.text ?? '';
		replyTo = incoming?.reply ? { ...incoming.reply } : null;
	}
	$effect(() => {
		const peer = active;
		const text = draft;
		const rep = replyTo;
		if (!ready || erasing || !peer) return;
		if (isSendingEmptyComposer(peer, text, rep)) return;
		untrack(() => {
			const cur = drafts[peer];
			const sameText = (cur?.text ?? '') === text;
			const sameReply = JSON.stringify(cur?.reply ?? null) === JSON.stringify(rep ?? null);
			if (sameText && sameReply) return;
			scheduleDraftSave();
		});
	});
	$effect(() => {
		const p = picked;
		const cap = pickedCaption;
		if (!ready || erasing || !p) return;
		if (isSendingEmptyComposer(p.peer, cap, p.peer === active ? replyTo : (drafts[p.peer]?.reply ?? null))) return;
		untrack(() => {
			if ((drafts[p.peer]?.text ?? '') === cap) return;
			scheduleDraftSave();
		});
	});
	$effect(() => {
		const text = draft;
		const peer = active;
		const on = linkPreviews && !lowData.on && previewsAvailable() && !editing && !!peer;
		const link = on ? firstLink(text) : null;
		untrack(() => {
			if (!link) {
				previewTried = '';
				if (draftPreview) clearDraftPreview();
			} else if (draftPreview && (draftPreview.url !== link || draftPreview.peer !== peer)) clearDraftPreview();
		});
		if (!link || !peer || untrack(() => (draftPreview?.url === link && draftPreview.peer === peer) || previewTried === link)) return;
		// Wait for a pause in typing, so half-typed addresses are not fetched.
		const timer = setTimeout(async () => {
			previewTried = link;
			const got: Fetched | null = await fetchLinkPreview(link);
			if (!got || !canDeliverTo(peer) || firstLink(draft) !== link || active !== peer || editing || !linkPreviews || lowData.on) return;
			clearDraftPreview();
			const { meta, image } = got;
			draftPreview = {
				peer,
				url: link,
				preview: { url: link, title: meta.title, desc: meta.desc, site: meta.site },
				prepared: image,
				src: image ? URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.mime })) : ''
			};
		}, 700);
		return () => clearTimeout(timer);
	});
	function removeDraftPreview(): void {
		clearDraftPreview();
		// previewTried stays set: the card does not come back for this address.
	}
	function setLinkPreviews(on: boolean): void {
		linkPreviews = on;
		saveLinkPreviews(on);
		if (!on) clearDraftPreview();
	}

	// Android: the native Back button asks the page first (MainActivity.kt calls window.__migaBack). The page steps back
	// inside the app (chat -> list, settings or safety number -> chat) and answers false only on the conversation list,
	// where the app may close. Browser history is not used: entries made without a tap are skipped by WebView.
	function stepBack(): boolean {
		// System Back during a swipe's settle: a finished swipe already was that Back; a cancelled one is rolled back first.
		if (pendingFinish) {
			const commit = pendingKind === 'commit';
			void pendingFinish();
			if (commit) return true;
		}
		// One layer per Back: dialog, viewer, sheet or menu first, then the emoji/GIF panel under them.
		if (layers.lang) return (layers.lang = false), true;
		if (confirmOpen()) return dismissConfirm(), true;
		if (sheetOpen()) return dismissSheet(), true;
		if (protectOpen) return true;
		if (viewer) return (viewer = null), true;
		if (picked) return cancelPicked(), true;
		if (chatSheet) return (chatSheet = null), true;
		if (msgMenu || gMenu || newMenu || ctx || menuOpen) {
			msgMenu = null;
			gMenu = null;
			newMenu = false;
			ctx = null;
			menuOpen = false;
			return true;
		}
		if (emojiOpen || gifOpen) {
			emojiOpen = false;
			gifOpen = false;
			return true;
		}
		if (searchOpen) {
			closeSearch();
			return true;
		}
		if (view === 'settings' && phoneLayout && setPage) {
			setPage = '';
			return true;
		}
		if (view !== 'chat') {
			view = 'chat';
			return true;
		}
		if (active) {
			switchChat(null);
			return true;
		}
		return false;
	}
	$effect(() => {
		if (!platform.appHistory) return;
		(window as unknown as { __migaBack?: () => boolean }).__migaBack = () => (appLock.held ? false : stepBack());
		return () => {
			delete (window as unknown as { __migaBack?: () => boolean }).__migaBack;
		};
	});
	// Android restores the open chat and the unsent text after the app was closed in the background.
	const SESSION_KEY = 'miga.session';
	let erasing = false;
	let replacingAccount = false;
	let pendingSession: RestoredSession | null = null;
	let sessionReady = $state(false);
	$effect(() => {
		if (!platform.appHistory || !ready || !sessionReady || appLock.held || erasing || pendingSession) return;
		const snapshot = JSON.stringify({ active });
		try {
			localStorage.setItem(SESSION_KEY, snapshot);
		} catch {
			// Storage blocked: nothing to restore next time.
		}
	});
	function restoreSession(): void {
		if (appLock.held) {
			appLock.gate(() => restoreSession());
			return;
		}
		if (!platform.appHistory) {
			sessionReady = true;
			return;
		}
		try {
			const saved = cleanSession(JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null'));
			if (!saved) return;
			const target = resolveSessionTarget(
				saved,
				chatContacts.map((c) => c.address),
				(gc?.chats ?? []).map((g) => g.state.id)
			);
			if (target) {
				switchChat(target.active);
			} else if (isGid(saved.active)) {
				pendingSession = saved;
			}
		} catch {
			// A damaged snapshot is ignored.
		} finally {
			sessionReady = true;
		}
	}
	/** The message the next one will quote. */
	let replyTo = $state<Reply | null>(null);
	let composerInput = $state<HTMLTextAreaElement | null>(null);
	/** Set while the composer edits one of my own messages. */
	let editing = $state<{ peer: string; id: string; text: string } | null>(null);
	let emojiOpen = $state(false);
	let gifOpen = $state(false);
	// One picker button, one panel: the last-used tab (emoji or GIF) is remembered on this device.
	const PICKER_KEY = 'miga.picker';
	let pickerTab = $state<'emoji' | 'gif'>(
		(() => {
			try {
				return localStorage.getItem(PICKER_KEY) === 'gif' ? 'gif' : 'emoji';
			} catch {
				return 'emoji';
			}
		})()
	);
	// Attachments: uploads in progress (heavy bytes live in uploadData, not in reactive state).
	type UploadItem = {
		key: string;
		peer: string;
		caption: string;
		reply?: Reply;
		ts: number;
		state: 'preparing' | 'sending' | 'failed';
		progress: number;
		error: string;
		thumb: string;
		/** The picked file itself, for the bubble. */
		url?: string;
		video?: boolean;
		w: number;
		h: number;
		voice?: { ms: number; wave: string };
		album?: Att['album'];
		/** The same on all items of one selection. */
		batch?: string;
	};
	let uploads = $state<UploadItem[]>([]);
	const uploadData = new Map<string, { prepared?: Prepared; before?: Promise<unknown>; cancel?: () => void }>();
	let fileInput = $state<HTMLInputElement | null>(null);
	let dragging = $state(false);
	let attError = $state('');
	let attErrorTimer: ReturnType<typeof setTimeout> | undefined;
	let viewer = $state<{ url: string; items: Att[]; start: number } | null>(null);
	/** Opens a photo; `album` are the messages it can be left for with a swipe. */
	function showPhoto(url: string, att: Att, album?: { att?: Att }[]): void {
		const items = album?.map((m) => m.att!) ?? [att];
		viewer = { url, items: $state.snapshot(items) as Att[], start: Math.max(0, items.findIndex((a) => a.blob === att.blob)) };
	}
	/** Picked, pasted or dropped files on the preview screen: nothing is sent or uploaded before its Send. */
	let picked = $state.raw<{ peer: string; files: File[] } | null>(null);
	$effect(() => {
		if (picked && picked.peer !== active) cancelPicked();
	});

	// Navigation layers: sheet/picker/menu (1) > settings or other sub screen (1) > open chat (1) > list. One count drives the
	// browser history (web at phone width), the native back state (Android) and the screen transitions.
	const overlayCount = $derived((layers.lang || confirmOpen() || sheetOpen() || msgMenu || gMenu || newMenu || gCreateOpen || gSettingsOpen || ctx || menuOpen || viewer || picked || chatSheet ? 1 : 0) + (gSettingsOpen && infoFor ? 1 : 0) + (reportCtx && (gSettingsOpen || infoFor) ? 1 : 0) + (emojiOpen || gifOpen ? 1 : 0));
	const depth = $derived((active ? 1 : 0) + (view !== 'chat' ? 1 : 0) + (view === 'settings' && phoneLayout && setPage ? 1 : 0) + overlayCount);
	const screen = $derived(view !== 'chat' ? 'sub' : active ? 'chat' : 'list');

	// Web at phone width: every layer is a history entry, so the browser/gesture Back steps sheet > picker > chat > list and
	// only leaves MIGA from the list. Wide windows get no entries (Back keeps leaving the page there).
	let histDepth = 0;
	const phoneWidth = () => matchMedia('(max-width: 760px)').matches;
	$effect(() => {
		if (platform.target !== 'web') return;
		try {
			history.replaceState({ miga: 0 }, '');
		} catch {
			return;
		}
		const onPop = (e: PopStateEvent): void => {
			const target = (e.state as { miga?: number } | null)?.miga ?? 0;
			histDepth = target;
			for (let i = 0; i < 4 && depth > target && stepBack(); i++);
			if (target > depth) {
				// Forward into an entry that no longer matches the screen: drop back to where the screen is.
				histDepth = depth;
				history.go(depth - target);
			}
		};
		addEventListener('popstate', onPop);
		return () => removeEventListener('popstate', onPop);
	});
	$effect(() => {
		const d = depth;
		if (platform.target !== 'web' || (histDepth === 0 && !phoneWidth())) return;
		if (d > histDepth) {
			for (let i = histDepth + 1; i <= d; i++) history.pushState({ miga: i }, '');
			histDepth = d;
		} else if (d < histDepth) {
			const n = histDepth - d;
			histDepth = d;
			history.go(-n);
		}
	});
	// Android: while a layer is open the page handles Back; at the list the system does (so its back-to-home preview plays).
	$effect(() => {
		platform.setCanGoBack?.(depth > 0);
	});

	// Screen transitions (phone layout only, see the CSS): list <-> chat slides, everything else fades.
	let nav = $state<'' | 'fwd' | 'back' | 'fade' | 'panel'>('');
	/** A swipe drives the screen change itself: 'skip' = no extra transition, 'panel' = the next screen slides in from the right. */
	let navHint = '';
	/** Called before the DOM changes: the chat that is about to disappear leaves as a snapshot sliding to the right. */
	function slideChatOut(): void {
		const shell = document.querySelector('.shell:not(.desktop)');
		const main = shell?.querySelector(':scope > main');
		if (!shell || !main || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
		const ghost = main.cloneNode(true) as HTMLElement;
		const from = main.querySelectorAll('*');
		const to = ghost.querySelectorAll('*');
		ghost.inert = true;
		ghost.setAttribute('aria-hidden', 'true');
		Object.assign(ghost.style, { position: 'absolute', inset: '0', zIndex: '2', background: 'var(--bg)', pointerEvents: 'none', display: 'flex' });
		shell.appendChild(ghost);
		from.forEach((el, i) => {
			if (el.scrollTop) to[i].scrollTop = el.scrollTop;
		});
		const run = ghost.animate([{ transform: 'none' }, { transform: 'translateX(100%)' }], { duration: 250, easing: 'cubic-bezier(0.3, 0, 0, 1)', fill: 'forwards' });
		run.onfinish = run.oncancel = () => ghost.remove();
	}
	// Opening a chat or screen mounts the whole history at once: only bubbles that arrive later animate.
	$effect.pre(() => {
		void active;
		void view;
		quietAppear(900);
	});
	let prevScreen: string | undefined;
	let navTimer: ReturnType<typeof setTimeout> | undefined;
	$effect.pre(() => {
		const s = screen;
		if (prevScreen !== undefined && s !== prevScreen && ready) {
			nav = navHint === 'skip' ? '' : navHint === 'panel' ? 'panel' : prevScreen === 'list' && s === 'chat' ? 'fwd' : prevScreen === 'chat' && s === 'list' ? 'back' : 'fade';
			if (nav === 'back') slideChatOut();
			clearTimeout(navTimer);
			navTimer = setTimeout(() => (nav = ''), 320);
		}
		prevScreen = s;
	});

	// ---- Swipe navigation (phone layout, touch only; gestures.ts has the pointer logic) ----
	// Right: chat -> list, sub screen -> back, list -> own profile/settings (drawer). Left: chat -> contact profile or group info,
	// settings -> list. Bubbles keep left = reply (swipe.ts). While dragging, the screen follows the finger with the one underneath
	// (the list) dimmed and shifted a little.
	const SWIPE_MS = 220;
	const SWIPE_EASE = 'cubic-bezier(0.3, 0, 0, 1)';
	const PARALLAX = 0.24;
	const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
	const swipeEls = (): { shell: HTMLElement | null; main: HTMLElement | null; list: HTMLElement | null } => {
		const shell = document.querySelector<HTMLElement>('.shell:not(.desktop)');
		return { shell, main: shell?.querySelector<HTMLElement>(':scope > main') ?? null, list: shell?.querySelector<HTMLElement>(':scope > aside') ?? null };
	};
	/** Moves one screen: `to` is a translate in px, `fade` the opacity; animated when `ms` > 0. */
	function place(el: HTMLElement | null, x: number, opacity: number, ms: number): void {
		if (!el) return;
		el.style.transition = ms ? `transform ${ms}ms ${SWIPE_EASE}, opacity ${ms}ms ${SWIPE_EASE}` : 'none';
		el.style.transform = x ? `translateX(${x}px)` : '';
		el.style.opacity = opacity < 1 ? String(opacity) : '';
	}
	/** Runs the closing animation, then `done()` (state change) and a clean-up one tick later so nothing flashes. */
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	/** The settle that has not finished yet: a new touch completes it at once (state change included) before anything else. */
	let pendingFinish: (() => Promise<void>) | null = null;
	/** Drops any pending settle and all inline swipe styles, so a new drag (or a finished one) starts from a clean state. */
	function clearSwipe(): void {
		clearTimeout(settleTimer);
		const { shell, main, list } = swipeEls();
		for (const el of [main, list]) if (el) (el.style.transition = el.style.transform = el.style.opacity = ''), el.style.removeProperty('will-change');
		shell?.classList.remove('swiping', 'under');
	}
	let swipeGen = 0;
	function beginSwipe(): void {
		swipeGen++;
		clearSwipe();
	}
	/** 'commit' = the swipe changes screen when it settles, 'cancel' = it only returns to where it was. */
	let pendingKind: 'commit' | 'cancel' = 'cancel';
	function settle(done: (() => void) | null, animate: () => void, kind: 'commit' | 'cancel' = 'cancel', instant = false): void {
		const ms = reducedMotion() || instant ? 0 : SWIPE_MS;
		animate();
		const finish = async (): Promise<void> => {
			if (pendingFinish !== finish) return;
			pendingFinish = null;
			clearTimeout(settleTimer);
			navHint = done ? 'skip' : '';
			const gen = swipeGen;
			done?.();
			await tick();
			if (gen === swipeGen) clearSwipe();
			navHint = '';
		};
		pendingFinish = finish;
		pendingKind = kind;
		if (ms) settleTimer = setTimeout(finish, ms + 20);
		else void finish();
	}
	/** "Slide this screen away to reveal the list": back from a chat, or from a sub screen that returns to the list. */
	function slideAway(dirn: 1 | -1, listBelow: () => boolean, commit: () => void): Handler {
		return {
			begin() {
				beginSwipe();
				const { shell, main, list } = swipeEls();
				shell?.classList.add('swiping');
				if (listBelow()) shell?.classList.add('under');
				for (const el of [main, list]) el?.style.setProperty('will-change', 'transform');
			},
			move(d, w) {
				const { main, list } = swipeEls();
				const p = progress(d, w);
				place(main, dirn * d, 1, 0);
				place(list, dirn === 1 ? -PARALLAX * w * (1 - p) : PARALLAX * w * (1 - p), 0.4 + 0.6 * p, 0);
			},
			end(ok, instant) {
				const { main, list } = swipeEls();
				const ms = reducedMotion() || instant ? 0 : SWIPE_MS;
				settle(ok ? commit : null, () => {
					const w = main?.clientWidth ?? 0;
					if (ok) {
						place(main, dirn * w, 1, ms);
						place(list, 0, 1, ms);
					} else {
						place(main, 0, 1, ms);
						place(list, dirn === 1 ? -PARALLAX * w : PARALLAX * w, 0.4, ms);
					}
				}, ok ? 'commit' : 'cancel', instant);
			}
		};
	}
	/** Own profile / settings as a drawer from the left: opened at once, the finger pulls it in. */
	const drawerHandler: Handler = {
		begin() {
			beginSwipe();
			navHint = 'skip';
			view = 'settings';
			const { shell, main, list } = swipeEls();
			shell?.classList.add('swiping', 'under');
			for (const el of [main, list]) el?.style.setProperty('will-change', 'transform');
			place(main, -(main?.clientWidth ?? 0), 1, 0);
			void tick().then(() => (navHint = ''));
		},
		move(d, w) {
			const { main, list } = swipeEls();
			const p = progress(d, w);
			place(main, -w + d, 1, 0);
			place(list, PARALLAX * w * p, 1 - 0.6 * p, 0);
		},
		end(ok, instant) {
			const { main, list } = swipeEls();
			const ms = reducedMotion() || instant ? 0 : SWIPE_MS;
			settle(ok ? null : () => (view = 'chat'), () => {
				const w = main?.clientWidth ?? 0;
				if (ok) {
					place(main, 0, 1, ms);
					place(list, PARALLAX * w, 0.4, ms);
				} else {
					place(main, -w, 1, ms);
					place(list, 0, 1, ms);
				}
			}, 'cancel', instant);
		}
	};
	/** Left swipe in a chat: the chat slides a little with the finger, then the profile panel comes in from the right. */
	const profileHandler: Handler = {
		begin() {
			beginSwipe();
			swipeEls().main?.style.setProperty('will-change', 'transform');
		},
		move(d, w) {
			const p = progress(d, w);
			place(swipeEls().main, -d * 0.4, 1 - 0.3 * p, 0);
		},
		end(ok, instant) {
			const ms = reducedMotion() || instant ? 0 : SWIPE_MS;
			const { main } = swipeEls();
			if (!ok) return settle(null, () => place(main, 0, 1, ms), 'cancel', instant);
			clearSwipe();
			navHint = 'panel';
			if (activeGroup) gSettingsOpen = true;
			else if (activeContact) infoFor = activeContact.address;
			void tick().then(() => (navHint = ''));
		}
	};
	const backHandler = slideAway(1, () => !active && !(view === 'settings' && setPage), stepBack);
	const chatBackHandler = slideAway(1, () => true, stepBack);
	const closeDrawerHandler = slideAway(-1, () => !active, stepBack);
	function navRules(): Rules | null {
		void pendingFinish?.();
		if (!phoneLayout || !identity || !ready || overlayCount > 0 || chatSheet || emojiOpen || gifOpen || msgMenu || gMenu || newMenu || ctx || menuOpen || protectOpen || layers.lang || confirmOpen() || sheetOpen() || viewer || scanning) return null;
		if (screen === 'list') return { right: drawerHandler };
		if (screen === 'chat') return activeGroup || activeContact ? { right: chatBackHandler, left: profileHandler } : { right: chatBackHandler };
		if (view === 'settings' && !setPage) return { left: closeDrawerHandler };
		return { right: backHandler };
	}
	const hexOf = (rgb: string): string | null => {
		const m = rgb.match(/\d+/g);
		return m && m.length >= 3 ? '#' + m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('') : null;
	};
	// Android: the navigation bar takes the colour of what is at the bottom of this screen (composer panel in a chat, page elsewhere).
	$effect(() => {
		void screen;
		const light = isLight(shownPalette());
		if (platform.setChrome) {
			// Image viewer: both bars black. First-run screen (no header): the top bar takes the page colour.
			const page = hexOf(getComputedStyle(document.body).backgroundColor);
			platform.setChrome(viewer ? '#08080a' : ready && !identity && page ? page : panelColor(), viewer ? false : light);
		}
		if (!platform.setBottom) return;
		tick().then(() => {
			const el = document.querySelector('.composer');
			const bg = viewer ? 'rgb(8, 8, 10)' : screen === 'chat' && el ? getComputedStyle(el).backgroundColor : getComputedStyle(document.body).backgroundColor;
			const m = bg.match(/\d+/g);
			if (m && m.length >= 3) platform.setBottom?.('#' + m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join(''));
		});
	});
	/** The picker is a separate chunk, fetched the first time it is opened. */
	let EmojiPicker = $state.raw<Component<{ onpick: (emoji: string) => void }> | null>(null);
	let GifPanel = $state.raw<Component<{ onsend: (file: File) => void; onnotice: (text: string) => void }> | null>(null);
	let highlighted = $state('');
	let newAddress = $state('');
	let newName = $state('');
	let notice = $state('');
	let noticeKind = $state<NoticeKind>('short');
	let noticeSeq = $state(0);
	function showNotice(text: string, kind: NoticeKind = 'short'): void {
		if (!text) return clearNotice();
		notice = text;
		noticeKind = kind;
		noticeSeq++;
	}
	function clearNotice(): void {
		notice = '';
		noticeKind = 'short';
	}
	$effect(() => {
		const text = notice;
		const seq = noticeSeq;
		const ms = noticeDuration(noticeKind);
		if (!text) return;
		const timer = setTimeout(() => {
			if (notice === text && noticeSeq === seq) clearNotice();
		}, ms);
		return () => clearTimeout(timer);
	});
	let scroller = $state<HTMLElement | null>(null);

	// Key backup (docs/BACKUP.md)
	let backupInfo = $state<BackupInfo | null>(null);
	let backupOpen = $state(false);
	let restoreOpen = $state(false);
	$effect(() => {
		if (!ready || !pageLive) return;
		if (platform.backupTarget.consumePendingRestore?.()) restoreOpen = true;
	});
	/** Automatic backup (autobackup.ts): the engine, its status, and the "Protect your account" step. */
	const auto = createAutoBackup(() => identity, backupSnapshot, () => tombs);
	let protectSkipped = $state(loadAutoBackupSkip() > 0);
	/** The full-screen "Protect your account" step: after an address was created, restored or linked, and once for existing users. */
	let protectHold = $state(false);
	const protectOpen = $derived(!!identity && ready && (protectHold || (!auto.status.on && !protectSkipped)));
	$effect(() => {
		if (identity && ready) auto.engine.start();
	});
	/** No backup and no second device: losing this device would lose the account. */
	const needsBackup = $derived(!!identity && !backupInfo && !auto.status.on && devices.length === 0);
	// Android app: ask for the notification permission once by itself, after the backup screen is out of the way.
	// The system remembers the answer; "default" comes back only while it was never asked (MainActivity.kt).
	let askedEarly = false;
	$effect(() => {
		if (askedEarly || !platform.notifier.askEarly || !identity || !ready || protectOpen || notifyPerm !== 'default') return;
		askedEarly = true;
		void enableNotifications();
	});

	// First-run screen
	let onboard = $state<'create' | 'link'>('create');
	let codeInput = $state('');
	let linking = $state(false);
	/** The QR scanner is open for this kind of code, or not open. */
	let scanning = $state<'link' | 'to' | 'verify' | null>(null);

	// "Add a device" on a device that already has the account
	let link = $state<{ code: string } | null>(null);
	let linkNotice = $state('');
	let deviceLabel = $state('');

	/** Copy of history from another device in progress (new device), or null. Saved, so it resumes. */
	let hx = $state<HistoryJob | null>(null);
	/** Shows "100%" for a few seconds after the copy finished. */
	let hxFlash = $state(false);
	let hxFlashTimer: ReturnType<typeof setTimeout> | undefined;
	const hxPercent = $derived(hx ? historyPercent(hx) : 100);
	/** The request waiting for an answer; an answer with another `q` is stale and ignored. */
	let hxPending: { q: string; at: number } | null = null;
	let hxTry = 0;
	let hxTimer: ReturnType<typeof setInterval> | undefined;
	const HX_RETRY_MS = 20_000;
	/** Remembered deletes (message, conversation, contact), see sync.ts. */
	let tombs: Tomb[] = [];

	// Not reactive: connections and keys.
	let relay: RelayClient | null = null;
	let deviceRelay: RelayClient | null = null;
	let device: Identity | null = null;
	let sync: Uint8Array | null = null;
	let linkMailbox: Identity | null = null;
	let linkTimer: ReturnType<typeof setTimeout> | undefined;
	let outboxTimer: ReturnType<typeof setInterval> | undefined;
	let retryTimer: ReturnType<typeof setInterval> | undefined;
	const outbox: { to: string; id: string; body: string }[] = [];
	/** Delivery acks waiting to be sent (batched ~1 s): peer -> message ids. */
	const ackQueue = new Map<string, Set<string>>();
	let ackTimer: ReturnType<typeof setTimeout> | undefined;
	const ACK_MS = 1000;

	const requests = $derived(contacts.filter((c) => c.request));
	const gInvites = $derived(gc?.invites ?? []);
	const reqCount = $derived(requests.length + gInvites.length);
	const activeGroup = $derived(active && gc ? (gc.chats.find((g) => g.state.id === active) ?? null) : null);
	const gTimeline = $derived(activeGroup && gc ? gc.timeline : []);
	const gName = (a: string): string => (a === identity?.address ? t('you') : (gc?.nameOf(a) ?? shortAddress(a)));
	const gCands = $derived(
		activeGroup ? activeGroup.state.members.filter((a) => a !== identity?.address).map((address) => ({ address, name: gName(address) })) : []
	);
	const mq = $derived(activeGroup && canWrite(activeGroup) && !editing ? mentionQuery(draft, caret) : null);
	const mItems = $derived(
		activeGroup && mq && mq.start !== mentionOff
			? filterCandidates(gCands, mq.query).map((c) => ({ ...c, color: memberColor(activeGroup.state.members, c.address), src: avSrc(c.address) }))
			: []
	);
	const gTypingNames = $derived(activeGroup && gc ? (gc.typing[activeGroup.state.id] ?? []).map(gName) : []);
	/** Chat list rows: always pinned first, then newest activity (or added time; unknown time below in original order). */
	const chatRows = $derived(orderChatRows(contacts, chats, gc?.chats ?? [], gc?.last ?? {}, pins.c));
	const chatContacts = $derived(chatRows.flatMap((r) => (r.c ? [r.c] : [])));
	const switcherEntries = $derived(
		chatRows.map((r) =>
			r.c
				? { key: r.key, name: r.c.name, sub: r.c.address.slice(0, 8) + '…', group: false }
				: { key: r.key, name: r.g!.state.name, sub: t('g_members_n', { n: r.g!.state.members.length }), group: true }
		)
	);
	const showNewBtn = $derived(hasAnyChat(contacts.length, gc?.chats.length ?? 0, gInvites.length));
	const activeContact = $derived(chatContacts.find((c) => c.address === active) ?? null);
	/** Safety number with the open contact; the same digits show on the contact's device. */
	const activeSafety = $derived(
		identity && activeContact ? safetyNumber(identity.address, activeContact.address) : ''
	);
	const activeMessages = $derived(active ? (chats[active] ?? []) : []);
	/** The open chat's pinned messages that are still here, newest pin first. */
	const pinSource = $derived<{ id: string; mine: boolean; text: string; att?: Att }[]>(activeGroup ? gTimeline.filter((m) => !m.sys) : activeMessages);
	const pinnedMsgs = $derived(
		active ? (pins.m[active] ?? []).flatMap((k) => pinSource.filter((m) => pinKey(m) === k)) : []
	);
	let pinCursor = $state(0);
	const myName = $derived(cleanName(profile.name));
	/** The name sent along with messages, or undefined when the user stays anonymous. */
	const sharedName = $derived(profile.share && myName ? myName : undefined);

	const relayUrl = () => platform.relayUrl();

	/**
	 * A link like /app/#to=<address>&name=<label> opens a conversation with that address.
	 * The part after # stays in the browser: neither the relay nor a proxy in between sees
	 * whom the visitor wants to reach. Kept in sessionStorage during account set-up so a reload
	 * does not lose the inviter, without keeping the fragment in the address bar or history.
	 */
	let invite = $state<Invitation | null>(null);
	function readInvite(): void {
		const params = new URLSearchParams(location.hash.slice(1));
		if (params.has('link')) {
			clearPendingInvite();
			invite = null;
			return readLinkCode(params.get('link') ?? '');
		}
		const parsed = parseFragment(location.hash);
		if (parsed.kind === 'to') {
			invite = { address: parsed.address, name: parsed.name };
			savePendingInvite(invite);
			history.replaceState(null, '', location.pathname + location.search);
			return;
		}
		if (parsed.kind === 'bad-address') {
			clearPendingInvite();
			history.replaceState(null, '', location.pathname + location.search);
			startNotice = t('n_bad_address');
			return;
		}
		const saved = loadPendingInvite();
		if (saved) invite = saved;
	}
	function dismissPendingInvite(): void {
		invite = null;
		clearPendingInvite();
		try {
			sessionStorage.removeItem(KEY_HELD);
		} catch {
			// nothing stored
		}
		inviteHeld = false;
	}
	/**
	 * A link like /app/#link=<code> (from the QR code of "Add a device") opens the "Link this
	 * device" screen with the code filled in. It does not start linking by itself: a link
	 * received from someone else would otherwise move a fresh device into that person's account.
	 * One tap on "Link" confirms that the code comes from the user's own device.
	 */
	let startNotice = '';
	function readLinkCode(raw: string): void {
		history.replaceState(null, '', location.pathname + location.search);
		const code = normalizeLinkCode(raw);
		if (!code) return void (startNotice = t('link_fail'));
		if (loadIdentity()) return void (startNotice = t('link_have_account'));
		onboard = 'link';
		codeInput = formatLinkCode(code);
	}
	function applyInvite(): void {
		if (appLock.held) {
			appLock.gate(() => applyInvite());
			return;
		}
		if (!invite || !identity) return;
		const next = invite;
		invite = null;
		clearPendingInvite();
		newAddress = next.address;
		newName = next.name;
		addContact();
	}

	/**
	 * Android app: a link the system opened the app with (applink.ts; the text is untrusted). It only ever fills in the add
	 * page or the "Link this device" screen, and the person taps. Screens that lie on top (protect account) stay on top.
	 */
	const KEY_HELD = 'miga.heldInvite';
	/** First-run screen: says that the contact from the link is kept. Also after a reload in between. */
	let inviteHeld = $state(!!platform.appLinks && !!sessionStorage.getItem('miga.heldInvite'));
	function takeAppLink(): void {
		if (appLock.held) {
			appLock.gate(() => takeAppLink());
			return;
		}
		const link = parseAppLink(platform.appLinks?.take());
		if (!link || link.kind === 'open') return;
		if (link.kind === 'to') return openInvitation(link);
		if (link.kind === 'link' && !identity) {
			if (linking) return;
			onboard = 'link';
			codeInput = formatLinkCode(link.code);
			clearNotice();
			return;
		}
		const text = link.kind === 'bad-address' ? t('n_bad_address') : identity ? t('link_have_account') : t('link_fail');
		if (identity) showAddPage('', '', text);
		else showNotice(text, 'long');
	}
	function openInvitation(to: Invitation): void {
		const route = routeInvitation(to.address, identity?.address ?? null, contacts);
		if (route === 'wait-account') {
			// Kept for this run of the app only; restoring a backup reloads the page in between.
			sessionStorage.setItem(KEY_HELD, JSON.stringify([to.address, to.name]));
			inviteHeld = true;
			clearNotice();
			if (!linking) onboard = 'create'; // where the notice about it is
		} else if (route === 'open-chat') {
			clearTheWay();
			openChat(to.address);
		} else if (route === 'own') showAddPage('', '', t('n_own_address'));
		else showAddPage(to.address, to.name, '');
	}
	/** The contact from a link that came before there was an account. */
	function applyHeldInvitation(): void {
		const held = sessionStorage.getItem(KEY_HELD);
		if (!held) return;
		sessionStorage.removeItem(KEY_HELD);
		inviteHeld = false;
		try {
			const [address, name] = JSON.parse(held) as unknown[];
			if (typeof address === 'string' && isAddress(address)) openInvitation({ address, name: cleanName(name) });
		} catch {
			// not ours: nothing to open
		}
	}
	function clearTheWay(): void {
		viewer = null;
		cancelPicked(); // the caption stays in that chat's draft
		scanning = null;
		menuOpen = false;
	}
	function showAddPage(address: string, name: string, text: string): void {
		clearTheWay();
		openNew();
		newAddress = address;
		newName = name;
		if (text) showNotice(text, 'long');
		else clearNotice();
	}
	const quiet: RelayEvents = {
		onStatus() {},
		onReady() {},
		onMessage: () => true,
		onSent() {},
		onError() {}
	};

	onMount(() => {
		let closed = false;
		setPageWriter(false);
		const bootFromDisk = () => {
			// Contacts and chats come from IndexedDB; the UI stays hidden (ready = false) until they are in.
			void loadData().then((data) => {
				if (closed || pageIdle) return;
				contacts = data.contacts;
				chats = data.chats;
				blocked = data.blocked;
				receipts = loadReceipts();
				linkPreviews = loadLinkPreviews();
				typingMode = loadTypingMode();
				pins = data.pins;
				filtered = loadFiltered();
				strict = loadStrict();
				unread = data.unread;
				muted = data.muted;
				tombs = data.tombs;
				hx = data.hx;
				drafts = migrateSessionDraft(loadDrafts());
				restoreSession();
				notifyMode = loadNotifyMode();
				bannerDismissed = loadNotifyBannerDismissed();
				void refreshPermission();
				begin();
				if (storeState() === 'failed') reopenTimer = setInterval(reopen, REOPEN_MS);
			});
		};
		let pageWasActive = false;
		const haltPage = async () => {
			const hadWork = uploads.length > 0 || !!picked;
			const reloadIdle = pageWasActive;
			flushDraftsNow();
			const keepCaption = (peer: string, caption: string, reply: Reply | null) => {
				if (!peer || !caption.trim()) return;
				const prev = drafts[peer]?.text ?? '';
				const text = prev && caption.trim() && !prev.includes(caption) ? `${prev}\n${caption}`.slice(0, MAX_TEXT) : prev || caption;
				drafts = setDraft(drafts, peer, text, reply ?? drafts[peer]?.reply ?? null);
				persistDraftFor(peer);
			};
			for (const item of uploads) keepCaption(item.peer, item.caption, item.reply ?? null);
			if (picked?.peer) keepCaption(picked.peer, pickedCaption, picked.peer === active ? replyTo : (drafts[picked.peer]?.reply ?? null));
			setPageWriter(false);
			cancelUploadsFor();
			cancelPicked();
			try {
				if (active) recorderFor(active)?.cancel?.();
			} catch {
				// no recorder
			}
			auto.engine.stop();
			relay?.close();
			relay = null;
			deviceRelay?.close();
			deviceRelay = null;
			gc = null;
			clearInterval(outboxTimer);
			clearInterval(retryTimer);
			clearInterval(reopenTimer);
			clearInterval(hxTimer);
			clearTimeout(ackTimer);
			await Promise.race([
				Promise.allSettled([flushWrites(), ...pendingIds.values()]),
				new Promise((r) => setTimeout(r, 2000))
			]);
			ready = false;
			pageIdle = true;
			pageGate = false;
			if (hadWork) {
				pageUnsent = true;
				try {
					sessionStorage.setItem('miga.page-unsent', '1');
				} catch {
					// ignore
				}
			}
			if (reloadIdle && !closed) location.reload();
		};
		const activatePage = () => {
			if (closed) return;
			pageWasActive = true;
			setPageWriter(true);
			pageIdle = false;
			pageGate = false;
			bootFromDisk();
		};
		baseTitle = document.title || 'MIGA';
		const stopLock = appLock.start();
		const onVisible = () => {
			visible = pageShown();
			lookAgain();
			if (visible) void refreshPermission();
			if (document.visibilityState === 'hidden') {
				flushDraftsNow();
				flushReads();
			}
		};
		const onPause = () => {
			flushDraftsNow();
			flushReads();
		};
		const onWindowFocus = () => {
			if (pageShown()) { void refreshPermission(); lookAgain(); checkSeen(); }
		};
		onVisible();
		pageLock = createPageLock({
			autoTake: platform.target === 'mobile',
			onActive: activatePage,
			onIdle: haltPage
		});
		try {
			pageUnsent = sessionStorage.getItem('miga.page-unsent') === '1';
			sessionStorage.removeItem('miga.page-unsent');
		} catch {
			pageUnsent = false;
		}
		void pageLock.start();
		document.addEventListener('visibilitychange', onVisible);
		window.addEventListener('miga-pause', onPause);
		window.addEventListener('focus', onWindowFocus);
		const onReports = (event: StorageEvent) => {
			if (!event.key || event.key === 'miga.report-pending') {
				reportStore.load();
				syncPendingReports();
			}
			if (!event.key || event.key === DRAFTS_KEY || event.key === 'miga.identity') {
				syncDraftsFromStorage();
			}
		};
		window.addEventListener('storage', onReports);
		// Do not lose batched acks or unsent drafts when the tab goes away.
		const onHide = () => {
			flushDraftsNow();
			flushAcks();
			flushReads();
		};
		window.addEventListener('pagehide', onHide);
		return () => {
			document.title = baseTitle;
			platform.appLinks?.onArrive(null);
			document.removeEventListener('visibilitychange', onVisible);
			window.removeEventListener('miga-pause', onPause);
			window.removeEventListener('focus', onWindowFocus);
			window.removeEventListener('storage', onReports);
			window.removeEventListener('pagehide', onHide);
			clearTimeout(draftSaveTimer);
			clearTimeout(ackTimer);
			closed = true;
			pageLock?.stop();
			pageLock = null;
			relay?.close();
			deviceRelay?.close();
			clearInterval(outboxTimer);
			clearInterval(retryTimer);
			clearInterval(reopenTimer);
			testRunner.dispose();
			clearTimeout(linkTimer);
			clearInterval(hxTimer);
			clearTimeout(hxFlashTimer);
			stopLock();
		};
	});

	/** The database could not be opened at start: once it can, the page loads again with everything (not over a half-written text). */
	const REOPEN_MS = 30_000;
	let reopenTimer: ReturnType<typeof setInterval> | undefined;
	async function reopen(): Promise<void> {
		if (!restoreOpen && !backupOpen && !auto.engine.busy && !draft && !editing && !uploadData.size && (await storeReadable())) location.reload();
	}

	function begin(): void {
		profile = loadProfile();
		backupInfo = loadBackupInfo();
		deviceLabel = guessDeviceLabel();
		readInvite();
		if (startNotice) showNotice(startNotice, 'long');
		else clearNotice();
		const me = loadIdentity();
		if (me) start(me);
		ready = true;
		platform.appLinks?.onArrive(takeAppLink);
		takeAppLink();
	}

	/** Opens two connections: one as the account, one as this device (for sync between devices). */
	function start(me: Identity): void {
		identity = me;
		seenQueue.load(receipts, me.address);
		testRunner.restore('MIGA', t('nchk_test_later'), openNotificationSettings);
		revalidate(me.address);
		device = loadDevice();
		devices = loadDevices();
		sync = syncKey(me);
		syncPendingReports();
		void initPhotos();

		gc = new GroupsController({
			me,
			send: (to, id, body, silent) => relay?.send(to, id, body, silent) ?? false,
			sendLive: (to, body) => relay?.sendLive(to, body) ?? false,
			ready: () => relay?.isReady ?? false,
			room: () => !!relay && relay.pacer.free(Date.now()) > keepForChats,
			syncAll: (m) => syncAll(m),
			contactOf: (a) => contacts.find((c) => c.address === a),
			isBlocked: (a) => blocked.includes(a),
			strict: () => strict,
			ownName: () => sharedName,
			viewing: (gid) => chatHeldOpen(appLock.held, view === 'chat', active === gid, visible),
			announce: (rec, m, notify) => announceGroup(rec, m, notify),
			invited: () => noteRequest(),
			onGroupPhoto: (gid, att) => void takeGroupPhoto(gid, att),
			onMediaGone: (blobs, full) => scheduleMediaGc(blobs, full)
		});
		void gc.ready.then(
			() => {
				const finishPending = () => {
					if (!pendingSession) return;
					const saved = pendingSession;
					pendingSession = null;
					if (active) return;
					const target = resolveSessionTarget(
						saved,
						chatContacts.map((c) => c.address),
						(gc?.chats ?? []).map((g) => g.state.id)
					);
					if (target) {
						switchChat(target.active);
					}
				};
				if (appLock.held) appLock.gate(finishPending);
				else finishPending();
			},
			() => {
				pendingSession = null;
			}
		);
		const handleWakeTag = (tag: string) => {
			if (appLock.held) {
				appLock.gate(() => handleWakeTag(tag));
				return;
			}
			if (tag === TEST_NOTIFY_TAG) {
				openNotificationSettings();
				return;
			}
			if (tag === 'requests') {
				view = 'requests';
				menuOpen = false;
				return;
			}
			if (tag.startsWith('chat-')) {
				const peer = tag.slice(5);
				if (contacts.some((c) => c.address === peer && !c.request) || gc?.get(peer)) {
					openChat(peer);
				} else if (gc) {
					void gc.ready.then(
						() => {
							if (!gc?.get(peer)) return;
							if (appLock.held) {
								appLock.gate(() => {
									if (gc?.get(peer)) openChat(peer);
								});
							} else {
								openChat(peer);
							}
						},
						() => {}
					);
				}
			}
		};
		platform.watch?.onFallbackTap?.(handleWakeTag);
		void gc.ready.then(
			() => {
				void syncGroupPhotos();
				const pendingTap = platform.watch?.consumePendingTap();
				if (pendingTap) handleWakeTag(pendingTap);
			},
			() => {}
		);

		relay = new RelayClient(relayUrl(), me, {
			onStatus: (s) => {
				status = s;
				if (s === 'online') {
					backOnline.now();
					retryUploads();
				}
			},
			onReady: () => {
				// Unanswered on the old connection counts as not sent: everything goes out again, in order.
				gc?.reconnected();
				retryTrack.clear();
				held.clear();
				reportRetryAt.clear();
				pumpRetries();
				pumpReports(true);
				flushAcks();
				checkSeen();
			},
			onLive: (f) => {
				// Receiving does not depend on my own setting: the sender chooses.
				if (blocked.includes(f.from) || contacts.find((c) => c.address === f.from)?.request) return;
				// Strangers cannot make us decrypt (or store wire state for) anything: only contacts and fellow group members.
				if (!contacts.some((c) => c.address === f.from) && !gc?.engine.knows(f.from)) return;
				const plain = decryptLive(me, f.from, f.body);
				if (!plain) return; // also what an old client does with a `typing` frame
				if (plain.g) return gc?.handleLive(f.from, plain);
				// The relay forwards ephemeral frames concurrently, so two can swap places: the sender's clock decides.
				if (plain.ts < (ephTs.get(f.from) ?? 0)) return;
				ephTs.set(f.from, plain.ts);
				if (plain.typing !== undefined) {
					setTypingIn(f.from, plain.typing);
					if (plain.typing && f.from === active) stickToBottom();
					if (!plain.typing && liveIn?.peer === f.from) liveIn = null;
					return;
				}
				// Live text is only shown in the open chat.
				if (f.from !== active || plain.live === undefined) return;
				clearTimeout(liveInTimer);
				if (!plain.live) {
					liveIn = null;
					setTypingIn(f.from, false);
					return;
				}
				liveIn = { peer: f.from, text: plain.live };
				setTypingIn(f.from, true);
				liveInTimer = setTimeout(() => (liveIn = null), 5000);
				stickToBottom();
			},
			onMessage: (m) => {
				// Blocked: acknowledged (the relay deletes it) and dropped without a trace.
				if (blocked.includes(m.from)) return true;
				// A persistent message always has a relay id; an empty one must never be taken for an ephemeral frame.
				if (!m.id) return true;
				// Being stored right now (a redelivery while the first copy is still on its way to disk).
				const key = m.from + ':' + m.id;
				// A redelivery while the first copy is still being stored follows the first copy's outcome (no early ack).
				const inflight = pendingIds.get(key);
				if (inflight) return inflight;
				const opened = decryptDeferred(me, m.from, m.body, m.id);
				const { plain, replay, downgrade } = opened;
				const contact = contacts.find((c) => c.address === m.from);
				const isContact = !!contact;
				const accepted = isContact && !contact.request;
				const member = !!gc?.engine.knows(m.from);
				// A v0 message that authenticated as the peer's, from a peer that must speak v1 (it lost its state): tell it,
				// rarely, that we speak e1. Never to strangers, message requests or blocked/deleted contacts.
				if (downgrade && (accepted || member)) sendHello(m.from);
				// A replayed v1 envelope of a message we already stored: the sender may be waiting for our receipt, so say it again.
				// Never for a message request: requests get no receipt until accepted.
				if (replay && !contact?.request && chats[m.from]?.some((x) => x.id === m.id && !x.mine)) queueAck(m.from, m.id);
				// Anything we cannot open is acknowledged too, so it does not clog the queue.
				if (!plain) return true;
				// Wire state (replay window, negotiation) is committed only where the frame is admitted, and only once the
				// message itself is on disk: `admitted` is set by each branch below, the commit and the relay acknowledgement
				// follow `flushWrites()`. Strangers' rejected or control frames never leave state behind.
				let admitted = false;
				let resendAfterCommit = false;
				// The delivery receipt to the sender goes out only once the message is durably stored.
				let receiptAfterStore = false;
				// Writes queued after this point belong to (at least) this message; their failure means "not stored".
				const mark = writeMark();
				const run = (): boolean | Promise<boolean> => {
				if (plain.hello) {
					// Capabilities ping from a peer: we now know it speaks e1. What it sent us before it learned that may have been
					// refused, so offer our unreceipted messages to it again (same ids; it de-duplicates).
					if (accepted || member) {
						admitted = true;
						resendAfterCommit = true;
					}
					return true;
				}
				// Live typing is ephemeral; one that still came as a normal message (old relay) is dropped.
				if (plain.live !== undefined || plain.typing !== undefined) return true;
				// Group payloads (`group` / `g`) belong to the GroupEngine (docs/PROTOCOL.md, "Groups (v1)"), never to 1:1 chats.
				if (plain.group || plain.g) {
					// Admitted when the sender is a contact, or became a (pending) member through a valid invite handled just now.
					return (gc?.handle(m.from, plain, m.ts) ?? Promise.resolve()).then(() => {
						admitted = isContact || !!gc?.engine.knows(m.from, true);
						return true;
					});
				}
				// A delete request: only messages that came from this very sender can go.
				if (plain.del) {
					admitted = isContact;
					const items = plain.del.map((id) => ({ id, mine: false }));
					const list = chats[m.from];
					const goneMedia = list ? extractMessageMedia(list.filter((msg) => !msg.mine && plain.del!.includes(msg.id))) : [];
					if (list) {
						setRemaining(m.from, afterDelete(list, unread[m.from] ?? 0, (x) => plain.del!.includes(x.id)));
						if (removeMessages(list, items)) persist(goneMedia);
					}
					dropPins(m.from, items);
					const now = Date.now();
					rememberDeletes(items.map((i) => ({ c: m.from, s: 'm' as const, id: i.id, mine: false, ts: now })));
					return true;
				}
				// An edit: only applied to a message THIS sender wrote (their own chat list, mine: false).
				// Never a bubble, never unread, never a notification, never acknowledged as a message.
				if (plain.edit) {
					admitted = isContact;
					const list = chats[m.from];
					const ts = editTime(plain.ts);
					if (list && applyEdit(list, { ...plain.edit, mine: false, ts })) {
						persist();
						syncAll({ k: 'edit', peer: m.from, id: plain.edit.id, mine: false, text: plain.edit.text, ts });
					}
					return true;
				}
				// A profile photo update from a contact: never a bubble, never unread.
				if (plain.photo) {
					admitted = isContact;
					void takePeerPhoto(m.from, 'att' in plain.photo ? plain.photo.att : null, true);
					return true;
				}
				// Receipts: control messages, never a bubble, never acknowledged themselves.
				if (plain.ack || plain.seen) {
					admitted = isContact;
					if (plain.ack) applyStatus(m.from, plain.ack, 'delivered', true);
					// Symmetric: with read receipts off I do not show anyone else's either.
					if (plain.seen && receipts) applyStatus(m.from, plain.seen, 'read', true);
					return true;
				}
				// Deleted earlier (a re-delivery after "delete for me", or a conversation that was cleared): acknowledged and dropped.
				if (tombFilter(tombs)(m.from, { id: m.id, mine: false, ts: m.ts })) return true;
				reviveContact(m.from, m.ts);
				// Strangers: a valid proof of work (or none, from an old client) lands in Requests; a bad one is only counted.
				const verdict = classify({
					contact: contacts.find((c) => c.address === m.from),
					pow: plain.pow,
					from: m.from,
					me: me.address,
					ts: m.ts,
					strict
				});
				if (verdict === 'filtered') {
					filtered++;
					saveFiltered(filtered);
					return true;
				}
				admitted = true;
				const asRequest = verdict === 'request' || verdict === 'unverified';
				// The real message replaces the live line (control messages such as receipts do not).
				if (liveIn?.peer === m.from) {
					clearTimeout(liveInTimer);
					liveIn = null;
				}
				setTypingIn(m.from, false);
				// A shared name is only a label chosen by the sender; the address stays the identity.
				ensureContact(m.from, plain.name, asRequest ? { unverified: verdict === 'unverified' } : undefined);
				const message: Message = {
					id: m.id,
					mine: false,
					text: plain.text.slice(0, MAX_TEXT),
					ts: m.ts,
					state: 'received',
					...(plain.reply ? { reply: plain.reply } : {}),
					...(plain.att ? { att: plain.att } : {}),
					...(plain.unknown ? { unknown: true as const } : {}),
					...(plain.prev ? { preview: plain.prev } : {})
				};
				// Every online device gets the message from the relay; offline ones get this copy.
				if (addMessages(m.from, [message])) {
					const waiting = contacts.find((c) => c.address === m.from)?.request === true;
					syncAll({ k: 'msg', peer: m.from, message, name: plain.name, ...(waiting ? { req: true } : {}) });
					if (waiting) noteRequest();
					else noteIncoming(m.from, message, true);
				}
				persist();
				// Stored: tell the sender (also for a re-delivery, in case the first ack was lost).
				// A request gets nothing back: no "delivered" until it is accepted (the relay's own ack is enough).
				if (!asRequest) receiptAfterStore = true;
				return true;
				};
				// `run` may throw: that becomes a rejection (not acknowledged) and the pending entry is always cleared.
				const job = Promise.resolve()
					.then(run)
					.then(async (ok) => {
						if (ok && (admitted || receiptAfterStore)) {
							// Stored for good first, then remembered, then acknowledged; a failed write means none of it.
							if (!(await flushWritesOk(mark))) return false;
						}
						if (ok && admitted) {
							opened.commit?.();
							// After the commit: the peer is now known to speak e1, so the resend goes out as v1.
							if (resendAfterCommit) resendUnreceipted(me, m.from);
						}
						if (ok) platform.watch?.markHandled(m.id);
						// Stored: tell the sender (also for a re-delivery, in case the first receipt was lost).
						if (ok && receiptAfterStore) queueAck(m.from, m.id);
						return ok;
					})
					.finally(() => pendingIds.delete(key));
				pendingIds.set(key, job);
				return job;
			},
			onSent: (id) => {
				if (reportStore.owns(id)) {
					reportRetryAt.delete(id);
					const done = reportStore.markSent(id);
					syncPendingReports();
					if (done) {
						sentReportIds = [...sentReportIds.slice(-19), done.id];
						if (!reportCtx) showNotice(t('rep_sent'));
					}
					return;
				}
				if (gc?.engine.owns(id)) return void gc.sent(id);
				retryTrack.delete(id);
				const found = setMessageState(id, 'sent');
				if (!found) return;
				if (held.get(found.peer)?.id === id) {
					held.delete(found.peer);
					pumpMessages(found.peer); // the refused message is through: what waited behind it follows
				}
				syncAll({ k: 'msg', peer: found.peer, message: $state.snapshot(found.message) });
			},
			onError: (code, id) => {
				if (id && reportStore.owns(id)) {
					if (code === 'rate_limited' || code === 'queue_full') {
						reportRetryAt.set(id, Date.now() + HOLD_MS);
					} else {
						reportStore.fail(id);
						syncPendingReports();
					}
					return;
				}
				// An older relay does not know the `unsend` frame and answers bad_frame without an id.
				if (code === 'bad_frame' && !id) return;
				if (code === 'rate_limited' || code === 'queue_full') {
					// Temporary pressure on the relay: the message stays pending and goes out again in its turn.
					showNotice(t('n_relay_busy'), 'long');
					const rest = code === 'queue_full' || !relay?.pacer.refused(Date.now());
					if (!id) return;
					if (gc?.engine.owns(id)) return gc.engine.refused(id, rest);
					retryTrack.delete(id);
					const peer = Object.keys(chats).find((p) => chats[p].some((m) => m.mine && m.id === id));
					if (!peer) return;
					const pending = chats[peer].filter((m) => m.mine && m.state === 'pending');
					holdBack(held, peer, pending, id, Date.now() + (rest ? HOLD_MS : 0));
					return;
				}
				if (id) setMessageState(id, 'failed');
				showNotice(t('n_relay_rejected', { code }), 'long');
			},
			onWatchOk: () => {
				if (erasing || !watchToken) return;
				platform.watch?.configure({ url: relayUrl(), address: me.address, token: watchToken });
			}
		});
		let watchToken = '';
		if (platform.watch) {
			try {
				watchToken = localStorage.getItem('miga.watchToken') ?? '';
			} catch {
				// Storage may be blocked; ephemeral session token still registers.
			}
			if (!/^[0-9a-f]{64}$/.test(watchToken)) {
				watchToken = randomId() + randomId();
				try {
					localStorage.setItem('miga.watchToken', watchToken);
				} catch {
					// Best-effort persistence.
				}
			}
			relay.setWatchToken(watchToken);
		}
		relay.connect();

		deviceRelay = new RelayClient(relayUrl(), device, {
			...quiet,
			onReady: () => hxRequest(),
			onMessage: onSyncMessage
		});
		deviceRelay.connect();
		outboxTimer = setInterval(pumpOutbox, OUTBOX_MS);
		retryTimer = setInterval(pumpRetries, 1000);
		hxTimer = setInterval(hxTick, 5000);
		applyInvite();
		if (platform.appLinks) applyHeldInvitation();

		// A code left open by an earlier visit can no longer be shown; delete its bundle now.
		const leftover = loadOpenLink();
		if (leftover) {
			linkMailbox = identityFromSecret(hexToBytes(leftover));
			endLink('');
		}
	}

	// ── Sync between the user's own devices ─────────────────────────────────────────────

	function pumpOutbox(): void {
		const next = outbox[0];
		if (next && deviceRelay?.send(next.to, next.id, next.body, true)) outbox.shift();
	}

	function syncSend(to: string, message: SyncMessage): void {
		if (!device || !sync) return;
		outbox.push({ to, id: randomId(), body: seal(sync, voiceSync(message), device.address + to) });
	}

	function syncAll(message: SyncMessage): void {
		for (const other of devices) syncSend(other.address, message);
	}

	/** A message from another device of this account. Only holders of the account key can make one. */
	function onSyncMessage(m: Incoming): boolean {
		if (!device || !sync) return false;
		const message = open<SyncMessage>(sync, m.body, m.from + device.address);
		if (!message) return true;

		switch (message.k) {
			case 'hello': {
				if (!devices.some((d) => d.address === m.from)) {
					devices.push(...cleanDevices([{ address: m.from, label: message.label }]));
					saveDevices($state.snapshot(devices));
				}
				// Only the device that showed the code sends the snapshot, so it arrives once.
				if (message.sponsor === device.address) {
					if (link) endLink(t('dev_linked'));
					pushSnapshot(m.from);
				}
				break;
			}
			case 'state': {
				if (message.profile) {
					profile = cleanProfile(message.profile);
					saveProfile($state.snapshot(profile));
				}
				for (const raw of message.contacts ?? []) {
					const contact = cleanContact(raw);
					if (!contact || contact.address === identity?.address) continue;
					// Deleted on another device after this was sent: stays deleted. Added again later: comes back.
					if (contactTombTs(tombs, contact.address) >= m.ts) continue;
					reviveContact(contact.address, m.ts);
					const known = contacts.find((c) => c.address === contact.address);
					// A synced verification counts only if it matches the number this device computes.
					const verified =
						identity && contact.verified === safetyNumber(identity.address, contact.address)
							? contact.verified
							: undefined;
					if (known) {
						Object.assign(known, { name: contact.name, custom: contact.custom, hidePhoto: contact.hidePhoto });
						if (verified) Object.assign(known, { verified, keyChanged: undefined });
						else delete known.verified;
					} else contacts.push({ ...contact, verified });
				}
				if (message.blocked !== undefined) {
					const prevBlocked = new Set(blocked);
					blocked = cleanBlocked(message.blocked, identity?.address);
					for (const b of blocked) {
						if (!prevBlocked.has(b)) {
							clearDraftFor(b);
							cancelUploadsFor(b);
						}
					}
					saveBlocked($state.snapshot(blocked));
				}
				if (message.muted !== undefined) {
					muted = cleanBlocked(message.muted, identity?.address);
					saveMuted($state.snapshot(muted));
				}
				if (message.pins !== undefined) {
					pins = cleanPinState(message.pins);
					savePins($state.snapshot(pins));
				}
				for (const other of cleanDevices(message.devices)) {
					if (other.address !== device.address && !devices.some((d) => d.address === other.address)) {
						devices.push(other);
					}
				}
				saveDevices($state.snapshot(devices));
				persist();
				break;
			}
			case 'history': {
				const deleted = tombFilter(tombs);
				for (const [peer, list] of Object.entries(message.chats ?? {})) {
					if (!isAddress(peer) || !Array.isArray(list)) continue;
					const clean = list
						.map((x) => cleanMessage(x, MAX_TEXT))
						.filter((x): x is Message => x !== null && !deleted(peer, x));
					if (!clean.length) continue;
					ensureContact(peer);
					addMessages(peer, clean);
				}
				persist();
				break;
			}
			case 'grp':
			case 'gmsg':
			case 'gdel':
			case 'gedit':
			case 'gphoto':
				void gc?.applySync(message);
				break;
			case 'hxq': {
				if (!ID_RE.test(message.sid ?? '') || !ID_RE.test(message.q ?? '')) break;
				const after = message.after === null ? null : cleanCursor(message.after);
				if (message.after !== null && !after) break;
				// A fresh copy starts with what was deleted, so nothing deleted is sent as history.
				if (after === null) {
					for (let i = 0; i < tombs.length; i += 100) {
						syncSend(m.from, { k: 'tomb', items: tombs.slice(i, i + 100) });
					}
				}
				const snap = $state.snapshot(chats);
				const page = historyPage(snap, after);
				syncSend(m.from, { k: 'hx', sid: message.sid, q: message.q, chats: page.chats, next: page.next, total: countMessages(snap) });
				break;
			}
			case 'hx': {
				if (!hx || message.sid !== hx.sid || !hxPending || message.q !== hxPending.q) break;
				hxPending = null;
				hxTry = 0;
				const deleted = tombFilter(tombs);
				let seen = 0;
				for (const [peer, list] of Object.entries(message.chats ?? {})) {
					if (!isAddress(peer) || !Array.isArray(list)) continue;
					seen += list.length;
					const clean = list
						.map((x) => cleanMessage(x, MAX_TEXT))
						.filter((x): x is Message => x !== null && !deleted(peer, x))
						// Old incoming messages are already read somewhere: no receipts, no unread, no notification.
						.map((x) => (x.mine ? x : { ...x, seen: true }));
					if (!clean.length) continue;
					ensureContact(peer);
					addMessages(peer, clean);
				}
				const next = message.next === null ? null : cleanCursor(message.next);
				persist();
				if (message.next === null || !next) {
					hx = null;
					saveHx(null);
					hxFlash = true;
					clearTimeout(hxFlashTimer);
					hxFlashTimer = setTimeout(() => (hxFlash = false), 4000);
				} else {
					hx = { ...hx, cursor: next, done: hx.done + seen, total: Math.max(Number(message.total) || 0, hx.total) };
					saveHx($state.snapshot(hx));
					hxRequest();
				}
				break;
			}
			case 'tomb': {
				applyRemoteTombs(message.items);
				break;
			}
			case 'accept': {
				const waiting = isAddress(message.peer) ? contacts.find((c) => c.address === message.peer) : undefined;
				if (waiting?.request) {
					delete waiting.request;
					delete waiting.unverified;
					persist();
				}
				break;
			}
			case 'read':
			case 'gread': {
				const group = message.k === 'gread';
				const peer = group ? message.gid : message.peer;
				const upTo = cleanReadTime(message.upTo);
				if (!upTo || (group ? !isGid(peer) : !isAddress(peer)) || !isPageWriter()) break;
				linkedReads.set(peer, Math.max(linkedReads.get(peer) ?? 0, upTo));
				applyLinkedReads();
				break;
			}
			case 'msg': {
				const clean = cleanMessage(message.message, MAX_TEXT);
				if (!clean || !isAddress(message.peer)) break;
				if (tombFilter(tombs)(message.peer, clean)) break;
				reviveContact(message.peer, clean.ts);
				ensureContact(message.peer, clean.mine ? undefined : message.name, message.req === true && !clean.mine ? {} : undefined);
				// A copy from another device (it was offline when this arrived): counted, never notified.
				if (addMessages(message.peer, [clean]) && !clean.mine && !contacts.find((c) => c.address === message.peer)?.request) {
					noteIncoming(message.peer, clean, false);
				}
				persist();
				break;
			}
			case 'del': {
				if (!isAddress(message.peer)) break;
				// Older devices send `del`: remembered like a tombstone.
				const items = cleanDeleteItems(message.items);
				applyRemoteTombs(items.map((i) => ({ c: message.peer, s: 'm' as const, id: i.id, mine: i.mine, ts: m.ts })));
				break;
			}
			case 'edit': {
				if (!isAddress(message.peer) || typeof message.mine !== 'boolean') break;
				const list = chats[message.peer];
				if (list && applyEdit(list, { id: message.id, mine: message.mine, text: message.text, ts: message.ts })) persist();
				break;
			}
			case 'st': {
				if (!isAddress(message.peer) || (message.d !== 'delivered' && message.d !== 'read')) break;
				if (message.d === 'read' && !receipts) break;
				applyStatus(message.peer, cleanIds(message.ids), message.d, false);
				break;
			}
			case 'photo': {
				const att = message.att ? cleanAtt(message.att) : null;
				if (message.peer !== undefined) {
					if (isAddress(message.peer)) void takePeerPhoto(message.peer, att, false);
				} else if (!att) {
					ownPhoto = null;
					setOwnUrl(null);
					void clearOwnPhoto();
				} else if (ownPhoto?.hash !== att.hash) {
					void fetchMedia(att)
						.then(async (blob) => {
							ownPhoto = { blob, hash: att.hash, att, attTs: m.ts };
							setOwnUrl(blob);
							await saveOwnPhoto({ blob, hash: att.hash, att, attTs: m.ts });
							void deleteMedia([att.blob]);
						})
						.catch(() => {});
				}
				break;
			}
			case 'receipts': {
				receipts = message.on === true;
				saveReceipts(receipts);
				if (receipts) checkSeen();
				else seenQueue.clear();
				break;
			}
			case 'bye': {
				if (message.address === device.address) {
					erasing = true;
					cancelUploadsFor();
					clearTimeout(draftSaveTimer);
					draftSaveTimer = undefined;
					relay?.setWatchToken(null);
					platform.watch?.clear();
					platform.clearSaveCache?.();
					try {
						localStorage.removeItem('miga.watchToken');
						localStorage.removeItem(SESSION_KEY);
						localStorage.removeItem(DRAFTS_KEY);
						seenQueue.clear();
					} catch {}
					// Another device removed this one: leave no trace here. The short delay lets the
					// acknowledgement reach the relay, so the notice is not kept there.
					void finishErase(300);
					return true;
				}
				devices = devices.filter((d) => d.address !== message.address);
				saveDevices($state.snapshot(devices));
				break;
			}
		}
		return true;
	}

	/** Brings a newly linked device up to date: profile, contacts, device list, recent history. */
	function pushSnapshot(to: string): void {
		if (!device) return;
		const all = $state.snapshot(contacts);
		const everyone: Device[] = [
			{ address: device.address, label: deviceLabel, added: Date.now() },
			...$state.snapshot(devices).filter((d) => d.address !== to)
		];
		syncSend(to, { k: 'state', profile: $state.snapshot(profile), devices: everyone });
		syncSend(to, { k: 'state', blocked: $state.snapshot(blocked) });
		syncSend(to, { k: 'state', muted: $state.snapshot(muted) });
		syncSend(to, { k: 'state', pins: $state.snapshot(pins) });
		syncSend(to, { k: 'receipts', on: receipts });
		if (ownPhoto?.att) syncSend(to, { k: 'photo', att: { ...ownPhoto.att, del: undefined } });
		for (const c of all) {
			void loadPeerPhoto(c.address).then((p) => p?.att && syncSend(to, { k: 'photo', peer: c.address, att: p.att }));
		}
		for (let i = 0; i < all.length; i += 50) {
			syncSend(to, { k: 'state', contacts: all.slice(i, i + 50).map(wireContact) });
		}
		// Groups: records first, then their messages (the sync kinds are idempotent).
		void gc?.snapshot().then((items) => items.forEach((m) => syncSend(to, m)));
		// The history itself is pulled page by page by the new device (see 'hxq'), so it can resume.
	}

	// ── Full history transfer (new device side) and tombstones ──────────────────────────

	const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

	/** Asks a device for the next page of history. One request is open at a time. */
	function hxRequest(): void {
		if (!hx || !device || !sync) return;
		const others = [hx.from, ...devices.map((d) => d.address).filter((a) => a !== hx!.from)];
		// Silent for three tries: the next device is asked (the first one may be gone).
		const to = others[Math.floor(hxTry / 3) % others.length];
		hxPending = { q: randomId(), at: Date.now() };
		syncSend(to, { k: 'hxq', sid: hx.sid, q: hxPending.q, after: hx.cursor });
	}

	function hxTick(): void {
		if (!hx) return;
		if (!hxPending) return hxRequest();
		if (Date.now() - hxPending.at > HX_RETRY_MS) {
			hxTry++;
			hxRequest();
		}
	}

	/** Copies all history again from another device (merge only: nothing deleted comes back). */
	function copyHistoryFrom(address: string): void {
		if (hx) return;
		hx = { sid: randomId(), from: address, cursor: null, done: 0, total: 0 };
		saveHx($state.snapshot(hx));
		hxTry = 0;
		hxRequest();
	}

	/** Records deletes made here and tells the other devices. */
	function rememberDeletes(items: Tomb[]): void {
		const added = addTombs(tombs, items);
		if (!added.length) return;
		saveTombs([...tombs]);
		for (let i = 0; i < added.length; i += 100) syncAll({ k: 'tomb', items: added.slice(i, i + 100) });
	}

	/** Deletes announced by another device: remembered and applied here. */
	function applyRemoteTombs(raw: unknown): void {
		const added = addTombs(tombs, cleanTombs(raw));
		if (!added.length) return;
		saveTombs([...tombs]);
		for (const t of added) {
			if (t.s === 'm' && t.id) dropPins(t.c, [{ id: t.id, mine: t.mine === true }]);
			else if (pins.m[t.c]) {
				delete pins.m[t.c];
				savePins($state.snapshot(pins));
			}
		}
		const beforeBlobs = new Set<string>();
		for (const t of added) {
			const list = chats[t.c];
			if (!list) continue;
			if (t.s === 'm' && t.id) {
				for (const id of extractMessageMedia(list.filter((m) => m.id === t.id && m.mine === (t.mine === true)))) beforeBlobs.add(id);
			} else {
				for (const id of extractMessageMedia(list)) beforeBlobs.add(id);
			}
		}
		const deleted = tombFilter(added);
		for (const peer of new Set(added.map((t) => t.c))) {
			setRemaining(peer, afterDelete(chats[peer] ?? [], unread[peer] ?? 0, (m) => deleted(peer, m)));
		}
		const result = applyTombs(added, chats, contacts);
		for (const t of added) if (t.s !== 'm') { clearUnread(t.c); clearDraftFor(t.c); cancelUploadsFor(t.c); }
		if (active && result.goneContacts.includes(active)) switchChat(null);
		persist(beforeBlobs);
	}

	/** A contact that was deleted comes back when it is added again or writes after the delete. */
	function reviveContact(address: string, ts: number): void {
		const at = contactTombTs(tombs, address);
		if (at && ts > at && clearContactTomb(tombs, address)) saveTombs([...tombs]);
	}

	// ── Adding a device (shown on a device that already has the account) ───────────────

	async function addDevice(): Promise<void> {
		if (!identity || !device) return;
		if (status !== 'online') {
			linkNotice = t('link_no_relay');
			return;
		}
		const code = newLinkCode();
		const expires = Date.now() + LINK_TTL_MS;
		link = { code };
		linkNotice = '';
		const { identity: mailbox, key } = await deriveLink(code);
		if (link?.code !== code) return; // cancelled while the key was being derived

		linkMailbox = mailbox;
		saveOpenLink(bytesToHex(mailbox.secret));
		const bundle: LinkBundle = {
			k: 'link',
			secret: bytesToHex(identity.secret),
			sponsor: device.address,
			exp: expires,
			profile: $state.snapshot(profile),
			devices: [
				{ address: device.address, label: deviceLabel, added: Date.now() },
				...$state.snapshot(devices)
			]
		};
		// The bundle waits on the relay under an address only the code can derive.
		outbox.push({ to: mailbox.address, id: randomId(), body: seal(key, bundle) });
		linkTimer = setTimeout(() => endLink(t('dev_expired')), LINK_TTL_MS);
	}

	/** Closes the code and makes sure no copy of the bundle is left waiting on the relay. */
	function endLink(message: string): void {
		clearTimeout(linkTimer);
		if (linkMailbox) {
			const sweeper = new RelayClient(relayUrl(), linkMailbox, quiet);
			sweeper.connect();
			setTimeout(() => sweeper.close(), 8000);
		}
		linkMailbox = null;
		saveOpenLink(null);
		link = null;
		linkNotice = message;
	}

	async function removeDevice(address: string): Promise<void> {
		if (!(await ask({ body: t('q_dev_remove'), confirm: t('dev_remove'), danger: true }))) return;
		// The removed device is told too: it erases itself the next time it connects.
		syncAll({ k: 'bye', address });
		linkNotice = '';
		devices = devices.filter((d) => d.address !== address);
		saveDevices($state.snapshot(devices));
	}

	const ERASE_DISABLE_MS = 2500;
	const ERASE_FAIL_RELOAD_MS = 1200;

	async function finishErase(delayMs: number): Promise<void> {
		if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([
				auto.engine.disable(ERASE_DISABLE_MS).catch(() => {}),
				new Promise<void>((r) => {
					timer = setTimeout(r, ERASE_DISABLE_MS);
				})
			]);
		} finally {
			clearTimeout(timer);
		}
		try {
			await eraseAll();
			location.reload();
		} catch {
			showNotice(t('erase_failed'), 'long');
			setTimeout(() => location.reload(), ERASE_FAIL_RELOAD_MS);
		}
	}

	async function eraseThisDevice(fromLock = false): Promise<void> {
		if (!isPageWriter()) {
			await pageLock?.takeOver();
			if (!isPageWriter()) return;
		}
		if (fromLock) {
			if (!(await ask({ title: t('set_erase'), body: t('q_erase'), confirm: t('erase'), danger: true }))) return;
		} else if (needsBackup) {
			// The only copy of the key is on this device: offer the backup before anything is lost.
			const choice = await askChoice({ title: t('erase_nb_title'), body: `${t('erase_nb_body')}\n\n${t('q_erase')}`, confirm: t('erase_nb_anyway'), alt: t('erase_nb_backup'), danger: true });
			if (choice === 'alt') backupOpen = true;
			if (choice !== 'confirm') return;
		} else if (!(await ask({ title: t('set_erase'), body: t('q_erase'), confirm: t('erase'), danger: true }))) return;
		if (linkMailbox) endLink('');
		if (device && sync) {
			for (const other of devices) {
				const body = seal(sync, { k: 'bye', address: device.address }, device.address + other.address);
				deviceRelay?.send(other.address, randomId(), body);
			}
		}
		erasing = true;
		cancelUploadsFor();
		clearTimeout(draftSaveTimer);
		draftSaveTimer = undefined;
		reportStore.clearPending();
		syncPendingReports();
		relay?.setWatchToken(null);
		platform.watch?.clear();
		platform.clearSaveCache?.();
		try {
			localStorage.removeItem('miga.watchToken');
			localStorage.removeItem(SESSION_KEY);
			localStorage.removeItem(DRAFTS_KEY);
			seenQueue.clear();
		} catch {}
		// Give the goodbye a moment to leave before the keys are gone.
		void finishErase(400);
	}

	// ── First run ───────────────────────────────────────────────────────────────────────

	function createAddress(event: SubmitEvent): void {
		event.preventDefault();
		if (!agreed) return;
		saveProfile($state.snapshot(profile));
		clearNotice();
		start(createIdentity(prepared ?? undefined));
		prepared = null;
	}

	/** On the new device: fetch the bundle that the code points to and adopt the account. */
	async function linkThisDevice(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!agreed) return showNotice(t('ob_agree_first'), 'long');
		const code = normalizeLinkCode(codeInput);
		if (!code) {
			showNotice(t('link_fail'), 'long');
			return;
		}
		linking = true;
		clearNotice();
		const { identity: mailbox, key } = await deriveLink(code);
		let done = false;
		let connected = false;

		const client = new RelayClient(relayUrl(), mailbox, {
			...quiet,
			onReady: () => (connected = true),
			onMessage: (m) => {
				if (done) return false;
				const bundle = open<LinkBundle>(key, m.body);
				const valid =
					bundle?.k === 'link' &&
					typeof bundle.secret === 'string' &&
					/^[0-9a-f]{64}$/.test(bundle.secret) &&
					typeof bundle.sponsor === 'string' &&
					Number(bundle.exp) > Date.now();
				// Stale or foreign content is acknowledged so it is deleted from the relay.
				if (!bundle || !valid) return true;

				done = true;
				const me = identityFromSecret(hexToBytes(bundle.secret));
				saveIdentity(me);
				seenQueue.clear();
				profile = cleanProfile(bundle.profile);
				saveProfile($state.snapshot(profile));
				const mine = loadDevice();
				saveDevices(cleanDevices(bundle.devices).filter((d) => d.address !== mine.address));
				// Runs after the acknowledgement has been written to the socket.
				setTimeout(() => {
					client.close();
					linking = false;
					codeInput = '';
					start(me);
					syncAll({ k: 'hello', label: deviceLabel, sponsor: bundle.sponsor });
					if (isAddress(bundle.sponsor)) {
						// The history is copied from the device that showed the code, page by page.
						hx = { sid: randomId(), from: bundle.sponsor, cursor: null, done: 0, total: 0 };
						saveHx($state.snapshot(hx));
						hxTry = 0;
						hxRequest();
					}
				}, 0);
				return true;
			}
		});
		client.connect();
		// Linking only works through the relay: say so plainly when there is no connection to it.
		setTimeout(() => {
			if (done || connected) return;
			done = true;
			client.close();
			linking = false;
			showNotice(t('link_no_relay'), 'long');
		}, LINK_CONNECT_MS);
		setTimeout(() => {
			if (done) return;
			done = true;
			client.close();
			linking = false;
			showNotice(t('link_fail'), 'long');
		}, LINK_WAIT_MS);
	}

	// ── Chats ───────────────────────────────────────────────────────────────────────────

	onDestroy(cancelOpenPin);

	let stopOpenPin: (() => void) | null = null;
	let suppressAutoScroll = false;
	let pinnedChatKey = '';

	function cancelOpenPin(): void {
		stopOpenPin?.();
		stopOpenPin = null;
	}

	let lineIds = $state.raw<string[]>([]);
	let positioned = false;
	let previousTail = '';
	const away = createAway(() => pageShown() && inFront());
	let returns = $state(0);
	/** Back after messages arrived unseen: the same path as opening the chat. */
	function lookAgain(): void {
		const step = away.back(belowCount, !farFromBottom);
		if (step === 'end') jumpToLatest();
		if (step === 'line') openAgain();
	}
	/** Opens the chat on screen once more, at its unread line. */
	function openAgain(): void {
		// Drawn here, outside an effect, so the line is in the page before it is scrolled to.
		drawFromLine();
		pinnedChatKey = '';
		returns++;
	}
	const openKey = $derived(pageLive && view === 'chat' && active && (!activeGroup || gc?.loadedGid === active) ? active : '');
	const belowCount = $derived(active ? (activeGroup ? gc?.unread[active]?.n : unread[active]) ?? 0 : 0);

	$effect(() => {
		const el = scroller;
		const key = openKey;
		const tail = fullList.at(-1);
		const id = tail ? itemKey(tail) : '';
		void returns;
		if (!key || !el) {
			away.reset();
			pinnedChatKey = '';
			cancelOpenPin();
			return;
		}
		const first = pinnedChatKey !== key;
		const changed = previousTail !== id;
		pinnedChatKey = key;
		previousTail = id;
		untrack(() => {
			if (suppressAutoScroll) return;
			const valid = () => scroller === el && openKey === key && !suppressAutoScroll;
			if (first) {
				away.reset();
				positioned = true;
				stopOpenPin = holdOpening(el, valid, updateReading);
			} else if (changed && !farFromBottom) {
				// Only a view at the end follows; a reader further up keeps the place, also when away.
				cancelOpenPin();
				if (away.follow()) el.scrollTop = el.scrollHeight;
			}
			void tick().then(() => { if (valid()) updateReading(); });
		});
	});

	function sentHere(peer: string) {
		if (!pageLive || peer !== active) return;
		cancelOpenPin();
		lineIds = [];
		void tick().then(() => { if (openKey === peer) jumpToLatest(); });
	}

	// ── Receipts ────────────────────────────────────────────────────────────────────────

	const RANK = { delivered: 1, read: 2 } as const;

	/** Marks my messages as delivered/read. Never goes backwards. Forwards changes to my other devices. */
	function applyStatus(peer: string, ids: string[], d: 'delivered' | 'read', forward: boolean): void {
		const list = chats[peer];
		if (!list) return;
		const wanted = new Set(ids);
		const changed: string[] = [];
		for (const m of list) {
			if (!m.mine || !wanted.has(m.id)) continue;
			if ((m.delivery ? RANK[m.delivery] : 0) >= RANK[d]) continue;
			m.delivery = d;
			if (m.state === 'pending') m.state = 'sent';
			changed.push(m.id);
		}
		if (!changed.length) return;
		persist();
		if (forward) syncAll({ k: 'st', peer, ids: changed, d });
	}

	function queueAck(peer: string, id: string): void {
		let set = ackQueue.get(peer);
		if (!set) ackQueue.set(peer, (set = new Set()));
		set.add(id);
		clearTimeout(ackTimer);
		ackTimer = setTimeout(flushAcks, ACK_MS);
	}

	/** Sends the batched delivery acks. What cannot be sent now (offline) stays queued for onReady. */
	function flushAcks(): void {
		clearTimeout(ackTimer);
		if (!identity || !relay) return;
		for (const [peer, set] of ackQueue) {
			const all = [...set];
			for (let i = 0; i < all.length; i += MAX_DELETE) {
				const chunk = all.slice(i, i + MAX_DELETE);
				if (!sendReceipt(peer, (mid) => encryptReceipt(identity!, peer, mid, 'ack', chunk))) return;
				for (const id of chunk) set.delete(id);
			}
			if (!set.size) ackQueue.delete(peer);
		}
	}

	let farFromBottom = $state(false);
	// Draw one page, or enough to include the opening line and its context.
	let shownCount = $state(PAGE);
	/** Newest rows not drawn yet: a long backlog is appended while it is read. */
	let later = $state(0);
	let shownFor = '';
	let shownLen = 0;
	const fullList = $derived<(Message | GroupMessage)[]>(activeGroup ? gTimeline : activeMessages);
	function drawFromLine(): void {
		positioned = false;
		cancelOpenPin();
		const start = opening(fullList, openKey ? belowCount : 0);
		shownCount = start.count;
		later = start.later;
		lineIds = start.ids;
		shownLen = fullList.length;
	}
	$effect.pre(() => {
		const key = openKey;
		const len = fullList.length;
		untrack(() => {
			if (key !== shownFor) {
				shownFor = key;
				drawFromLine();
			} else if (later || ((farFromBottom || lineIds.length) && len > shownLen)) {
				if (later) later = hiddenAfter(fullList, shownLast, later);
				shownCount = grownCount(fullList, shownFirst, shownCount);
			}
			shownLen = len;
		});
	});

	const shownMessages = $derived(drawn(activeMessages, shownCount, later));
	const shownTimeline = $derived(drawn(gTimeline, shownCount, later));
	// The first and last drawn message, as they were before the list changes again.
	let shownFirst = '';
	let shownLast = '';
	$effect(() => {
		const rows = activeGroup ? shownTimeline : shownMessages;
		shownFirst = rows.length ? itemKey(rows[0]) : '';
		shownLast = rows.length ? itemKey(rows[rows.length - 1]) : '';
	});
	// Albums take one row; `*Albums` holds their photos by the key of that row.
	const chatView = $derived(albumRows(shownMessages));
	const groupView = $derived(albumRows(shownTimeline));
	const line = $derived(activeGroup ? lineKey(lineIds, groupView) : lineKey(lineIds, chatView));
	const reached = $derived(readIndex<Message | GroupMessage>(fullList, untrack(() => belowCount),
		activeGroup ? groupView.albums : chatView.albums));
	const albumOf = <T extends Message | GroupMessage>(albums: Map<string, T[]>, m: T): T[] => [...albums.values()].find((a) => a.some((x) => itemKey(x) === itemKey(m))) ?? [m];
	/** An album shows one caption: an edit of any of its photos means that one. */
	const captionOf = <T extends Message | GroupMessage>(albums: Map<string, T[]>, m: T): T => albumOf(albums, m).find((x) => x.text) ?? m;
	let growing = false;
	async function showOlder(): Promise<void> {
		const el = scroller;
		if (growing || !el || shownCount >= fullList.length) return;
		growing = true;
		const height = el.scrollHeight;
		const top = el.scrollTop;
		quietAppear(400);
		shownCount += PAGE;
		await tick();
		// Keep the same message under the reader's eyes (browsers with scroll anchoring already did).
		const want = top + (el.scrollHeight - height);
		if (pageLive && el === scroller && Math.abs(el.scrollTop - want) > 2) el.scrollTop = want;
		growing = false;
	}
	/** The drawn bubble of a message; draws the older part of the chat first when it is not there yet. */
	async function bubbleOf(key: string): Promise<HTMLElement | undefined> {
		const list = fullList;
		const at = list.findIndex((m) => (m.mine ? 'm' : 't') + m.id === key);
		if (at >= list.length - later && at >= 0) {
			quietAppear(600);
			later = Math.max(0, list.length - at - PAGE);
			await tick();
		} else if (at >= 0 && at < list.length - shownCount) {
			quietAppear(600);
			shownCount = list.length - at + 20;
			await tick();
		}
		return Array.from(scroller?.children ?? []).find((el) => (el as HTMLElement).dataset.key === key || el.querySelector(`[data-photo="${key}"]`)) as HTMLElement | undefined;
	}

	function updateReading() {
		if (!openKey || !scroller || !positioned || suppressAutoScroll) return;
		farFromBottom = later > 0 || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 2;
		checkSeen();
	}

	function onMessagesScroll(): void {
		updateReading();
		const el = scroller;
		if (later && el && el.scrollHeight - el.scrollTop - el.clientHeight < 1000 && !suppressAutoScroll) later = Math.max(0, later - PAGE);
		if (openKey && positioned && scroller && scroller.scrollTop < 70 && !suppressAutoScroll) void showOlder();
	}
	function jumpToLatest(): void {
		if (!openKey || !scroller) return;
		cancelOpenPin();
		if (later) {
			// The rows in between are not drawn: start again from the end.
			shownCount = PAGE;
			later = 0;
			lineIds = [];
			void tick().then(jumpToLatest);
			return;
		}
		scroller.scrollTop = scroller.scrollHeight;
		updateReading();
	}
	$effect.pre(() => {
		void active;
		farFromBottom = false;
		infoFor = null;
		gSettingsOpen = false;
	});

	function setRemaining(peer: string, n: number) {
		if (!isPageWriter() || (unread[peer] ?? 0) === n) return;
		if (n) unread[peer] = n;
		else delete unread[peer];
		saveUnread($state.snapshot(unread));
	}

	const linkedReads = new Map<string, number>();
	function applyLinkedReads() {
		if (!pageLive || !ready || !isPageWriter()) return;
		for (const [peer, upTo] of linkedReads) {
			if (isGid(peer)) {
				if (!gc?.loaded) continue;
				gc.advance(peer, upTo);
				if (!gc.unread[peer]?.n) platform.notifier.close('chat-' + peer);
			} else {
				const n = afterDelete(chats[peer] ?? [], unread[peer] ?? 0, (m) => m.ts <= upTo);
				setRemaining(peer, n);
				if (!n) platform.notifier.close('chat-' + peer);
			}
			linkedReads.delete(peer);
		}
	}

	const readSync = createReadSync((peer, group, upTo) => {
		if (!deviceRelay?.isReady && devices.length) return false;
		syncAll(group ? { k: 'gread', gid: peer, upTo } : { k: 'read', peer, upTo });
		return true;
	});
	onDestroy(readSync.stop);
	/** The page is left: what was read goes out now, not a second from now. */
	function flushReads(): void {
		readSync.flush();
		pumpOutbox();
	}
	const seenQueue = createSeenQueue();
	function flushSeen() {
		if (!pageLive || !isPageWriter() || !pageShown() || !inFront() || !identity) return;
		for (const [peer, all] of seenQueue.entries()) {
			if (!receipts || blocked.includes(peer)) {
				seenQueue.drop(peer);
				continue;
			}
			for (let i = 0; i < all.length; i += MAX_DELETE) {
				const chunk = all.slice(i, i + MAX_DELETE);
				if (!sendReceipt(peer, (mid) => encryptReceipt(identity!, peer, mid, 'seen', chunk))) return;
				seenQueue.done(peer, chunk);
			}
		}
	}

	function checkSeen(): void {
		const peer = openKey;
		if (!peer || !ready || !isPageWriter() || !visible || !pageShown() || !inFront() ||
			!positioned || suppressAutoScroll || !scroller?.clientHeight || !belowCount) return;
		const messages = reached(lowestVisible(scroller), belowCount);
		const upTo = reachedTime(messages);
		if (!upTo) return;
		if (activeGroup) {
			gc?.advance(peer, upTo, messages.map((m) => m.id));
			readSync.note(peer, true, upTo);
		} else {
			setRemaining(peer, belowCount - messages.length);
			readSync.note(peer, false, upTo);
			if (receipts && !blocked.includes(peer)) {
				seenQueue.add(peer, messages.map((m) => m.id));
				flushSeen();
			}
		}
	}

	$effect(() => {
		void gc?.loaded;
		void pageLive;
		void ready;
		untrack(applyLinkedReads);
		if (!openKey || !visible || !pageShown()) return;
		platform.notifier.close('chat-' + openKey);
		void tick().then(checkSeen);
	});

	function setTypingChoice(mode: TypingMode): void {
		typingMode = mode;
		saveTypingMode(mode);
	}

	// ── Live typing (sender side) ───────────────────────────────────────────────────────
	let livePeer: string | null = null;
	let liveLast = '';
	let liveLatest = '';
	let liveTimer: ReturnType<typeof setTimeout> | undefined;

	function liveFlush(): void {
		liveTimer = undefined;
		if (!livePeer || !identity || liveLatest === liveLast) return;
		if (relay?.sendLive(livePeer, encryptLive(identity, livePeer, liveLatest))) liveLast = liveLatest;
	}

	/** peer = null: nothing may be sent right now (setting off, no focus, other chat ...). */
	function liveUpdate(peer: string | null, text: string): void {
		if (livePeer && livePeer !== peer) {
			// Chat switch, blur or setting off: clear what the other side still sees.
			clearTimeout(liveTimer);
			liveTimer = undefined;
			if (liveLast && identity) relay?.sendLive(livePeer, encryptLive(identity, livePeer, ''));
			liveLast = '';
		}
		livePeer = peer;
		if (!peer) return;
		liveLatest = text;
		if (!text) {
			clearTimeout(liveTimer);
			liveTimer = undefined;
			if (liveLast) liveFlush();
		} else if (text !== liveLast && liveTimer === undefined) {
			liveTimer = setTimeout(liveFlush, 300); // throttled, trailing edge
		}
	}

	// Typing indicator (sender side): a tiny `typing` frame, at most every 3 s, plus a stop frame.
	let typingState: TypingState = TYPING_IDLE;
	let gTypingState: TypingState = TYPING_IDLE;
	function stopTypingNow(): void {
		liveUpdate(null, '');
		const step = typingStep(typingState, null, false, Date.now());
		typingState = step.state;
		for (const f of step.frames) if (identity) relay?.sendLive(f.to, encryptTyping(identity, f.to, f.typing));
		const gStep = typingStep(gTypingState, null, false, Date.now());
		gTypingState = gStep.state;
		for (const f of gStep.frames) gc?.engine.sendTyping(f.to, f.typing);
	}
	$effect.pre(() => {
		const held = appLock.held;
		const on = appLock.on;
		if (held && !lockHeldPrev) {
			dismissConfirm();
			composerFocused = false;
			untrack(() => {
				flushDraftsNow();
				stopTypingNow();
			});
		}
		if (on && !lockOnPrev) {
			for (const c of contacts) platform.notifier.close('chat-' + c.address);
			if (gc) for (const g of gc.records) platform.notifier.close('chat-' + g.state.id);
			platform.notifier.close('requests');
		}
		lockHeldPrev = held;
		lockOnPrev = on;
	});
	const sendable = () => !appLock.held && composerFocused && visible && view === 'chat' && !editing && active && !activeGroup && !blocked.includes(active) && !contacts.find((c) => c.address === active)?.request;
	$effect(() => {
		const peer = typingMode === 'typing' && sendable() ? active : null;
		const has = draft.trim().length > 0;
		untrack(() => {
			const step = typingStep(typingState, peer, has, Date.now());
			typingState = step.state;
			for (const f of step.frames) if (identity) relay?.sendLive(f.to, encryptTyping(identity, f.to, f.typing));
		});
	});

	$effect(() => {
		const peer =
			liveOn && !appLock.held && composerFocused && visible && view === 'chat' && !editing && active && !activeGroup && !blocked.includes(active)
				? active
				: null;
		const text = draft.slice(0, MAX_TEXT);
		untrack(() => liveUpdate(peer, text));
	});

	// Groups: only the "typing" frame (never live text), sent to the members that are online.
	$effect(() => {
		const gid = typingMode !== 'off' && !appLock.held && activeGroup && canWrite(activeGroup) && composerFocused && visible && view === 'chat' && !editing ? active : null;
		const has = draft.trim().length > 0;
		untrack(() => {
			const step = typingStep(gTypingState, gid, has, Date.now());
			gTypingState = step.state;
			for (const f of step.frames) gc?.engine.sendTyping(f.to, f.typing);
		});
	});

	// A live line belongs to the chat that is open.
	$effect(() => {
		if (liveIn && liveIn.peer !== active) {
			clearTimeout(liveInTimer);
			liveIn = null;
		}
	});

	function setReceipts(on: boolean): void {
		receipts = on;
		saveReceipts(on);
		syncAll({ k: 'receipts', on });
		if (on) checkSeen();
		else seenQueue.clear();
	}

	// ── Unread counters and notifications ───────────────────────────────────────────────

	let baseTitle = 'MIGA';
	/** Muted chats are left out of the title: they count in the list but must not nag. */
	const unreadTotal = $derived(
		Object.entries(unread).reduce((sum, [peer, n]) => (muted.includes(peer) ? sum : sum + n), 0) +
			Object.entries(gc?.unread ?? {}).reduce((sum, [gid, u]) => (gc?.get(gid)?.muted ? sum : sum + u.n), 0)
	);

	$effect(() => {
		if (platform.target === 'web') setUnreadBadge(unreadTotal);
		platform.setUnread?.(unreadTotal);
		document.title = appLock.held || pageIdle || pageGate ? baseTitle : unreadTotal > 0 ? `(${unreadTotal > 99 ? '99+' : unreadTotal}) ${baseTitle}` : baseTitle;
	});

	/** The open chat is on screen: its incoming messages are read as they arrive. */
	function chatInView(peer: string): boolean {
		return chatHeldOpen(appLock.held, view === 'chat', active === peer, visible);
	}

	// The closed-app watcher cannot read messages, so it gets the list of people it must not announce.
	$effect(() => {
		if (identity && !erasing) platform.watch?.setQuiet([...new Set([...muted, ...blocked])]);
	});

	/** A new incoming text message: count it unless the chat is being read, and notify unless muted. */
	const albumNotes = new AlbumNotes();
	/** What a notification says and how. An album alerts once, then "5 photos" grows without a sound. Null: nothing to show. */
	function noteText(tag: string, from: string, m: { text: string; att?: Att }): { text: string; quiet?: boolean; more?: boolean } | null {
		if (!m.att?.album) return albumNotes.next(tag, from, m) && { text: previewOf(m) };
		const note = albumNotes.next(tag, from, m);
		if (!note) return null;
		const n = note.photos + note.videos;
		const count = t(!note.videos ? 'n_photos' : !note.photos ? 'n_videos' : 'n_media', { n });
		return { text: n < 2 ? previewOf(m) : note.caption ? `${count}: ${note.caption}` : count, quiet: note.quiet, more: true };
	}

	function noteIncoming(peer: string, message: Message, notify: boolean): void {
		const reading = chatInView(peer);
		setRemaining(peer, (unread[peer] ?? 0) + 1);
		if (!notify || muted.includes(peer) || blocked.includes(peer)) return;
		// Reading with the window in front of the user: no alert. A held lock screen still alerts.
		if (reading && inFront() && !appLock.held) return;
		const name = contacts.find((c) => c.address === peer)?.name ?? shortAddress(peer);
		const note = noteText('chat-' + peer, peer, message);
		if (!note) return;
		const { text, ...how } = note;
		const generic = t('notif_new_message');
		const hide = appLock.on || appLock.held || notifyMode === 'generic';
		platform.notifier.show({
			tag: 'chat-' + peer,
			title: hide ? 'MIGA' : name,
			body: lockNoteBody(appLock.on || appLock.held, !appLock.on && notifyMode === 'full' ? text.slice(0, 140) : generic, generic),
			...how,
			onClick: () => {
				window.focus();
				openChat(peer);
			}
		});
	}

	/** A request never shows its sender or text in a notification, and it never counts as an unread chat. */
	function noteRequest(): void {
		if (inFront() && !appLock.held) return;
		platform.notifier.show({
			tag: 'requests',
			title: 'MIGA',
			body: lockNoteBody(appLock.on || appLock.held, t('req_notify'), t('notif_new_message')),
			onClick: () => {
				window.focus();
				appLock.gate(() => (view = 'requests'));
			}
		});
	}

	function openNotificationSettings(): void {
		view = 'settings';
		setPage = 'notifications';
		menuOpen = false;
	}

	function applyNotifySnapshot(snap: NotifyCheckSnapshot): void {
		notifySnap = snap;
		notifyPerm = snap.permission;
	}

	async function refreshPermission(): Promise<void> {
		applyNotifySnapshot(await readNotifySnapshot(platform));
	}

	/** Called from a click only: the browser may refuse a prompt that was not asked for by the user. */
	async function enableNotifications(): Promise<void> {
		notifyPerm = await platform.notifier.request();
		await refreshPermission();
	}

	function dismissBanner(): void {
		bannerDismissed = true;
		saveNotifyBannerDismissed();
	}

	function setNotifyMode(mode: NotifyMode): void {
		notifyMode = mode;
		saveNotifyMode(mode);
	}

	function toggleMute(address: string): void {
		menuOpen = false;
		ctx = null;
		chatSheet = null;
		const g = gc?.get(address);
		if (g) return void gc?.engine.setMuted(address, !g.muted);
		muted = muted.includes(address) ? muted.filter((a) => a !== address) : [...muted, address].slice(-MAX_BLOCKED);
		saveMuted($state.snapshot(muted));
		syncAll({ k: 'state', muted: $state.snapshot(muted) });
	}

	function persist(immediateMedia?: Iterable<string>): void {
		if (pageIdle || pageGate) return;
		saveContacts($state.snapshot(contacts));
		saveChats($state.snapshot(chats));
		scheduleMediaGc(immediateMedia);
	}

	/** Blobs saved locally while a preview upload or group delivery is still in flight (protected from GC). */
	const pendingMediaBlobs = new Set<string>();
	/** Blobs of messages explicitly deleted just now: eligible immediately if nothing else references them. */
	const pendingImmediateMedia = new Set<string>();
	let pendingForceFull = false;
	/** Local media of messages that are gone (deleted, chat or group erased) is removed shortly after. */
	let gcTimer: ReturnType<typeof setTimeout> | undefined;
	let gcFollowupTimer: ReturnType<typeof setTimeout> | undefined;
	const mediaGc = createMediaGcRunner({
		canCleanMedia: () => auto.engine.canCleanMedia,
		groupsLoaded: () => !!gc?.loaded,
		getChats: () => chats,
		getPendingBlobs: () => [...pendingMediaBlobs, ...inflightMediaIds()],
		getLiveGroupBlobs: () => gc?.liveBlobs() ?? [],
		onNextCheck: (delayMs) => {
			clearTimeout(gcFollowupTimer);
			gcFollowupTimer = setTimeout(() => scheduleMediaGc(undefined, true), delayMs);
		},
		readMediaKeys: () => mediaKeys(),
		readMediaTimestamps: (ids) => mediaTimestamps(ids),
		readGroupMedia: () =>
			gc
				? collectGroupMedia(gc.store, gc.records.length, Object.values(gc.last).some(Boolean))
				: Promise.resolve(null),
		deleteMedia
	});
	function scheduleMediaGc(immediate?: Iterable<string>, forceFull = false): void {
		if (immediate) {
			for (const id of immediate) if (id) pendingImmediateMedia.add(id);
		}
		if (forceFull) pendingForceFull = true;
		// Messages that are missing by accident still need their photos.
		if (!auto.engine.canCleanMedia) return;
		if (!pendingForceFull && pendingImmediateMedia.size === 0 && !mediaGc.isFullScanDue()) return;
		clearTimeout(gcTimer);
		if (pendingForceFull) clearTimeout(gcFollowupTimer);
		gcTimer = setTimeout(() => {
			const immediateIds = [...pendingImmediateMedia];
			const full = pendingForceFull;
			pendingImmediateMedia.clear();
			pendingForceFull = false;
			void mediaGc.run({ forceFull: full, immediateIds });
		}, 800);
	}

	/** What a chat list row, a reply quote or a notification shows for a message. */
	const attLabel = (att?: Att): string => formatAttLabel(att, { photo: t('att_photo'), video: t('att_open_video'), gif: t('att_gif'), voice: t('voice_msg') });
	const previewOf = (m: { text: string; att?: Att; unknown?: true }): string => m.text || (m.unknown ? t('msg_unknown') : m.att ? attLabel(m.att) : '');

	/** `request` set: a new address becomes a message request (it stays out of the chat list until accepted). */
	// ── Profile photos ─────────────────────────────────────────────────────────────────────
	// Own photo and contacts' photos stay in IndexedDB on this device. A photo reaches a contact as an encrypted
	// attachment named by a `photo` control message; "off" tells them to drop it. Without a photo the default pixel figure shows.
	let ownPhoto = $state<OwnPhoto | null>(null);
	let ownPhotoUrl = $state('');
	let photoUrls = $state<Record<string, string>>({});
	let groupPhotoUrls = $state<Record<string, string>>({});
	let cropBitmap = $state<ImageBitmap | null>(null);
	let cropTarget = $state<'me' | { group: string } | 'newGroup' | null>(null);
	let pendingNewGroupPhoto = $state<{ blob: Blob; hash: string; url: string } | null>(null);
	let photoSent: Record<string, string> = {};
	let photoPushing = false;
	let photoPushAgain = false;
	const PHOTO_ATT_TTL = 7 * 24 * 3600_000;

	/** Source of the picture for an address: the shared photo when there is one, else the pixel figure. */
	const avSrc = (address: string): string => photoUrls[address] ?? avatarUrl(address);
	const gAvSrc = (gid: string): string => groupPhotoUrls[gid] ?? groupAvatarUrl(gid);
	/**
	 * First run: the key is made in memory as soon as the screen shows, so the pixel figure the person sees is the one they
	 * get. Nothing is stored until "Create" (a new one can be rolled until then).
	 */
	let prepared = $state<Identity | null>(null);
	$effect(() => {
		if (!identity && !prepared) prepared = newIdentity();
	});
	function rollFigure(): void {
		if (!identity) prepared = newIdentity();
	}
	const mySrc = $derived(ownPhotoUrl || avatarUrl((identity ?? prepared)?.address ?? '') || '');

	function setPeerUrl(address: string, blob: Blob | null): void {
		if (photoUrls[address]) URL.revokeObjectURL(photoUrls[address]);
		if (blob) photoUrls[address] = URL.createObjectURL(blob);
		else delete photoUrls[address];
	}

	function setOwnUrl(blob: Blob | null): void {
		if (ownPhotoUrl) URL.revokeObjectURL(ownPhotoUrl);
		ownPhotoUrl = blob ? URL.createObjectURL(blob) : '';
	}

	function setGroupPhotoUrl(gid: string, blob: Blob | null): void {
		if (groupPhotoUrls[gid]) URL.revokeObjectURL(groupPhotoUrls[gid]);
		if (blob) groupPhotoUrls[gid] = URL.createObjectURL(blob);
		else delete groupPhotoUrls[gid];
	}

	function clearPendingNewGroupPhoto(): void {
		if (pendingNewGroupPhoto?.url) URL.revokeObjectURL(pendingNewGroupPhoto.url);
		pendingNewGroupPhoto = null;
	}

	async function initPhotos(): Promise<void> {
		ownPhoto = (await loadOwnPhoto()) ?? null;
		setOwnUrl(ownPhoto?.blob ?? null);
		photoSent = await loadPhotoSent();
		for (const c of contacts) {
			const p = await loadPeerPhoto(c.address);
			if (p) setPeerUrl(c.address, p.blob);
		}
		await syncGroupPhotos();
	}

	async function syncGroupPhotos(): Promise<void> {
		if (!gc) return;
		for (const rec of gc.records) {
			const gid = rec.state.id;
			if (rec.status !== 'active' && rec.status !== 'invited') continue;
			const cached = await loadGroupPhoto(gid);
			if (cached) setGroupPhotoUrl(gid, cached.blob);
			if (rec.photoAtt && cached?.hash !== rec.photoAtt.hash) {
				void takeGroupPhoto(gid, rec.photoAtt);
			}
		}
	}

	async function takeGroupPhoto(gid: string, att: Att | null): Promise<void> {
		if (!att) {
			setGroupPhotoUrl(gid, null);
			await clearGroupPhoto(gid);
			return;
		}
		if ((await loadGroupPhoto(gid))?.hash === att.hash) {
			const existing = await loadGroupPhoto(gid);
			if (existing && !groupPhotoUrls[gid]) setGroupPhotoUrl(gid, existing.blob);
			return;
		}
		try {
			const blob = await fetchMedia(att);
			const rec = gc?.get(gid);
			if (!rec || (rec.status !== 'active' && rec.status !== 'invited')) return;
			await saveGroupPhoto(gid, { blob, hash: att.hash, att: { ...att, del: undefined } });
			setGroupPhotoUrl(gid, blob);
		} catch {
			// Wait for retry on next restart / sync.
		}
	}

	async function openCropFile(file: File, target: 'me' | { group: string } | 'newGroup'): Promise<void> {
		try {
			cropBitmap?.close();
			cropTarget = target;
			cropBitmap = await openImage(file);
		} catch {
			cropTarget = null;
			showNotice(t('photo_err'), 'long');
		}
	}

	async function uploadCroppedBlob(blob: Blob): Promise<Att | null> {
		const bytes = new Uint8Array(await blob.arrayBuffer());
		const up = upload({ bytes, mime: blob.type, w: PHOTO_SIZE, h: PHOTO_SIZE, thumb: '' }, () => {});
		return up.promise.catch(() => null);
	}

	async function applyGroupPhotoBlob(gid: string, blob: Blob, hash: string): Promise<void> {
		if (!gc) return;
		await saveGroupPhoto(gid, { blob, hash });
		setGroupPhotoUrl(gid, blob);
		const att = await uploadCroppedBlob(blob);
		if (!att) {
			showNotice(t('g_err', { code: 'photo' }), 'long');
			return;
		}
		await saveGroupPhoto(gid, { blob, hash, att: { ...att, del: undefined } });
		await gc.engine.setPhoto(gid, att);
	}

	async function removeGroupPhoto(gid: string): Promise<void> {
		if (!gc) return;
		setGroupPhotoUrl(gid, null);
		await clearGroupPhoto(gid);
		await gc.engine.setPhoto(gid, null);
	}

	async function useCroppedPhoto(blob: Blob, hash: string): Promise<void> {
		cropBitmap?.close();
		cropBitmap = null;
		const target = cropTarget;
		cropTarget = null;
		if (target === 'newGroup') {
			clearPendingNewGroupPhoto();
			pendingNewGroupPhoto = { blob, hash, url: URL.createObjectURL(blob) };
			return;
		}
		if (target && typeof target === 'object' && 'group' in target) {
			try {
				await applyGroupPhotoBlob(target.group, blob, hash);
			} catch (e) {
				showNotice(t('g_err', { code: e instanceof GroupError ? e.code : 'photo' }), 'long');
			}
			return;
		}
		const old = ownPhoto?.att;
		ownPhoto = { blob, hash };
		setOwnUrl(blob);
		await saveOwnPhoto({ blob, hash });
		if (old) void deleteRemote(old);
	}

	async function removePhoto(): Promise<void> {
		const old = ownPhoto?.att;
		ownPhoto = null;
		setOwnUrl(null);
		await clearOwnPhoto();
		if (old) void deleteRemote(old);
		syncAll({ k: 'photo', att: null });
	}

	/** The encrypted, uploaded copy of my photo (made once, then reused for every contact; re-made when a week old). */
	async function ownPhotoAtt(): Promise<Att | null> {
		const p = ownPhoto;
		if (!p) return null;
		if (p.att && Date.now() - (p.attTs ?? 0) < PHOTO_ATT_TTL) return p.att;
		const bytes = new Uint8Array(await p.blob.arrayBuffer());
		const up = upload({ bytes, mime: p.blob.type, w: PHOTO_SIZE, h: PHOTO_SIZE, thumb: '' }, () => {});
		const att = await up.promise.catch(() => null);
		if (!att || ownPhoto?.hash !== p.hash) {
			if (att) void deleteRemote(att);
			return null;
		}
		if (p.att) void deleteRemote(p.att);
		p.att = att;
		p.attTs = Date.now();
		await saveOwnPhoto({ blob: p.blob, hash: p.hash, att, attTs: p.attTs });
		syncAll({ k: 'photo', att: { ...att, del: undefined } });
		return att;
	}

	/** Tells each contact which photo version they should have (a new one, or "none"), once per change. */
	async function pushPhotos(): Promise<void> {
		const me = identity;
		if (!me || !relay) return;
		if (photoPushing) {
			photoPushAgain = true;
			return;
		}
		photoPushing = true;
		try {
			const open = status === 'online';
			for (const c of $state.snapshot(contacts)) {
				if (!open || c.request || blocked.includes(c.address)) continue;
				const share = !!ownPhoto && profile.share && profile.photo !== false && !c.hidePhoto;
				const want = share ? ownPhoto!.hash : '';
				const have = photoSent[c.address] ?? '';
				if (want === have) continue;
				let att: Att | null = null;
				if (share) {
					att = await ownPhotoAtt();
					if (!att) continue;
				}
				while (relay?.isReady && relay.pacer.free(Date.now(), PACE_BULK) < 1) await new Promise((r) => setTimeout(r, 1000));
				if (photoPushAgain) break; // something changed while waiting (hidden from them, blocked): decide again
				if (sendCtl(c.address, (mid) => encryptPhoto(me, c.address, mid, att))) {
					photoSent[c.address] = want;
					await savePhotoSent({ ...photoSent });
				}
			}
		} finally {
			photoPushing = false;
			if (photoPushAgain) {
				photoPushAgain = false;
				void pushPhotos();
			}
		}
	}

	$effect(() => {
		// Re-run whenever something that decides who gets which photo changes.
		void [ownPhoto?.hash, profile.share, profile.photo, status, blocked.length, contacts.map((c) => `${c.address}${c.hidePhoto ? 1 : 0}${c.request ? 1 : 0}`).join()];
		untrack(() => void pushPhotos());
	});

	/** A contact's photo arrived (or was removed), from the network or from another device of mine. */
	async function takePeerPhoto(address: string, att: Att | null, forward: boolean): Promise<void> {
		const contact = contacts.find((c) => c.address === address);
		if (!contact || contact.request || blocked.includes(address)) return;
		if (!att) {
			setPeerUrl(address, null);
			await clearPeerPhoto(address);
		} else {
			if ((await loadPeerPhoto(address))?.hash === att.hash) return;
			try {
				const blob = await fetchMedia(att);
				if (!contacts.some((c) => c.address === address)) return;
				await savePeerPhoto(address, { blob, hash: att.hash, att: { ...att, del: undefined } });
				setPeerUrl(address, blob);
				void deleteMedia([att.blob]);
			} catch {
				return;
			}
		}
		if (forward) syncAll({ k: 'photo', peer: address, att: att ? { ...att, del: undefined } : null });
	}

	function toggleHidePhoto(address: string): void {
		const contact = contacts.find((c) => c.address === address);
		if (!contact) return;
		if (contact.hidePhoto) delete contact.hidePhoto;
		else contact.hidePhoto = true;
		persist();
		syncAll({ k: 'state', contacts: [wireContact($state.snapshot(contact))] });
	}

	function ensureContact(address: string, name?: string, request?: { unverified?: boolean }): void {
		const clean = name?.trim().replace(/\s+/g, ' ').slice(0, 40);
		const known = contacts.find((c) => c.address === address);
		if (!known) {
			contacts.push({
				address,
				name: clean || t('name_unknown') + ' ' + address.slice(0, 6),
				added: Date.now(),
				...(request ? { request: true, ...(request.unverified ? { unverified: true } : {}) } : {})
			});
		} else if (!known.custom && clean) {
			known.name = clean;
		}
	}

	function addMessages(peer: string, incoming: Message[]): boolean {
		if (!chats[peer]) chats[peer] = [];
		return mergeMessages(chats[peer], incoming);
	}

	function setMessageState(
		id: string,
		state: Message['state']
	): { peer: string; message: Message } | null {
		for (const [peer, list] of Object.entries(chats)) {
			const found = list.find((m) => m.mine && m.id === id);
			if (found) {
				found.state = state;
				persist();
				return { peer, message: found };
			}
		}
		return null;
	}

	/** Per pending message: tries on this connection and when the next one is due (memory only). None: not sent yet. */
	const retryTrack = new Map<string, Track>();
	/** Chats the relay takes nothing for right now, and until when (memory only). */
	const held = new Map<string, Hold>();
	/** While groups send first: how much of the pace they leave to the 1:1 chats. */
	let keepForChats = 0;
	let groupsRoundUp = false;

	/** Last capabilities ping per peer (memory only): at most one every 5 minutes. */
	const helloAt = new Map<string, number>();
	/** Messages being stored right now, `from:id` (memory only). */
	const pendingIds = new Map<string, Promise<boolean>>();
	/** Last resend per peer after a capabilities ping (memory only). */
	const resendAt = new Map<string, number>();
	function sendHello(peer: string): void {
		const me = identity;
		const now = Date.now();
		if (!me || now - (helloAt.get(peer) ?? 0) < 5 * 60_000) return;
		// Only a ping that really went out counts against the limit; the map stays small.
		if (!sendCtl(peer, (mid) => encryptHello(me, peer, mid))) return;
		helloAt.set(peer, now);
		if (helloAt.size > 200) helloAt.delete(helloAt.keys().next().value as string);
	}

	/** After a capabilities ping: sends again our recent messages to `peer` that the relay took but that were never receipted. */
	function resendUnreceipted(me: Identity, peer: string): void {
		const now = Date.now();
		if (now - (resendAt.get(peer) ?? 0) < 5 * 60_000) return;
		// Only what the relay took but the peer never confirmed (delivered / read messages are left alone).
		const cutoff = now - 7 * 86_400_000;
		const todo = (chats[peer] ?? []).filter((x) => x.mine && x.state === 'sent' && !x.delivery && x.ts > cutoff).slice(-20);
		if (!todo.length) return;
		resendAt.set(peer, now);
		if (resendAt.size > 200) resendAt.delete(resendAt.keys().next().value as string);
		resendList(me, peer, todo.map((m) => m.id));
	}

	/** Sends these messages again as far as the pace allows, the rest a second later. */
	function resendList(me: Identity, peer: string, ids: string[]): void {
		while (ids.length && relay?.isReady && relay.pacer.free(Date.now()) > 0) {
			const m = chats[peer]?.find((x) => x.mine && x.id === ids[0]);
			ids.shift();
			if (m?.state === 'sent' && !m.delivery) transmit(me, peer, m);
		}
		if (ids.length && relay?.isReady) setTimeout(() => resendList(me, peer, ids), 1000);
	}

	/** Control frames over the relay's limit wait here for a moment (memory only). */
	const controls = new Controls(() => (relay?.isReady ? relay.pacer.free(Date.now(), RELAY_LIMIT) : 0));

	/**
	 * Sends a control message under a fresh relay id; `make` seals it bound to that id (envelope v1). It leaves at once, or
	 * within seconds when the relay takes no more right now. False: offline, nothing was sent.
	 */
	function sendCtl(to: string, make: (mid: string) => string): boolean {
		// Offline: seal nothing (sealing advances the send counter and writes state).
		if (!relay?.isReady) return false;
		controls.run(() => {
			const mid = randomId();
			relay?.send(to, mid, make(mid), true);
		});
		return true;
	}

	/** Like `sendCtl`, for receipts: false also when too many went out just now. The caller keeps them for the next pump. */
	function sendReceipt(to: string, make: (mid: string) => string): boolean {
		return !!relay?.isReady && relay.pacer.takeReceipt(Date.now()) && sendCtl(to, make);
	}

	/** Puts one own message on the wire (same id every time, so nobody gets it twice). Use `pumpMessages`, which keeps the order. */
	function transmit(me: Identity, peer: string, m: Message): boolean {
		if (!relay?.isReady || relay.pacer.free(Date.now()) < 1) return false;
		// First contact: a proof of work goes along (solved once per recipient and day, in a Web Worker).
		let pow: Pow | undefined;
		if (needsPow(chats[peer])) {
			pow = powCache.get(powKey(peer, powDay()));
			if (!pow) {
				void preparePow(me, peer);
				return false;
			}
		}
		const ok = relay.send(peer, m.id, encrypt(me, peer, m.id, m.text, sharedName, m.reply, m.att, pow, m.preview));
		if (ok) retryTrack.set(m.id, afterSend(retryTrack.get(m.id), Date.now()));
		return ok;
	}

	/** Solves the first-contact proof for `peer` off the main thread, then sends what is waiting for it. */
	async function preparePow(me: Identity, peer: string): Promise<void> {
		if (powBusy.includes(peer)) return;
		powBusy.push(peer);
		const day = powDay();
		try {
			powCache.set(powKey(peer, day), await solvePow(me.address, peer, day));
		} finally {
			powBusy = powBusy.filter((a) => a !== peer);
		}
		pumpMessages(peer);
	}

	/**
	 * Sends pending 1:1 messages that are due, as many as the relay takes: per chat the oldest first, chats in turn.
	 * With `only`, just that chat (a new message goes out at once, but not before older ones that still wait).
	 */
	function pumpMessages(only?: string): void {
		const me = identity;
		if (!me || erasing) return;
		const now = Date.now();
		const lists: [string, Message[]][] = (only ? [[only, chats[only] ?? []] as [string, Message[]]] : Object.entries(chats)).filter(([peer]) => canDeliverTo(peer));
		const mine = lists.map(([peer, list]) => [peer, list.filter((m) => m.mine && m.state === 'pending')] as const);
		const { send, failed } = plan(mine, retryTrack, held, now, relay?.isReady ? relay.pacer.free(now) : 0);
		for (const { peer, m } of send) {
			try {
				transmit(me, peer, m);
			} catch (e) {
				if (e instanceof TooLargeError) {
					failed.push({ peer, m });
					showNotice(t('n_too_large'), 'long');
					continue;
				}
				// One message that cannot be sealed must not stop the others: it backs off like an unanswered one.
				console.error(e);
				retryTrack.set(m.id, afterSend(retryTrack.get(m.id), now));
			}
		}
		for (const { m } of failed) {
			retryTrack.delete(m.id);
			const found = setMessageState(m.id, 'failed');
			if (found) syncAll({ k: 'msg', peer: found.peer, message: $state.snapshot(found.message) });
		}
	}

	/** Once a second and after every (re)connect: receipts that waited, then groups and 1:1 chats, which share the pace. */
	function pumpRetries(): void {
		if (reportStore.pending.length) pumpReports();
		if (relay?.isReady) {
			controls.flush();
			if (ackQueue.size) flushAcks();
			if (seenQueue.size) flushSeen();
			const half = relay.pacer.free(Date.now()) / 2;
			groupsRoundUp = !groupsRoundUp;
			keepForChats = groupsRoundUp ? Math.floor(half) : Math.ceil(half);
		}
		gc?.resend();
		keepForChats = 0;
		pumpMessages();
		gc?.resend();
	}

	/** "Retry" on a failed message: pending again with a fresh 24 h window, sent right away if connected. */
	function retryFailed(message: Message): void {
		const me = identity;
		const peer = active;
		if (!me || !peer || !message.mine || message.state !== 'failed') return;
		message.state = 'pending';
		message.retried = Date.now();
		retryTrack.delete(message.id);
		persist();
		pumpMessages(peer);
	}

	async function retryGroupFailed(message: GroupMessage, album: GroupMessage[] = [message]): Promise<void> {
		const gid = active;
		if (!gid || !gc || !message.mine) return;
		const failed = album.filter((m) => m.mine && worstOfGroup(m) === 'failed');
		if (!failed.length) return;
		for (const item of failed) await gc.engine.retryFailed(gid, item.id);
		await gc.reloadTimeline();
	}

	async function discardGroupFailed(message: GroupMessage, album: GroupMessage[] = [message]): Promise<void> {
		const gid = active;
		if (!gid || !gc || !message.mine) return;
		const failed = album.filter((m) => m.mine && worstOfGroup(m) === 'failed');
		if (!failed.length) return;
		await gc.engine.deleteForMe(
			gid,
			failed.map((m) => m.id)
		);
		dropPins(
			gid,
			failed.map((m) => ({ id: m.id, mine: true }))
		);
		await gc.reloadTimeline();
	}

	/** "Delete" on a failed message: it never reached the relay, so there is nothing to confirm. */
	function discardFailed(message: Message): void {
		const peer = active;
		if (!peer || !message.mine || message.state !== 'failed') return;
		retryTrack.delete(message.id);
		relay?.unsend(peer, message.id);
		const items = [{ id: message.id, mine: true }];
		if (chats[peer] && removeMessages(chats[peer], items)) persist();
		dropPins(peer, items);
		rememberDeletes(items.map((i) => ({ c: peer, s: 'm' as const, id: i.id, mine: i.mine, ts: Date.now() })));
	}

	function startEdit(message: Message): void {
		message = captionOf(chatView.albums, message);
		msgMenu = null;
		if (!active || !message.mine || message.state !== 'sent' || isVoice(message.att) || message.unknown) return;
		emojiOpen = false;
		gifOpen = false;
		editing = { peer: active, id: message.id, text: message.text };
		editText = message.text;
		tick().then(() => composerInput?.focus());
	}

	function cancelEdit(): void {
		if (!editing) return;
		editing = null;
		editText = '';
	}

	function saveEdit(text: string): void {
		const edit = editing;
		if (!edit || !identity) return;
		const message = chats[edit.peer]?.find((m) => m.mine && m.id === edit.id);
		if (!message) return cancelEdit(); // deleted meanwhile
		if (!text) {
			showNotice(t('n_edit_empty'), 'long');
			return;
		}
		if (text.length > MAX_TEXT) {
			showNotice(t('n_too_long', { max: MAX_TEXT }), 'long');
			return;
		}
		if (!textFits(text)) {
			showNotice(t('n_too_large'), 'long');
			return;
		}
		if (text === message.text) return cancelEdit();
		const ts = Math.max(Date.now(), (message.edited ?? 0) + 1);
		// Like "delete for everyone": nothing changes anywhere unless the request could be sent.
		if (!sendCtl(edit.peer, (mid) => encryptEdit(identity!, edit.peer, mid, edit.id, text, ts))) {
			showNotice(t('n_edit_offline'), 'long');
			return;
		}
		if (applyEdit(chats[edit.peer], { id: edit.id, mine: true, text, ts })) persist();
		syncAll({ k: 'edit', peer: edit.peer, id: edit.id, mine: true, text, ts });
		editing = null;
		editText = '';
	}

	/** Opens the one panel on the given tab (loads its code on first use). */
	async function showPicker(tab: 'emoji' | 'gif'): Promise<void> {
		if (tab === 'gif' && editing) tab = 'emoji'; // a GIF cannot replace the text of an edited message
		try {
			if (tab === 'emoji' && !EmojiPicker) EmojiPicker = (await import('./EmojiPicker.svelte')).default;
			if (tab === 'gif' && !GifPanel) GifPanel = (await import('./GifPanel.svelte')).default;
		} catch {
			return;
		}
		pickerTab = tab;
		try {
			localStorage.setItem(PICKER_KEY, tab);
		} catch {
			// Not remembered; the tab still works.
		}
		emojiOpen = tab === 'emoji';
		gifOpen = tab === 'gif';
	}

	function togglePicker(): Promise<void> | void {
		if (emojiOpen || gifOpen) return closePicker();
		return showPicker(pickerTab);
	}

	function closePicker(): void {
		if (!emojiOpen && !gifOpen) return;
		emojiOpen = false;
		gifOpen = false;
		composerInput?.focus();
	}

	/** Backspace key of the panel: removes the character (or emoji) before the caret of the composer. */
	function pickerBackspace(): void {
		const input = composerInput;
		const cur = editing ? editText : draft;
		const to = input?.selectionEnd ?? cur.length;
		const from = input?.selectionStart ?? to;
		if (!to && from === to) return;
		const cut = from === to ? [...cur.slice(0, to)].slice(0, -1).join('').length : from;
		const next = cur.slice(0, cut) + cur.slice(to);
		if (editing) editText = next;
		else draft = next;
		tick().then(() => input?.setSelectionRange(cut, cut));
	}

	function closeGif(): void {
		closePicker();
	}

	/** One tap in the GIF panel: the file goes through the normal encrypted attachment path. */
	function sendGif(file: File): void {
		gifOpen = false;
		if (!active) return;
		void attachFiles(active, [{ file, w: 4, h: 3 }], false, false, draft);
	}

	function showGifNotice(text: string): void {
		attError = text;
		clearTimeout(attErrorTimer);
		attErrorTimer = setTimeout(() => (attError = ''), 9000);
	}

	function closeEmoji(): void {
		closePicker();
	}

	/** Inserts at the caret (or replaces the selection) of the composer. */
	function insertEmoji(emoji: string): void {
		const input = composerInput;
		const cur = editing ? editText : draft;
		const from = input?.selectionStart ?? cur.length;
		const to = input?.selectionEnd ?? cur.length;
		if (cur.length - (to - from) + emoji.length > MAX_TEXT) return;
		const next = cur.slice(0, from) + emoji + cur.slice(to);
		if (editing) editText = next;
		else draft = next;
		const caret = from + emoji.length;
		tick().then(() => input?.setSelectionRange(caret, caret));
	}

	/** Escape closes the innermost thing first: picker, then edit or reply, menus always. */
	function onEscape(): void {
		if (closeTopLayer()) return;
		menuOpen = false;
		ctx = null;
		msgMenu = null;
		gMenu = null;
		newMenu = false;
		if (emojiOpen) return closeEmoji();
		if (gifOpen) return closeGif();
		if (editing) return cancelEdit();
		replyTo = null;
	}

	/** Grows the composer with its text, up to a few lines, then it scrolls. */
	function growComposer(): void {
		const el = composerInput;
		if (!el) return;
		holdEnd(scroller, () => {
			el.style.height = 'auto';
			const max = parseFloat(getComputedStyle(el).maxHeight) || 6 * 24;
			el.style.height = Math.min(el.scrollHeight, max) + 'px';
			el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
		});
	}
	// An emptied or replaced draft (send, edit, emoji) must shrink the box again.
	$effect(() => {
		void (editing ? editText : draft);
		tick().then(growComposer);
	});

	function onComposerKey(e: KeyboardEvent): void {
		if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.isComposing && !draft && !editing && shortcutsOn()) {
			if (activeGroup) {
				const mine = gTimeline.findLast((m) => m.mine && !m.sys && m.text);
				if (mine) {
					e.preventDefault();
					return startGroupEdit(mine);
				}
			}
			const last = active && !activeGroup ? chats[active]?.findLast((m) => m.mine && m.state === 'sent' && m.text) : undefined;
			if (last) {
				e.preventDefault();
				return startEdit(last);
			}
		}
		if (!pageLive || !sendsOnEnter(e, enterSends)) return;
		e.preventDefault();
		(e.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
	}

	/** Enter in a single-line field: move on or run the action (some on-screen keyboards do not submit forms by themselves). */
	function onEnter(e: KeyboardEvent, action: () => void): void {
		if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
		e.preventDefault();
		action();
	}

	/** The card for a message: the draft's preview if its link is in `text`, with its picture encrypted and uploaded. */
	async function previewFor(
		peer: string,
		text: string,
		d: DraftPreview | null,
		stillAllowed: () => boolean
	): Promise<{ preview: Preview; imgBytes?: Uint8Array } | undefined> {
		if (!d || !linkPreviews || !linkify(text).some((p) => p.url === d.url) || !stillAllowed()) return undefined;
		const preview: Preview = { ...d.preview };
		let imgBytes: Uint8Array | undefined;
		if (d.prepared) {
			try {
				// The text does not wait for the picture: what is not up by now stays behind.
				const up = upload(d.prepared, () => {});
				previewUploadCancels.set(peer, up.cancel);
				const late = setTimeout(up.cancel, PREVIEW_WAIT_MS);
				const img = await up.promise.finally(() => {
					clearTimeout(late);
					if (previewUploadCancels.get(peer) === up.cancel) previewUploadCancels.delete(peer);
				});
				if (!stillAllowed()) {
					void deleteRemote(img);
					return undefined;
				}
				preview.img = img;
				imgBytes = d.prepared.bytes;
			} catch {
				// The card goes out without its picture.
			}
		}
		const clean = cleanPreview(preview, text, true);
		if (!clean) {
			if (preview.img) void deleteRemote(preview.img);
			return undefined;
		}
		return { preview: clean, imgBytes: clean.img ? imgBytes : undefined };
	}

	async function sendMessage(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const text = (editing ? editText : draft).trim();
		if (activeGroup) return void groupSend(text);
		if (editing) return saveEdit(text);
		if (!text || !active || !identity) return;
		const peer = active;
		if (!canDeliverTo(peer)) return;
		if (previewSendingPeers.has(peer)) return;
		if (text.length > MAX_TEXT) {
			showNotice(t('n_too_long', { max: MAX_TEXT }), 'long');
			return;
		}
		if (!textFits(text)) {
			showNotice(t('n_too_large'), 'long');
			return;
		}
		const reply = replyTo ? $state.snapshot(replyTo) : undefined;
		const previewSnap = draftPreview && draftPreview.peer === peer ? draftPreview : null;
		const epoch = sendEpochOf(peer);
		const stillAllowed = () => canDeliverTo(peer) && sendEpochOf(peer) === epoch;
		// Keep the stored draft on disk while previewFor uploads; only clear the composer UI now.
		if (active === peer) {
			draft = '';
			replyTo = null;
		}
		if (draftDirtyPeer === peer) {
			clearTimeout(draftSaveTimer);
			draftSaveTimer = undefined;
			draftDirtyPeer = null;
		}
		clearDraftPreview();
		previewSendingPeers.add(peer);
		let stored = false;
		try {
			const res = await previewFor(peer, text, previewSnap, stillAllowed);
			if (!stillAllowed()) {
				if (res?.preview.img) void deleteRemote(res.preview.img);
				clearDraftFor(peer);
				return;
			}
			const preview = res?.preview;
			if (preview?.img && res?.imgBytes) {
				const blobId = preview.img.blob;
				pendingMediaBlobs.add(blobId);
				void saveMedia(blobId, new Blob([res.imgBytes as BlobPart], { type: preview.img.mime }), preview.img.mime).finally(() =>
					pendingMediaBlobs.delete(blobId)
				);
			}
			const id = randomId();
			if (!chats[peer]) chats[peer] = [];
			chats[peer].push({
				id,
				mine: true,
				text,
				ts: Date.now(),
				state: 'pending',
				...(reply ? { reply } : {}),
				...(preview ? { preview } : {})
			});
			persist();
			stored = true;
			sentHere(peer);
			if ((active !== peer || (!draft.trim() && !replyTo)) && draftDirtyPeer !== peer && !(picked?.peer === peer && pickedCaption.trim())) {
				clearStoredDraftFor(peer);
			}
			// When offline it stays "pending"; pumpRetries and the next connection send it.
			pumpMessages(peer);
		} finally {
			previewSendingPeers.delete(peer);
			if (!stored && stillAllowed()) restoreFailedDraft(peer, text, reply);
		}
	}

	// ── Attachments ─────────────────────────────────────────────────────────────────────

	function showAttError(code: string): void {
		const known = ['too_big', 'unsupported', 'decode', 'quota', 'rate', 'network', 'unclean'];
		attError = t(known.includes(code) ? (`att_${code}` as 'att_network') : 'att_failed');
		clearTimeout(attErrorTimer);
		attErrorTimer = setTimeout(() => (attError = ''), 9000);
	}

	function pickFiles(): void {
		fileInput?.click();
	}

	/** Called for the file picker, a paste and a drop: shows the files first, `attachFiles` runs on Send. */
	function previewFiles(files: Iterable<File>): void {
		if (appLock.held) {
			const kept = [...files];
			appLock.gate(() => previewFiles(kept));
			return;
		}
		if (!active || !identity || blocked.includes(active)) return;
		const all = [...files];
		const fit = all.filter((f) => f.size <= MAX_ATTACHMENT);
		if (fit.length < all.length) showAttError('too_big');
		if (fit.length) {
			pickedCaption = draft;
			picked = { peer: active, files: fit };
		}
	}

	/** The composer text is the caption, it goes with the first file. `grouped`: enough of them go out as albums. `hd`: the quality switch of the preview. */
	async function attachFiles(peer: string, files: PickedFile[], grouped: boolean, hd: boolean, rawCaption: string): Promise<void> {
		if (!canDeliverTo(peer)) return;
		const caption = rawCaption.trim().slice(0, MAX_TEXT);
		if (!textFits(caption)) {
			showNotice(t('n_too_large'), 'long');
			restoreFailedDraft(peer, rawCaption);
			return;
		}
		const epoch = sendEpochOf(peer);
		const reply = peer === active ? (replyTo ? $state.snapshot(replyTo) : undefined) : (drafts[peer]?.reply ? $state.snapshot(drafts[peer].reply) : undefined);
		clearDraftFor(peer);
		const places = (grouped ? albumSizes(files.length) : files.map(() => 1)).flatMap((size) => {
			const id = size > 1 ? randomId() : '';
			return Array.from({ length: size }, (_, i) => (id ? { album: { id, i } } : {}));
		});
		const batch = randomId();
		const items = files.map(({ file, w, h, url }, n): UploadItem => ({
			key: randomId(),
			batch,
			peer,
			caption: n ? '' : caption,
			...(reply && !n ? { reply } : {}),
			ts: Date.now(),
			state: 'preparing',
			progress: 0,
			error: '',
			thumb: '',
			url: url ?? URL.createObjectURL(file),
			video: file.type.startsWith('video/'),
			w,
			h,
			...places[n]
		}));
		uploads.push(...items);
		const dropBatch = () => {
			const gone = uploads.filter((u) => u.batch === batch);
			if (!gone.length) return;
			uploads = uploads.filter((u) => u.batch !== batch);
			for (const g of gone) {
				uploadData.get(g.key)?.cancel?.();
				uploadData.delete(g.key);
				if (g.url) URL.revokeObjectURL(g.url);
				if (sendEpochOf(peer) === epoch && (g.caption || g.reply)) restoreFailedDraft(peer, g.caption, g.reply);
			}
		};
		// One is compressed while others are sent; the messages leave in the order they were picked.
		let before: Promise<unknown> = Promise.resolve();
		for (const [n, item] of items.entries()) {
			const mine = () => uploads.find((u) => u.key === item.key);
			if (!canDeliverTo(peer) || sendEpochOf(peer) !== epoch) {
				dropBatch();
				break;
			}
			if (!mine()) continue;
			try {
				const prepared = await prepare(files[n].file, { quality: lowData.on ? (hd ? 'standard' : 'small') : hd ? 'hd' : 'standard' });
				if (!canDeliverTo(peer) || sendEpochOf(peer) !== epoch) {
					dropBatch();
					break;
				}
				const live = mine();
				if (!live) continue;
				live.thumb = prepared.thumb;
				live.w = prepared.w;
				live.h = prepared.h;
				uploadData.set(item.key, { prepared, before });
				before = sendUpload(item.key);
			} catch (e) {
				if (!canDeliverTo(peer) || sendEpochOf(peer) !== epoch) {
					dropBatch();
					break;
				}
				if (!mine()) continue;
				dropUpload(item.key);
				showAttError(e instanceof AttachError ? e.code : 'decode');
			}
		}
	}

	/** The bubble has loaded its picture and knows the real proportions. */
	function sizeUpload(key: string, w: number, h: number): void {
		const item = uploads.find((u) => u.key === key);
		if (item && w && h && item.w / item.h !== w / h) [item.w, item.h] = [w, h];
	}

	async function sendUpload(key: string): Promise<void> {
		const item = uploads.find((u) => u.key === key);
		const data = uploadData.get(key);
		if (!item || !data?.prepared || !identity) return;
		const peer = item.peer;
		const epoch = sendEpochOf(peer);
		const stillAllowed = () => canDeliverTo(peer) && sendEpochOf(peer) === epoch && uploads.some((u) => u.key === key);
		if (!stillAllowed()) {
			const had = uploads.some((u) => u.key === key);
			uploads = uploads.filter((u) => u.key !== key);
			uploadData.delete(key);
			if (item.url) URL.revokeObjectURL(item.url);
			if (had && sendEpochOf(peer) === epoch && (item.caption || item.reply)) restoreFailedDraft(peer, item.caption, item.reply);
			return;
		}
		item.state = 'sending';
		item.progress = 0;
		item.error = '';
		const up = upload(data.prepared, (f) => {
			const live = uploads.find((u) => u.key === key);
			if (live) live.progress = f;
		});
		data.cancel = up.cancel;
		let att: Att;
		try {
			att = await up.promise;
		} catch (e) {
			const code = e instanceof AttachError ? e.code : 'upload';
			const live = uploads.find((u) => u.key === key);
			if (code === 'cancelled' || !live || !canDeliverTo(peer) || sendEpochOf(peer) !== epoch) return;
			live.state = 'failed';
			live.error = code;
			if (code === 'network') setTimeout(retryUploads, 10_000);
			if (!live.voice) showAttError(code);
			return;
		}
		await data.before;
		if (!stillAllowed()) {
			const had = uploads.some((u) => u.key === key);
			void deleteRemote(att);
			uploads = uploads.filter((u) => u.key !== key);
			uploadData.delete(key);
			if (item.url) URL.revokeObjectURL(item.url);
			if (had && sendEpochOf(peer) === epoch && (item.caption || item.reply)) restoreFailedDraft(peer, item.caption, item.reply);
			return;
		}
		if (item.url) keepShown(att.blob, item.url);
		if (item.album) att = { ...att, album: $state.snapshot(item.album) };
		if (gc?.get(peer)) {
			// A group: the file is uploaded once; every member gets the same metadata (the delete token stays with me).
			pendingMediaBlobs.add(att.blob);
			try {
				await saveMedia(att.blob, new Blob([data.prepared.bytes as BlobPart], { type: att.mime }), att.mime);
				uploads = uploads.filter((u) => u.key !== key);
				uploadData.delete(key);
				if (!canDeliverTo(peer) || sendEpochOf(peer) !== epoch) {
					void deleteRemote(att);
					void deleteMedia([att.blob]);
					if (sendEpochOf(peer) === epoch && (item.caption || item.reply)) restoreFailedDraft(peer, item.caption, item.reply);
					return;
				}
				const sent = await groupDeliver(peer, { text: item.caption, att, reply: item.reply });
				if (!sent) {
					void deleteRemote(att);
					void deleteMedia([att.blob]);
					if (item.caption || item.reply) restoreFailedDraft(peer, item.caption, item.reply);
				}
			} finally {
				pendingMediaBlobs.delete(att.blob);
			}
			return;
		}
		const id = randomId();
		if (!chats[peer]) chats[peer] = [];
		pendingMediaBlobs.add(att.blob);
		sentHere(peer);
		chats[peer].push({ id, mine: true, text: item.caption, ts: Date.now(), state: 'pending', att, ...(item.reply ? { reply: item.reply } : {}) });
		persist();
		// Our own copy of the file, so it shows at once and survives a reload.
		void saveMedia(att.blob, new Blob([data.prepared.bytes as BlobPart], { type: att.mime }), att.mime).finally(() =>
			pendingMediaBlobs.delete(att.blob)
		);
		uploads = uploads.filter((u) => u.key !== key);
		uploadData.delete(key);
		pumpMessages(peer);
	}

	/** Voice messages and second tries go one after the other, so they arrive in the order they were made. */
	let uploadLine: Promise<unknown> = Promise.resolve();

	/** Back online (or a while after a failed try): what did not get through goes again, encrypted only once. */
	function retryUploads(): void {
		const stuck = (key: string) => status === 'online' && uploads.some((u) => u.key === key && u.state === 'failed' && u.error === 'network');
		for (const { key } of uploads) if (stuck(key)) uploadLine = uploadLine.then(() => (stuck(key) ? sendUpload(key) : undefined));
	}

	/** A recorded voice message takes the way of a photo. */
	function sendVoice(peer: string, file: VoiceFile): void {
		if (!identity || blocked.includes(peer)) return;
		const reply = peer === active ? (replyTo ? $state.snapshot(replyTo) : undefined) : (drafts[peer]?.reply ? $state.snapshot(drafts[peer].reply) : undefined);
		if (peer === active) {
			replyTo = null;
		} else if (reply) {
			drafts = setDraft(drafts, peer, drafts[peer]?.text ?? '', null);
			persistDraftFor(peer);
		}
		const key = randomId();
		uploads.push({ key, peer, caption: '', ...(reply ? { reply } : {}), ts: Date.now(), state: 'sending', progress: 0, error: '', thumb: '', w: 1, h: 1, voice: { ms: file.ms, wave: file.wave } });
		uploadData.set(key, { prepared: { bytes: file.data, mime: VOICE_MIME, w: 1, h: 1, thumb: '', dur: file.ms, wave: file.wave } });
		uploadLine = uploadLine.then(() => sendUpload(key));
	}

	function cancelUpload(key: string): void {
		uploadData.get(key)?.cancel?.();
		dropUpload(key);
	}

	/** Takes out an upload that will not be sent. Its caption and quote go to the next one of the selection, else back to the composer. */
	function dropUpload(key: string): void {
		const item = uploads.find((u) => u.key === key);
		uploads = uploads.filter((u) => u.key !== key);
		uploadData.delete(key);
		if (item?.url) URL.revokeObjectURL(item.url);
		if (!item || (!item.caption && !item.reply)) return;
		const next = item.batch && uploads.find((u) => u.batch === item.batch);
		if (next) [next.caption, next.reply] = [item.caption, item.reply];
		else restoreFailedDraft(item.peer, item.caption, item.reply);
	}

	function copyFailedNotice(): string {
		return clipboardAvailable() ? t('n_copy_failed') : t('n_copy_insecure');
	}

	/** Plain text pastes natively (never prevented). Images and GIFs from the clipboard go out as attachments. */
	function onPaste(e: ClipboardEvent): void {
		const images = imagesFrom(e.clipboardData);
		const others = [...(e.clipboardData?.files ?? [])].filter((f) => !f.type.startsWith('image/'));
		const files = [...images, ...others];
		if (files.length) {
			e.preventDefault();
			previewFiles(files);
			return;
		}
		// WebKitGTK hands a copied screenshot to the shell only: ask the native clipboard when no text came along.
		if (platform.clipboard?.readImage && !e.clipboardData?.getData('text/plain')) {
			e.preventDefault();
			void nativeImage().then((f) => {
				if (f) previewFiles([f]);
			});
		}
	}

	function onDragOver(e: DragEvent): void {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragging = true;
	}

	function onDrop(e: DragEvent): void {
		if (!e.dataTransfer?.files.length && !imagesFrom(e.dataTransfer).length) return;
		e.preventDefault();
		dragging = false;
		const dropped = [...(e.dataTransfer?.files ?? [])];
		previewFiles(dropped.length ? dropped : imagesFrom(e.dataTransfer));
	}

	function insertContact(address: string, name: string, custom: boolean): void {
		const now = Date.now();
		const contact: Contact = { address, name, custom, added: now };
		reviveContact(address, now);
		contacts.push(contact);
		persist();
		syncAll({ k: 'state', contacts: [wireContact(contact)] });
	}

	/**
	 * A tap on a person in a group. Only shows what this device already knows: no contact is added and nothing is sent.
	 * My own row opens my profile in the settings.
	 */
	function openProfile(address: string): void {
		// The click that follows a long press belongs to the message menu.
		if (gMenu || !identity) return;
		if (profileTarget(address, identity.address, contacts) === 'self') {
			gSettingsOpen = false;
			view = 'settings';
			setPage = 'profile';
		} else infoFor = address;
	}

	/**
	 * Closes the profile, then acts on that person, never on the open group. The address is an argument because it is
	 * gone from the page once that closes. `leave`: the action opens another screen, so the group page closes too.
	 */
	function fromProfile(address: string, act: (address: string) => unknown, leave = true): void {
		infoFor = null;
		if (leave) gSettingsOpen = false;
		void act(address);
	}

	async function searchChat(address: string): Promise<void> {
		openChat(address);
		// Changing the chat closes the search of the old one first.
		await tick();
		openSearch();
	}

	/** "Start chat" on the profile of someone who is not a contact: adds them, like "New conversation" does. */
	function startChatWith(address: string): void {
		if (!contacts.some((c) => c.address === address)) insertContact(address, gc?.sharedNames[address] ?? t('name_contact') + ' ' + address.slice(0, 6), false);
		openChat(address);
	}

	function addContact(event?: SubmitEvent): void {
		event?.preventDefault();
		const address = newAddress.trim().toLowerCase();
		if (!isAddress(address)) {
			showNotice(t('n_bad_address'), 'long');
			return;
		}
		if (address === identity?.address) {
			showNotice(t('n_own_address'), 'long');
			return;
		}
		const waiting = contacts.find((c) => c.address === address);
		// Adding someone who already wrote to me accepts the request.
		if (waiting?.request) acceptRequest(address, false);
		else if (!waiting) {
			const typed = cleanName(newName);
			insertContact(address, typed || t('name_contact') + ' ' + address.slice(0, 6), typed !== '');
		}
		newAddress = '';
		newName = '';
		clearNotice();
		view = 'chat';
		switchChat(address);
	}

	function scanned(result: Scanned): void {
		if (appLock.held) {
			appLock.gate(() => scanned(result));
			return;
		}
		const kind = scanning;
		scanning = null;
		if (result.kind === 'link' && kind === 'link') {
			codeInput = formatLinkCode(result.code);
		} else if (result.kind === 'to' && kind === 'to') {
			newAddress = result.address;
			newName = result.name;
		} else if (result.kind === 'verify' && kind === 'verify' && active) {
			// Decided before setVerified: a second matching scan is not a first verification.
			verifyResult = scanResult(activeContact, identity?.address ?? '', result.number);
			if (verifyResult === 'match' || verifyResult === 'already') setVerified(active, true);
		}
	}

	/** Link that opens the app and adds this account as a contact. The name goes along only if shared. */
	const inviteUrl = $derived(
		identity
			? appUrl(platform.publicOrigin(), { to: identity.address, ...(sharedName ? { name: sharedName } : {}) })
			: ''
	);

	type InvitePlace = 'empty' | 'new' | 'address';
	const inviteSharer = new InviteSharer();
	let savedInviteLang = $state<InviteLang | null>(loadInviteLang());
	const inviteLang = $derived(resolveInviteLang(savedInviteLang, getLanguage()));
	const readyInviteText = $derived(inviteUrl ? inviteText(inviteLang, inviteUrl) : '');
	let inviteNotice = $state<{ place: InvitePlace; text: string } | null>(null);
	let inviteFallback = $state<{ place: InvitePlace; text: string } | null>(null);

	$effect(() => {
		view;
		curPage;
		inviteNotice = null;
		inviteFallback = null;
	});

	function pickInviteLang(lang: InviteLang): void {
		savedInviteLang = lang;
		saveInviteLang(lang);
		inviteNotice = null;
		if (inviteFallback) inviteFallback = { ...inviteFallback, text: inviteText(lang, inviteUrl) };
	}

	async function inviteSomeone(place: InvitePlace): Promise<void> {
		const text = readyInviteText;
		if (!text) return;
		inviteNotice = null;
		inviteFallback = null;
		const navShare =
			typeof navigator !== 'undefined' && typeof navigator.share === 'function'
				? navigator.share.bind(navigator)
				: undefined;
		const navCanShare =
			typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'
				? navigator.canShare.bind(navigator)
				: undefined;
		const outcome = await inviteSharer.share(text, {
			nativeShare: platform.shareText,
			webShare: navShare,
			canWebShare: navCanShare,
			copy: copyText
		});
		if (outcome === 'copied') inviteNotice = { place, text: t('invite_copied') };
		else if (outcome === 'fallback') inviteFallback = { place, text };
	}

	function selectAll(node: HTMLTextAreaElement, _text: string) {
		const run = () => {
			node.focus({ preventScroll: true });
			node.select();
			node.setSelectionRange(0, node.value.length);
		};
		run();
		return {
			update() {
				queueMicrotask(run);
			}
		};
	}

	function saveProfileForm(event: SubmitEvent): void {
		event.preventDefault();
		saveProfile($state.snapshot(profile));
		syncAll({ k: 'state', profile: $state.snapshot(profile) });
	}

	async function copyAddress(): Promise<void> {
		if (!identity) return;
		const ok = await copyText(identity.address);
		showNotice(ok ? t('n_copied') : copyFailedNotice(), ok ? 'short' : 'long');
	}

	/** What this device holds, for the backup dialog to pick from. */
	async function backupSnapshot(): Promise<Snapshot> {
		let photo: Snapshot['photo'] = null;
		if (ownPhoto) {
			const bytes = new Uint8Array(await ownPhoto.blob.arrayBuffer());
			let bin = '';
			for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			photo = { type: ownPhoto.blob.type || 'image/webp', data: btoa(bin) };
		}
		const groups = storeState() === 'failed' ? undefined : await gc?.forBackup();
		const groupPhotos: NonNullable<Snapshot['groupPhotos']> = {};
		for (const gr of groups?.groups ?? []) {
			if (gr.status !== 'active' && gr.status !== 'invited') continue;
			const gp = await loadGroupPhoto(gr.state.id);
			if (!gp) continue;
			const bytes = new Uint8Array(await gp.blob.arrayBuffer());
			let bin = '';
			for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			groupPhotos[gr.state.id] = { type: gp.blob.type || 'image/webp', data: btoa(bin) };
		}
		const peers = new Set([...contacts.map((c) => c.address), ...(groups?.groups ?? []).flatMap((g) => g.state.members)]);
		return {
			...groups,
			...(Object.keys(groupPhotos).length ? { groupPhotos } : {}),
			wire: identity ? exportNegotiated(identity.address, peers, localWireStore()) : undefined,
			photo,
			pins: $state.snapshot(pins),
			profile: $state.snapshot(profile),
			contacts: $state.snapshot(contacts).map(wireContact),
			blocked: $state.snapshot(blocked),
			muted: $state.snapshot(muted),
			chats: $state.snapshot(chats),
			settings: { receipts, live: liveOn, notify: notifyMode }
		};
	}

	function backedUp(kind: 'file' | 'code'): void {
		saveBackupInfo({ ts: Date.now(), kind });
		backupInfo = loadBackupInfo();
	}

	/** Puts a restored account in place and reloads. What the backup brings is merged into what is here. */
	async function applyRestored({ secret, content, file }: Restored): Promise<void> {
		if (!isPageWriter()) return;
		const prevSecretHex = identity ? bytesToHex(identity.secret) : '';
		const different = !!identity && prevSecretHex !== bytesToHex(secret);
		if (different) {
			replacingAccount = true;
			clearTimeout(draftSaveTimer);
			draftSaveTimer = undefined;
		}
		let oldSkip = 0;
		let oldAuto: Awaited<ReturnType<typeof auto.engine.suspend>> = null;
		let usedReplace = false;
		try {
			// A different account must not inherit the automatic backup of the old one (it would overwrite that file).
			if (different) {
				reportStore.clearPending();
				syncPendingReports();
				if (typeof loadAutoBackupSkip === 'function') oldSkip = loadAutoBackupSkip();
				if (typeof replaceAccountBackup === 'function') {
					const restoredId = identityFromSecret(secret);
					await replaceAccountBackup({
						suspend: async () => {
							if (typeof auto.engine.suspend === 'function') return await auto.engine.suspend(ERASE_DISABLE_MS);
							await auto.engine.disable(ERASE_DISABLE_MS).catch(() => {});
							return null;
						},
						saveIdentity: () => saveIdentity(restoredId),
						identityStored: () => hasStoredIdentity(bytesToHex(secret)),
						forget: async (ref) => {
							if (typeof platform?.backupTarget?.forget === 'function') await platform.backupTarget.forget(ref);
						},
						resume: async (old) => (typeof auto.engine.resume === 'function' ? auto.engine.resume(old) : false),
						oldSkip,
						saveSkip: (n) => saveAutoBackupSkip(n),
						openProtect: () => {
							if (typeof protectSkipped !== 'undefined') protectSkipped = false;
						}
					});
					usedReplace = true;
				} else {
					saveAutoBackupSkip(0);
					if (typeof auto.engine.suspend === 'function') oldAuto = await auto.engine.suspend(ERASE_DISABLE_MS);
					else await auto.engine.disable(ERASE_DISABLE_MS).catch(() => {});
				}
			}
			const mark = writeMark();
			const restoredId = identityFromSecret(secret);
			if (!usedReplace) {
				saveIdentity(restoredId);
				if (!hasStoredIdentity(bytesToHex(secret))) throw new Error('identity');
				if (different && oldAuto?.ref && typeof platform?.backupTarget?.forget === 'function') await platform.backupTarget.forget(oldAuto.ref).catch(() => {});
			}
			if (different) {
				drafts = {};
				draft = '';
				replyTo = null;
				picked = null;
				pickedCaption = '';
				draftDirtyPeer = null;
				seenQueue.clear();
				try {
					localStorage.removeItem(DRAFTS_KEY);
				} catch {}
			}
			// A different account replaces the old one: its replay windows and negotiation flags go too (keys are per account anyway).
			if (identity && identity.address !== restoredId.address) eraseWireState();
			// The device list belongs to the account that is being replaced.
			saveDevices([]);
			if (content) {
				if (content.profile) saveProfile(content.profile);
				if (content.settings) {
					saveReceipts(content.settings.receipts);
					saveTypingMode(content.settings.live ? 'live' : loadTypingMode() === 'live' ? 'typing' : loadTypingMode());
					saveNotifyMode(content.settings.notify);
				}
				if (content.contacts) saveContacts(mergeContacts($state.snapshot(contacts), content.contacts));
				if (content.blocked) saveBlocked([...new Set([...$state.snapshot(blocked), ...content.blocked])].slice(0, MAX_BLOCKED));
				if (content.muted) saveMuted([...new Set([...$state.snapshot(muted), ...content.muted])].slice(0, MAX_BLOCKED));
				if (content.pins) {
					const have = $state.snapshot(pins);
					const m = { ...have.m };
					for (const [peer, keys] of Object.entries(content.pins.m)) m[peer] = [...new Set([...(m[peer] ?? []), ...keys])].slice(0, MAX_PINS);
					savePins({ m, c: [...new Set([...have.c, ...content.pins.c])].slice(0, MAX_PINNED_CHATS) });
				}
				if (content.photo && !ownPhoto) {
					const bin = atob(content.photo.data);
					const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
					await saveOwnPhoto({ blob: new Blob([bytes], { type: content.photo.type }), hash: hashBytes(bytes) });
				}
				if (content.chats) {
					const merged = $state.snapshot(chats) as Chats;
					for (const [peer, list] of Object.entries(content.chats)) mergeMessages((merged[peer] ??= []), list);
					saveChats(merged);
				}
				if (content.wire) importNegotiated(restoredId.address, content.wire, localWireStore());
				if (content.groups?.length) {
					await restoreGroups(restoredId, new IdbGroupStore(), content.groups, content.groupChats);
					if (content.groupPhotos) {
						for (const [gid, gp] of Object.entries(content.groupPhotos)) {
							if (await loadGroupPhoto(gid)) continue;
							const bin = atob(gp.data);
							const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
							await saveGroupPhoto(gid, { blob: new Blob([bytes], { type: gp.type }), hash: hashBytes(bytes) });
						}
					}
				}
			}
			saveBackupInfo({ ts: Date.now(), kind: 'restored' });
			const stored = await flushWritesOk(mark);
			if (!stored) throw new Error('store');
			if (!isPageWriter()) throw new Error('writer');
			if (content && auto.engine.config) await auto.engine.restored();
			else if (content && file && typeof auto.engine.takeOver === 'function') {
				const took = await auto.engine.takeOver(file.bytes, file.passphrase, content, restoredId, file.place);
				if (took) saveAutoBackupSkip(0);
			}
			location.reload();
		} catch (e) {
			if (!prevSecretHex || hasStoredIdentity(prevSecretHex)) {
				replacingAccount = false;
				if (different && oldAuto && typeof auto.engine.resume === 'function') {
					const back = await auto.engine.resume(oldAuto);
					if (back) saveAutoBackupSkip(oldSkip);
					else if (typeof protectSkipped !== 'undefined') protectSkipped = false;
				} else if (different && !oldAuto && !usedReplace) {
					saveAutoBackupSkip(oldSkip);
				}
				throw e;
			}
			restoreOpen = false;
			showNotice(t('rs_apply'), 'long');
			setTimeout(() => location.reload(), ERASE_FAIL_RELOAD_MS);
		}
	}

	/**
	 * A verified contact whose stored number no longer matches the current keys (this account's key
	 * was replaced) loses the verification and gets a warning. A contact address never changes by
	 * itself, so this is the only way the keys behind a number can change.
	 */
	function revalidate(me: string): void {
		let changed = false;
		for (const c of contacts) {
			if (c.verified && c.verified !== safetyNumber(me, c.address)) {
				delete c.verified;
				c.keyChanged = true;
				changed = true;
			}
		}
		if (changed) saveContacts($state.snapshot(contacts));
	}

	function openVerify(address: string): void {
		ctx = null;
		openChat(address);
		view = 'verify';
		verifyResult = openResult(contacts.find((c) => c.address === address), identity?.address ?? '');
		clearNotice();
	}

	function setVerified(address: string, on: boolean): void {
		const contact = contacts.find((c) => c.address === address);
		if (!contact || !identity) return;
		if (on) contact.verified = safetyNumber(identity.address, address);
		else delete contact.verified;
		delete contact.keyChanged;
		saveContacts($state.snapshot(contacts));
		syncAll({ k: 'state', contacts: [wireContact($state.snapshot(contact))] });
	}

	function dismissChanged(address: string): void {
		const contact = contacts.find((c) => c.address === address);
		if (!contact) return;
		delete contact.keyChanged;
		saveContacts($state.snapshot(contacts));
	}

	async function copySafety(): Promise<void> {
		const ok = await copyText(groupSafety(activeSafety));
		showNotice(ok ? t('safety_copied') : copyFailedNotice(), ok ? 'short' : 'long');
	}

	// ── Search (local only: decrypted messages already in memory, nothing is sent anywhere) ──

	const SEARCH_DEBOUNCE_MS = 150;
	let searchOpen = $state(false);
	let searchInput = $state('');
	/** Debounced copy of searchInput; matching uses this one. */
	let searchQuery = $state('');
	let searchCur = $state(0);
	let searchMs = $state(0);
	let searchField = $state<HTMLInputElement | null>(null);
	let searchTimer: ReturnType<typeof setTimeout> | undefined;

	const searchSource = $derived<readonly { id: string; mine: boolean; text: string }[]>(
		activeGroup ? gTimeline.filter((m) => !m.sys) : activeMessages
	);

	const searchHits = $derived.by(() => {
		if (!searchOpen || !searchQuery.trim()) return [];
		return searchMessages(searchSource, searchQuery);
	});

	/** Runs one search and records how long it took (shown as data-ms on the bar, for tests). */
	function runSearch(text: string): number {
		const t0 = performance.now();
		const n = searchMessages(searchSource, text).length;
		searchMs = Math.round((performance.now() - t0) * 10) / 10;
		return n;
	}
	const searchKeys = $derived(new Set(searchHits.map(messageKey)));
	const searchCurKey = $derived(searchHits[searchCur] ? messageKey(searchHits[searchCur]) : '');

	function onSearchInput(): void {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			searchQuery = searchInput;
			searchCur = Math.max(0, runSearch(searchInput) - 1);
			void scrollToCurrent();
		}, SEARCH_DEBOUNCE_MS);
	}

	function openSearch(): void {
		menuOpen = false;
		searchOpen = true;
		void tick().then(() => searchField?.focus());
	}

	function closeSearch(): void {
		clearTimeout(searchTimer);
		searchOpen = false;
		searchInput = '';
		searchQuery = '';
		searchCur = 0;
	}

	function stepSearch(delta: number): void {
		const n = searchHits.length;
		if (!n) return;
		searchCur = (searchCur + delta + n) % n;
		void scrollToCurrent();
	}

	async function scrollToCurrent(): Promise<void> {
		cancelOpenPin();
		await tick();
		const key = searchCurKey;
		if (!key) return;
		(await bubbleOf(key))?.scrollIntoView({ block: 'center' });
	}

	function onSearchKey(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			closeSearch();
		} else if (event.key === 'Enter') {
			event.preventDefault();
			clearTimeout(searchTimer);
			if (searchQuery !== searchInput) {
				searchQuery = searchInput;
				searchCur = Math.max(0, runSearch(searchInput) - 1);
			} else stepSearch(event.shiftKey ? -1 : 1);
			void scrollToCurrent();
		}
	}

	// The search belongs to one conversation: leaving it closes the bar.
	$effect(() => {
		void active;
		untrack(closeSearch);
	});

	// Search across all conversations (chat list header).
	let gOpen = $state(false);
	let gInput = $state('');
	let gQuery = $state('');
	let gTimer: ReturnType<typeof setTimeout> | undefined;
	let gField = $state<HTMLInputElement | null>(null);
	const gResults = $derived(gQuery.trim() ? searchAll(Object.fromEntries(Object.entries(chats).filter(([a]) => !contacts.find((c) => c.address === a)?.request)), gQuery) : null);
	const nameOf = (address: string) => contacts.find((c) => c.address === address)?.name ?? shortAddress(address);

	function onGlobalInput(): void {
		clearTimeout(gTimer);
		gTimer = setTimeout(() => (gQuery = gInput), SEARCH_DEBOUNCE_MS);
	}

	function toggleGlobal(): void {
		if (gOpen) return closeGlobal();
		gOpen = true;
		void tick().then(() => gField?.focus());
	}

	function closeGlobal(): void {
		clearTimeout(gTimer);
		gOpen = false;
		gInput = '';
		gQuery = '';
	}

	/** Opens the chat of a global hit and brings the message into view. */
	async function openHit(address: string, message: Message): Promise<void> {
		suppressAutoScroll = true;
		cancelOpenPin();
		openChat(address);
		const key = messageKey(message);
		await tick();
		setTimeout(async () => {
			const target = await bubbleOf(key);
			suppressAutoScroll = false;
			if (openKey !== address) {
				// Another chat was opened meanwhile: it still has to be opened the normal way.
				if (openKey) openAgain();
				return;
			}
			positioned = true;
			if (!target) return;
			target.scrollIntoView({ block: 'center' });
			updateReading();
			highlighted = key;
			setTimeout(() => highlighted === key && (highlighted = ''), 2000);
		}, 120);
	}

	function openChat(address: string): void {
		if (appLock.held) {
			appLock.gate(() => openChat(address));
			return;
		}
		// A request has no chat: it is looked at (and accepted or removed) in Requests.
		if (contacts.find((c) => c.address === address)?.request) {
			menuOpen = false;
			view = 'requests';
			return;
		}
		view = 'chat';
		menuOpen = false;
		switchChat(address);
	}

	/** Moves a menu that was opened at the pointer back into the window, by its real size. */
	function inView(el: HTMLElement): void {
		const x = Math.min(el.offsetLeft, innerWidth - el.offsetWidth - 8);
		const y = Math.min(el.offsetTop, innerHeight - el.offsetHeight - 8);
		el.style.left = `${Math.max(8, x)}px`;
		el.style.top = `${Math.max(8, y)}px`;
	}

	/** Right click (mouse) opens the menu at the pointer; a long press on a phone opens the sheet. */
	function rowContext(event: MouseEvent, address: string): void {
		if (wide || isDesktop) return openMenu(event, address);
		event.preventDefault();
		chatSheet = address;
	}

	function openMenu(event: MouseEvent, address: string): void {
		event.preventDefault();
		menuOpen = false;
		// Keep the menu inside the window.
		ctx = {
			x: Math.min(event.clientX, window.innerWidth - 200),
			y: Math.min(event.clientY, window.innerHeight - 60),
			address
		};
	}

	/** Keyboard layer (shortcuts.svelte.ts): what each shortcut does in this page. */
	const shortcutActions: ShortcutActions = {
		ready: () => !!identity && !appLock.held && appLock.ready,
		newChat: () => openNew(),
		settings: () => toggleSettings(),
		step(delta) {
			const next = stepChatKey(chatRows.map((r) => r.key), active, delta);
			if (!next) return;
			openChat(next);
			void tick().then(() => document.querySelector('.contact.selected')?.scrollIntoView({ block: 'nearest' }));
		},
		find() {
			if (active && view === 'chat') openSearch();
		},
		focusComposer() {
			if (!active || view !== 'chat' || !composerInput) return false;
			composerInput.focus();
			return true;
		}
	};

	let fabHidden = $state(false);
	let listTop = 0;
	function onListScroll(e: Event): void {
		const y = (e.currentTarget as HTMLElement).scrollTop;
		if (Math.abs(y - listTop) > 6) fabHidden = y > listTop && y > 24;
		listTop = y;
	}
	function openNew(): void {
		view = 'new';
		menuOpen = false;
		clearNotice();
	}

	// ── Groups ──────────────────────────────────────────────────────────────────────────────

	$effect(() => {
		if (!gc) return;
		const held = appLock.held;
		const gid = activeGroup ? active : null;
		untrack(() => {
			gc?.setOpen(held ? null : gid);
			void gc?.reloadTimeline();
		});
	});

	function sysText(s: SysLine): string {
		return t(`g_sys_${s.k}` as MessageKey, { by: s.by ? gName(s.by) : '', who: s.who ? gName(s.who) : '', name: s.name ?? '' });
	}
	const gPreview = (m: GroupMessage | undefined): string => rowPreview(m, gName, sysText, attLabel(m?.att), t('you'));

	function toggleNewMenu(): void {
		newMenu = !newMenu;
		menuOpen = false;
	}
	function newChat(): void {
		newMenu = false;
		openNew();
	}
	function newGroup(): void {
		newMenu = false;
		gCreateOpen = true;
	}

	async function createGroup(name: string, picked: string[], gid: string): Promise<void> {
		if (!gc) return;
		const initialPhoto = pendingNewGroupPhoto;
		clearPendingNewGroupPhoto();
		try {
			await gc.engine.create(name, picked, {}, gid);
			gCreateOpen = false;
			openChat(gid);
			if (initialPhoto) {
				void applyGroupPhotoBlob(gid, initialPhoto.blob, initialPhoto.hash).catch(() => {});
			}
		} catch (e) {
			gCreateOpen = false;
			showNotice(t('g_err', { code: e instanceof GroupError ? e.code : 'error' }), 'long');
		}
	}

	const gUnreadOf = (gid: string) => gc?.unread[gid];

	async function acceptGroup(gid: string): Promise<void> {
		if (!gc) return;
		try {
			await gc.engine.accept(gid);
			openChat(gid);
		} catch {
			showNotice(t('g_err', { code: 'accept' }), 'long');
		}
	}

	/** Delete an invite: the others are told that I am out, then the record goes. */
	async function declineGroup(gid: string): Promise<void> {
		if (!gc) return;
		try {
			await gc.engine.leave(gid);
		} catch {
			// Already gone: nothing to tell anybody.
		}
		clearDraftFor(gid);
		cancelUploadsFor(gid);
		gc.tidy(gid);
	}

	async function blockGroupInvite(gid: string): Promise<void> {
		const rec = gc?.get(gid);
		if (!rec) return;
		const admin = rec.state.admin;
		const ok = await ask({ body: t('q_block', { name: gName(admin) }), confirm: t('block'), danger: true });
		if (!ok) return;
		if (!blocked.includes(admin)) {
			blocked = [...blocked, admin].slice(-MAX_BLOCKED);
			saveBlocked($state.snapshot(blocked));
			syncAll({ k: 'state', blocked: $state.snapshot(blocked) });
		}
		await declineGroup(gid);
	}

	/** Sends one group message (text, or a file already uploaded) and refreshes the screen. */
	async function groupDeliver(gid: string, input: { text: string; att?: Att; reply?: Reply; mentions?: string[] }): Promise<boolean> {
		if (!gc) return false;
		let m: GroupMessage;
		try {
			m = await gc.engine.sendMessage(gid, input);
		} catch (e) {
			showNotice(t('g_err', { code: e instanceof GroupError ? e.code : 'send' }), 'long');
			return false;
		}
		sentHere(gid);
		gc.last = { ...gc.last, [gid]: m };
		try {
			await gc.reloadTimeline();
			stickToBottom();
		} catch {
			// Already sent; a timeline refresh error must not trigger rollback or duplicate sends.
		}
		return true;
	}

	async function groupSend(text: string): Promise<void> {
		const g = activeGroup;
		if (!g || !gc || !canWrite(g)) return;
		const gid = g.state.id;
		if (editing) {
			const edit = editing;
			if (!text) {
				showNotice(t('n_edit_empty'), 'long');
				return;
			}
			const mine = gTimeline.find((m) => m.mine && m.id === edit.id);
			if (!mine || text === mine.text) return cancelEdit();
			if (!textFits(text)) {
				showNotice(t('n_too_large'), 'long');
				return;
			}
			if (await gc.engine.sendEdit(gid, edit.id, text)) {
				editing = null;
				editText = '';
				await gc.reloadTimeline();
			}
			return;
		}
		if (!text) return;
		if (text.length > MAX_TEXT) {
			showNotice(t('n_too_long', { max: MAX_TEXT }), 'long');
			return;
		}
		if (!textFits(text)) {
			showNotice(t('n_too_large'), 'long');
			return;
		}
		const reply = replyTo ? $state.snapshot(replyTo) : undefined;
		const mentions = parseMentions(text, gCands);
		clearDraftFor(gid);
		const ok = await groupDeliver(gid, { text, reply, mentions });
		if (!ok) restoreFailedDraft(gid, text, reply);
	}

	function startGroupEdit(message: GroupMessage): void {
		message = captionOf(groupView.albums, message);
		gMenu = null;
		if (!active || !message.mine || message.sys || message.unknown) return;
		emojiOpen = false;
		gifOpen = false;
		editing = { peer: active, id: message.id, text: message.text };
		editText = message.text;
		tick().then(() => composerInput?.focus());
	}

	function startGroupReply(message: GroupMessage): void {
		gMenu = null;
		const preview = cleanReply({ id: message.id, from: message.from, text: previewOf(message) });
		if (!preview) return;
		replyTo = preview;
		composerInput?.focus();
	}

	/** Asks before a delete. In an album also which ones: only this photo or all of it. Empty: nothing. */
	async function askDelete<T extends Message | GroupMessage>(message: T, album: T[], body: 'q_delete_me' | 'q_delete_all' | 'g_q_delete_all'): Promise<T[]> {
		const confirm = t(body === 'q_delete_me' ? 'delete_msg_me' : 'delete_msg_all');
		if (album.length < 2) return (await ask({ body: t(body), confirm, danger: true })) ? [message] : [];
		const n = album.length;
		const alt = t(message.att?.mime.startsWith('video/') ? 'del_video' : 'del_photo');
		const choice = await askChoice({ title: confirm, body: t(body === 'q_delete_me' ? 'q_album_me' : 'q_album_all', { n }), confirm: t('del_album', { n }), alt, danger: true });
		return choice === 'confirm' ? album : choice === 'alt' ? [message] : [];
	}

	async function groupDeleteMe(message: GroupMessage): Promise<void> {
		gMenu = null;
		if (!active || !gc) return;
		const gid = active;
		const list = await askDelete(message, albumOf(groupView.albums, message), 'q_delete_me');
		if (!list.length) return;
		const goneMedia = extractMessageMedia(list);
		await gc.engine.deleteForMe(gid, list.map((m) => m.id));
		dropPins(gid, list.map((m) => ({ id: m.id, mine: m.mine })));
		await gc.reloadTimeline();
		scheduleMediaGc(goneMedia);
	}

	async function groupDeleteAll(message: GroupMessage): Promise<void> {
		gMenu = null;
		if (!active || !gc || !message.mine) return;
		const gid = active;
		const list = await askDelete(message, albumOf(groupView.albums, message), 'g_q_delete_all');
		if (!list.length) return;
		const gone = await gc.engine.sendDelete(gid, list.map((m) => m.id));
		const goneMedia = extractMessageMedia(gone);
		for (const m of gone) if (m.att) void deleteRemote($state.snapshot(m.att));
		dropPins(gid, list.map((m) => ({ id: m.id, mine: true })));
		await gc.reloadTimeline();
		scheduleMediaGc(goneMedia);
	}

	function openGroupMenu(x: number, y: number, message: GroupMessage, kind: 'sheet' | 'menu' = 'menu'): void {
		if (message.sys) return;
		gMenu = { kind, x, y, message };
		if (kind === 'sheet') return;
		tick().then(() => {
			const el = gMenuEl;
			if (!el || !gMenu) return;
			// Not the bounding box: the opening animation scales it.
			const { offsetWidth: width, offsetHeight: height } = el;
			const vw = document.documentElement.clientWidth;
			const vh = document.documentElement.clientHeight;
			const nx = Math.max(8, Math.min(x, vw - width - 8));
			const ny = y + height + 8 > vh ? Math.max(8, y - height - 8) : y;
			gMenu = { ...gMenu, x: nx, y: Math.max(8, Math.min(ny, vh - height - 8)) };
			el.querySelector<HTMLElement>('button')?.focus();
		});
	}

	function groupPressStart(event: PointerEvent, message: GroupMessage): void {
		if (event.pointerType !== 'touch') return;
		clearTimeout(pressTimer);
		pressAt = { x: event.clientX, y: event.clientY };
		pressEl = event.target;
		pressTimer = setTimeout(() => {
			platform.haptic?.();
			openGroupMenu(pressAt.x, pressAt.y, message, 'sheet');
		}, 450);
	}

	function groupContext(e: MouseEvent, message: GroupMessage): void {
		const type = (e as PointerEvent).pointerType;
		if (type === 'touch' || (!type && matchMedia('(pointer: coarse)').matches)) return void e.preventDefault();
		if (getSelection()?.toString() || (e.target as Element | null)?.closest?.('a, input, textarea, [contenteditable]')) return;
		e.preventDefault();
		openGroupMenu(e.clientX, e.clientY, message, 'menu');
	}

	async function copyGroupMessage(message: GroupMessage): Promise<void> {
		gMenu = null;
		try {
			await navigator.clipboard.writeText(message.text);
			showNotice(t('dl_copied'));
		} catch {
			// Clipboard blocked: the text stays selectable on a mouse device.
		}
	}

	/** The newest member copy state of my own message: any failure shows, then any pending, else sent. */
	function groupState(m: GroupMessage): 'sent' | 'pending' | 'failed' {
		const states = Object.values(m.to ?? {});
		if (states.includes('failed')) return 'failed';
		return states.includes('pending') ? 'pending' : 'sent';
	}

	function announceGroup(rec: GroupRecord, m: GroupMessage, notify: Notify): void {
		if (blocked.includes(m.from)) return;
		const sender = gName(m.from);
		const mention = notify === 'mention';
		const note = noteText('chat-' + rec.state.id, m.from, m);
		if (!note) return;
		const { text, ...how } = note;
		platform.notifier.show({
			...how,
			tag: 'chat-' + rec.state.id,
			title: appLock.on || appLock.held || notifyMode === 'generic' ? 'MIGA' : rec.state.name,
			body: lockNoteBody(appLock.on || appLock.held || notifyMode === 'generic', mention ? t('g_notif_mention', { name: sender }) : notifyMode === 'full' ? oneLine(`${sender}: ${text}`).slice(0, 140) : t('notif_new_message'), t('notif_new_message')),
			onClick: () => {
				window.focus();
				openChat(rec.state.id);
			}
		});
	}

	// Mentions: the picker follows the caret; arrows, Enter/Tab and Escape work from the keyboard.
	function trackCaret(): void {
		caret = composerInput?.selectionStart ?? draft.length;
	}
	function pickMention(address: string): void {
		const c = gCands.find((x) => x.address === address);
		if (!c || !mq) return;
		const r = insertMention(draft, mq.start, caret, c.name);
		draft = r.text;
		mentionIdx = 0;
		tick().then(() => {
			composerInput?.focus();
			composerInput?.setSelectionRange(r.caret, r.caret);
			caret = r.caret;
		});
	}
	function onGroupComposerKey(e: KeyboardEvent): void {
		if (!pageLive || e.isComposing || e.keyCode === 229) return;
		if (mItems.length) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				mentionIdx = (mentionIdx + (e.key === 'ArrowDown' ? 1 : -1) + mItems.length) % mItems.length;
				return;
			}
			if ((e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
				e.preventDefault();
				return pickMention(mItems[Math.min(mentionIdx, mItems.length - 1)].address);
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				mentionOff = mq?.start ?? -1;
				return;
			}
		}
		onComposerKey(e);
	}
	$effect(() => {
		void mq?.query;
		mentionIdx = 0;
		if (!mq) mentionOff = -1;
	});

	/** Group settings actions (admin). Each one returns when the new signed state is stored. */
	async function groupMemberAction(action: MemberAction, address: string): Promise<void> {
		const gid = active;
		if (!gid || !gc) return;
		try {
			if (action === 'remove') await gc.engine.remove(gid, address);
			else if (action === 'ban') await gc.engine.ban(gid, address);
			else await gc.engine.transferAdmin(gid, address);
		} catch (e) {
			showNotice(t('g_err', { code: e instanceof GroupError ? e.code : 'error' }), 'long');
		}
	}
	async function groupLeave(): Promise<void> {
		const gid = active;
		if (!gid || !gc) return;
		try {
			await gc.engine.leave(gid);
		} catch (e) {
			showNotice(t('g_err', { code: e instanceof GroupError ? e.code : 'error' }), 'long');
			return;
		}
		gSettingsOpen = false;
		clearDraftFor(gid);
		cancelUploadsFor(gid);
		switchChat(null);
		setGroupPhotoUrl(gid, null);
		void clearGroupPhoto(gid);
		gc.tidy(gid);
	}
	async function groupDelete(): Promise<void> {
		const gid = active;
		if (!gid || !gc) return;
		gSettingsOpen = false;
		clearDraftFor(gid);
		cancelUploadsFor(gid);
		switchChat(null);
		setGroupPhotoUrl(gid, null);
		await clearGroupPhoto(gid);
		const msgs = await gc.store.listMessages(gid).catch(() => []);
		const goneMedia = extractMessageMedia(msgs);
		await gc.engine.deleteLocal(gid);
		const nextLast = { ...gc.last };
		delete nextLast[gid];
		gc.last = nextLast;
		gc.records = gc.engine.list();
		gc.clearUnread(gid);
		scheduleMediaGc(goneMedia);
	}

	// ── Message requests ────────────────────────────────────────────────────────────────

	/** Accept: the chat moves to the chat list, and only now the sender gets "delivered" for what it sent. */
	function acceptRequest(address: string, open = true): void {
		const contact = contacts.find((c) => c.address === address);
		if (!contact?.request) return;
		delete contact.request;
		delete contact.unverified;
		if (!contact.added) contact.added = Date.now();
		const list = chats[address] ?? [];
		const unseen = list.filter((m) => !m.mine && !m.seen).length;
		if (unseen) {
			unread[address] = unseen;
			saveUnread($state.snapshot(unread));
		}
		for (const m of list) if (!m.mine) queueAck(address, m.id);
		flushAcks();
		persist();
		syncAll({ k: 'accept', peer: address });
		syncAll({ k: 'state', contacts: [wireContact($state.snapshot(contact))] });
		if (open) openChat(address);
	}

	/** Delete: the request and its messages are removed here and on my other devices. Writing again makes a new request. */
	function denyRequest(address: string): void {
		if (!contacts.find((c) => c.address === address)?.request) return;
		const goneMedia = extractMessageMedia(chats[address] ?? []);
		contacts = contacts.filter((c) => c.address !== address);
		delete chats[address];
		clearUnread(address);
		clearDraftFor(address);
		cancelUploadsFor(address);
		rememberDeletes([{ c: address, s: 'k', ts: Date.now() }]);
		persist(goneMedia);
	}

	/** Block: asks first, then the address is blocked everywhere and its request disappears. */
	async function blockRequest(address: string): Promise<void> {
		const contact = contacts.find((c) => c.address === address);
		if (!contact?.request) return;
		const ok = await ask({
			body: t('q_block', { name: shortAddress(address) }),
			confirm: t('block'),
			danger: true
		});
		if (!ok) return;
		if (!blocked.includes(address)) {
			blocked = [...blocked, address].slice(-MAX_BLOCKED);
			clearDraftFor(address);
			cancelUploadsFor(address);
			saveBlocked($state.snapshot(blocked));
			syncAll({ k: 'state', blocked: $state.snapshot(blocked) });
		}
		denyRequest(address);
	}

	function setStrict(on: boolean): void {
		strict = on;
		saveStrict(on);
	}

	/** Clears the messages of one conversation on this device only; the contact stays. */
	// ── Pins (local to my devices, never sent to the other person) ───────────────────────

	function savePinsAndSync(): void {
		const snapshot = $state.snapshot(pins);
		savePins(snapshot);
		syncAll({ k: 'state', pins: snapshot });
	}

	const pinnedNow = (m: { id: string; mine: boolean }) => isPinned(pins.m, active ?? '', pinKey(m));

	function toggleMessagePin(message: { id: string; mine: boolean }): void {
		msgMenu = null;
		gMenu = null;
		if (!active) return;
		togglePin(pins.m, active, pinKey(message));
		pinCursor = 0;
		savePinsAndSync();
	}

	function unpinMessage(peer: string, key: string): void {
		if (unpin(pins.m, peer, key)) {
			pinCursor = 0;
			savePinsAndSync();
		}
	}

	/** Deleted messages lose their pin. Returns nothing; the pins sync with the delete. */
	function dropPins(peer: string, items: { id: string; mine: boolean }[]): void {
		let changed = false;
		for (const i of items) changed = unpin(pins.m, peer, pinKey(i)) || changed;
		if (changed) savePins($state.snapshot(pins));
	}

	/** Safety net: a pin whose message is gone (and no history copy is running) is dropped. */
	$effect(() => {
		const peer = active;
		if (!peer || hx || !pins.m[peer]) return;
		const have = new Set(pinSource.map(pinKey));
		if (prunePins(pins.m, peer, have)) untrack(() => savePins($state.snapshot(pins)));
	});

	/** Tap on the bar: jump to the shown pin, then the next tap goes to the next one. */
	function jumpToPin(): void {
		const list = pinnedMsgs;
		if (!list.length) return;
		const m = list[pinCursor % list.length];
		void jumpToKey(pinKey(m));
		pinCursor = (pinCursor + 1) % list.length;
	}

	function togglePinnedChat(address: string): void {
		menuOpen = false;
		ctx = null;
		chatSheet = null;
		pins.c = pins.c.filter((a) => contacts.some((c) => c.address === a) || gc?.get(a));
		toggleChatPin(pins.c, address);
		savePinsAndSync();
	}

	async function deleteConversation(address: string): Promise<void> {
		menuOpen = false;
		ctx = null;
		const contact = contacts.find((c) => c.address === address);
		if (!contact) return;
		const ok = await ask({
			body: t('q_delete_chat', { name: contact.name }),
			confirm: t('delete_chat'),
			danger: true
		});
		if (!ok) return;
		const goneMedia = extractMessageMedia(chats[address] ?? []);
		delete chats[address];
		if (pins.m[address]) {
			delete pins.m[address];
			savePins($state.snapshot(pins));
		}
		clearUnread(address);
		clearDraftFor(address);
		cancelUploadsFor(address);
		rememberDeletes([{ c: address, s: 'c', ts: Date.now() }]);
		persist(goneMedia);
	}

	function clearUnread(address: string): void {
		if (!unread[address]) return;
		delete unread[address];
		saveUnread($state.snapshot(unread));
	}

	/** Blocks or unblocks an address, here and on the linked devices. A blocked address stays blocked after its contact is deleted. */
	async function toggleBlock(address: string): Promise<void> {
		menuOpen = false;
		ctx = null;
		const contact = contacts.find((c) => c.address === address);
		const name = contact?.name ?? gName(address);
		if (!blocked.includes(address)) {
			const ok = await ask({
				body: t('q_block', { name }),
				confirm: t('block'),
				danger: true
			});
			if (!ok) return;
			blocked = [...blocked, address].slice(-MAX_BLOCKED);
			clearDraftFor(address);
			cancelUploadsFor(address);
		} else {
			blocked = blocked.filter((a) => a !== address);
		}
		saveBlocked($state.snapshot(blocked));
		syncAll({ k: 'state', blocked: $state.snapshot(blocked) });
	}

	/** Opens the in-app report sheet (0.10.22) from a message, contact, group member or request. */
	function openReport(opts: {
		target: string;
		kind: ReportEntryKind;
		chatId?: string;
		groupId?: string;
		messageId?: string;
	}): void {
		menuOpen = false;
		ctx = null;
		msgMenu = null;
		gMenu = null;
		reportCtx = opts;
	}

	async function blockReportedAddress(address: string): Promise<void> {
		if (!blocked.includes(address)) {
			// Keep the newest entries: the address just blocked must not be the one dropped when the list is full.
			blocked = [...blocked, address].slice(-MAX_BLOCKED);
			clearDraftFor(address);
			cancelUploadsFor(address);
			saveBlocked($state.snapshot(blocked));
			syncAll({ k: 'state', blocked: $state.snapshot(blocked) });
			denyRequest(address);
			for (const g of [...gInvites]) if (g.state.admin === address) await declineGroup(g.state.id);
		}
	}

	/** Plain site links: a packaged app hands them to the system browser, its own web view never leaves the app. */
	function leaveApp(e: MouseEvent & { currentTarget: HTMLAnchorElement }): void {
		if (!platform.packaged) return;
		e.preventDefault();
		platform.openExternal(e.currentTarget.href);
	}

	/** Removes the contact and its conversation from this device. */
	async function deleteContact(address: string): Promise<void> {
		menuOpen = false;
		ctx = null;
		const contact = contacts.find((c) => c.address === address);
		if (!contact) return;
		const ok = await ask({
			body: t('q_delete_contact', { name: contact.name }),
			confirm: t('delete_contact'),
			danger: true
		});
		if (!ok) return;
		const goneMedia = extractMessageMedia(chats[address] ?? []);
		contacts = contacts.filter((c) => c.address !== address);
		delete chats[address];
		clearUnread(address);
		clearDraftFor(address);
		cancelUploadsFor(address);
		rememberDeletes([{ c: address, s: 'k', ts: Date.now() }]);
		persist(goneMedia);
		if (active === address) switchChat(null);
	}

	function openMsgMenu(x: number, y: number, message: Message, kind: 'sheet' | 'menu' = 'menu'): void {
		msgMenu = { kind, x, y, message, at: Date.now() };
		if (kind === 'sheet') return;
		// Clamp with the menu's real size, measured once it is on screen.
		tick().then(() => {
			const el = msgMenuEl;
			if (!el || !msgMenu) return;
			// Not the bounding box: the opening animation scales it.
			const { offsetWidth: width, offsetHeight: height } = el;
			const vw = document.documentElement.clientWidth;
			const vh = document.documentElement.clientHeight;
			// Keep the menu inside the window, and open upwards when there is no room below the anchor.
			const nx = Math.max(8, Math.min(x, vw - width - 8));
			const ny = y + height + 8 > vh ? Math.max(8, y - height - 8) : y;
			msgMenu = { ...msgMenu, x: nx, y: Math.max(8, Math.min(ny, vh - height - 8)) };
			el.querySelector<HTMLElement>('button')?.focus();
		});
	}

	async function deleteForMe(message: Message): Promise<void> {
		msgMenu = null;
		if (!active) return;
		const peer = active;
		const list = await askDelete(message, albumOf(chatView.albums, message), 'q_delete_me');
		const items = list.map((m) => ({ id: m.id, mine: m.mine }));
		if (!items.length) return;
		const goneMedia = extractMessageMedia(list);
		if (chats[peer]) {
			setRemaining(peer, afterDelete(chats[peer], unread[peer] ?? 0, (x) => items.some((i) => !i.mine && i.id === x.id)));
			if (removeMessages(chats[peer], items)) persist(goneMedia);
		}
		dropPins(peer, items);
		rememberDeletes(items.map((i) => ({ c: peer, s: 'm' as const, id: i.id, mine: i.mine, ts: Date.now() })));
	}

	async function deleteForEveryone(message: Message): Promise<void> {
		msgMenu = null;
		if (!active || !identity || !message.mine) return;
		const peer = active;
		const list = $state.snapshot(await askDelete(message, albumOf(chatView.albums, message), 'q_delete_all')) as Message[];
		if (!list.length) return;
		// The request goes first; without a relay connection nothing is deleted anywhere.
		if (!sendCtl(peer, (mid) => encryptDelete(identity!, peer, mid, list.map((m) => m.id)))) {
			showNotice(t('n_delete_offline'), 'long');
			return;
		}
		// Also pull the original back if it is still waiting on the relay (the peer is offline).
		for (const m of list) controls.run(() => relay?.unsend(peer, m.id));
		// The attachment itself too: only the sender holds the delete token.
		for (const m of list) {
			if (m.att) void deleteRemote(m.att);
			if (m.preview?.img) void deleteRemote(m.preview.img);
		}
		const goneMedia = extractMessageMedia(list);
		const items = list.map((m) => ({ id: m.id, mine: true }));
		if (chats[peer] && removeMessages(chats[peer], items)) persist(goneMedia);
		dropPins(peer, items);
		rememberDeletes(items.map((i) => ({ c: peer, s: 'm' as const, id: i.id, mine: i.mine, ts: Date.now() })));
	}

	/** From the message menu: close it first, the message is passed by value. Reading the menu's own
	 * state after clearing it (as a `{@const}` inside the menu block does) throws and ends in the error page. */
	function reply(message: Message): void {
		msgMenu = null;
		startReply(message);
	}

	function startReply(message: Message): void {
		if (!active || !identity) return;
		const preview = cleanReply({
			id: message.id,
			from: message.mine ? identity.address : active,
			text: previewOf(message)
		});
		if (!preview) return;
		replyTo = preview;
		composerInput?.focus();
	}

	/** Who wrote a quoted message: "You" for our own account, else the contact's name. */
	function quoteName(from: string): string {
		if (from === identity?.address) return t('you');
		return contacts.find((c) => c.address === from)?.name ?? gc?.sharedNames[from] ?? shortAddress(from);
	}

	/** Scrolls to the original and flashes it. Does nothing when it is no longer in this chat. */
	function jumpTo(reply: Reply): void {
		void jumpToKey((reply.from === identity?.address ? 'm' : 't') + reply.id);
	}

	async function jumpToKey(key: string): Promise<void> {
		cancelOpenPin();
		const target = await bubbleOf(key);
		if (!openKey || !target?.isConnected) return;
		target.scrollIntoView({ block: 'center' });
		highlighted = key;
		setTimeout(() => highlighted === key && (highlighted = ''), 1500);
	}

	// Touch: holding a bubble gives a light tick and opens the action sheet. Scrolling or a drag of more than a few pixels cancels it.
	let pressTimer: ReturnType<typeof setTimeout> | undefined;
	let pressAt = { x: 0, y: 0 };
	/** Where the last touch began: inside an album the held, clicked or swiped photo is meant, not the whole block. */
	let pressEl: EventTarget | null = null;
	function photoAt<T extends Message | GroupMessage>(el: EventTarget | null, message: T, album?: T[]): T {
		const key = album && (el as Element | null)?.closest?.<HTMLElement>('[data-photo]')?.dataset.photo;
		return album?.find((m) => itemKey(m) === key) ?? message;
	}
	/** What an album's foot tells: its worst photo (failed, waiting, sent, delivered, read). */
	function worstOf(message: Message, album?: Message[]): Message {
		const rank = (m: Message) => (m.state === 'failed' ? 0 : m.state === 'pending' ? 1 : m.delivery === 'read' ? 4 : m.delivery === 'delivered' ? 3 : 2);
		return [...(album ?? [message])].sort((a, b) => rank(a) - rank(b))[0];
	}
	function worstOfGroup(message: GroupMessage, album: GroupMessage[] = [message]): 'sent' | 'pending' | 'failed' {
		const states = album.map(groupState);
		return states.includes('failed') ? 'failed' : states.includes('pending') ? 'pending' : 'sent';
	}
	function pressStart(event: PointerEvent, message: Message): void {
		if (event.pointerType !== 'touch') return;
		clearTimeout(pressTimer);
		pressAt = { x: event.clientX, y: event.clientY };
		pressEl = event.target;
		pressTimer = setTimeout(() => {
			platform.haptic?.();
			openMsgMenu(pressAt.x, pressAt.y, message, 'sheet');
		}, 450);
	}
	const pressEnd = () => clearTimeout(pressTimer);

	// Touch: holding a chat row opens its sheet (pin, mute). The click that follows the release is swallowed.
	let rowTimer: ReturnType<typeof setTimeout> | undefined;
	let rowHeld = false;
	let rowAt = { x: 0, y: 0 };
	function rowPressStart(e: PointerEvent, address: string): void {
		if (e.pointerType !== 'touch') return;
		rowHeld = false;
		rowAt = { x: e.clientX, y: e.clientY };
		clearTimeout(rowTimer);
		rowTimer = setTimeout(() => {
			rowHeld = true;
			platform.haptic?.();
			chatSheet = address;
		}, 450);
	}
	const rowPressEnd = () => clearTimeout(rowTimer);
	function rowPressMove(e: PointerEvent): void {
		if (Math.hypot(e.clientX - rowAt.x, e.clientY - rowAt.y) > 10) rowPressEnd();
	}
	function rowClick(address: string): void {
		if (rowHeld) {
			rowHeld = false;
			return;
		}
		openChat(address);
	}
	function pressMove(event: PointerEvent): void {
		if (Math.hypot(event.clientX - pressAt.x, event.clientY - pressAt.y) > 10) pressEnd();
	}

	/** Right-click with a mouse opens the same actions at the cursor. Touch is handled by the long-press; inputs, links and selected text keep the browser's own menu. */
	function msgContext(e: MouseEvent, message: Message): void {
		const type = (e as PointerEvent).pointerType;
		if (type === 'touch' || (!type && matchMedia('(pointer: coarse)').matches)) {
			e.preventDefault();
			return;
		}
		if (getSelection()?.toString() || (e.target as Element | null)?.closest?.('a, input, textarea, [contenteditable]')) return;
		e.preventDefault();
		openMsgMenu(e.clientX, e.clientY, message, 'menu');
	}

	async function copyMessage(message: Message): Promise<void> {
		msgMenu = null;
		const ok = await copyText(message.text);
		showNotice(ok ? t('dl_copied') : copyFailedNotice(), ok ? 'short' : 'long');
	}

	/** Arrow keys move inside the open message menu. */
	function menuKey(e: KeyboardEvent): void {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('button')];
		const i = items.indexOf(document.activeElement as HTMLElement);
		items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
		e.preventDefault();
	}

	const initial = (name: string) => [...name.trim()][0] ?? '?';
	const shortAddress = (a: string) => a.slice(0, 8) + '…' + a.slice(-6);
	/** Times follow the app language: 24 hour for Turkish and Turkmen. */
	const timeOf = (ts: number) =>
		new Date(ts).toLocaleTimeString(getLanguage() === 'en' ? [] : getLanguage() === 'tk' ? 'tr' : getLanguage(), {
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: getLanguage() === 'en' ? undefined : 'h23'
		});
	/** The chat list: the time today, the weekday within a week, else the date. */
	const listTime = (ts: number): string => {
		if (sameDay(ts, Date.now())) return timeOf(ts);
		const lang = getLanguage() === 'en' ? [] : getLanguage() === 'tk' ? 'tr' : getLanguage();
		return Date.now() - ts < 6 * 86_400_000 ? new Date(ts).toLocaleDateString(lang, { weekday: 'short' }) : new Date(ts).toLocaleDateString(lang, { day: 'numeric', month: 'short' });
	};
	const dateOf = (ts: number) => new Date(ts).toLocaleDateString(getLanguage() === 'en' ? [] : getLanguage() === 'tk' ? 'tr' : getLanguage());
	const sameDay = (a: number, b: number): boolean => {
		const da = new Date(a);
		const db = new Date(b);
		return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
	};
	const dateLabel = (ts: number): string => {
		const now = new Date();
		const d = new Date(ts);
		if (sameDay(ts, now.getTime())) return t('date_today');
		const yest = new Date(now);
		yest.setDate(now.getDate() - 1);
		if (sameDay(ts, yest.getTime())) return t('date_yesterday');
		const locale = getLanguage() === 'en' ? [] : getLanguage() === 'tk' ? 'tr' : getLanguage();
		return d.toLocaleDateString(locale, {
			month: 'short',
			day: 'numeric',
			...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {})
		});
	};
	const stateLabel = (state: Message['state']) =>
		state === 'received' ? '' : t(`state_${state}`);
	/** Tick level of an own, sent message. Read is only shown while read receipts are on. */
	const tickLevel = (m: Message): 'sent' | 'delivered' | 'read' =>
		m.delivery === 'read' && receipts ? 'read' : m.delivery ? 'delivered' : 'sent';
</script>

{#snippet unreadLine()}
	<div class="unread-line" data-unread-line role="separator" aria-label={t('unread_messages')}>{t('unread_messages')}</div>
{/snippet}

{#snippet jumpButton()}
	{#if farFromBottom}
		<div class="jump-wrap">
			<button type="button" class="jump" title={t('jump_latest')} aria-label={belowCount ? t('jump_latest') + ', ' + t('unread_count', { n: belowCount }) : t('jump_latest')} onclick={jumpToLatest}>
				<Icon name="chevron-down" size={22} />
				{#if belowCount}<span class="jump-count" aria-hidden="true">{belowCount > 99 ? '99+' : belowCount}</span>{/if}
			</button>
		</div>
	{/if}
{/snippet}

<svelte:head>
	<title>MIGA</title>
</svelte:head>

{#snippet composerArea(address: string, group: boolean)}
	{@const isOff = !group && blocked.includes(address)}
				<div class="chat-notice-anchor" role="status" aria-live="polite">
					{#if notice && whereNoticeShows(view, active) === 'chat'}
						<button type="button" class="chat-notice" data-chat-notice title={t('close')} aria-label="{notice}. {t('close')}" onclick={clearNotice}>{notice}</button>
					{/if}
				</div>
				{#if replyTo && !editing}
					<div class="replybar">
						<div class="quote-text">
							<strong>{replyTo.from === identity?.address ? t('replying_to_self') : t('replying_to', { name: quoteName(replyTo.from) })}</strong>
							<span>{replyTo.text}</span>
						</div>
						<button type="button" aria-label={t('cancel_reply')} title={t('cancel_reply')} onclick={() => (replyTo = null)}><Icon name="close" size={16} /></button>
					</div>
				{/if}
				{#if editing}
					<div class="replybar editbar">
						<div class="quote-text">
							<strong>{t('editing_msg')}</strong>
							<span>{editing.text}</span>
						</div>
						<button type="button" aria-label={t('cancel_edit')} title={t('cancel_edit')} onclick={cancelEdit}><Icon name="close" size={16} /></button>
					</div>
				{/if}
				{#if powBusy.includes(address)}
					<p class="pow-note" role="status"><i class="pow-spin" aria-hidden="true"></i>{t('pow_preparing')}</p>
				{/if}
				{#if emojiOpen && EmojiPicker && !isOff}
					<EmojiPicker onpick={insertEmoji} />
				{/if}
				{#if gifOpen && GifPanel && !isOff}
					<GifPanel onsend={sendGif} onnotice={showGifNotice} />
				{/if}
				{#if (emojiOpen || gifOpen) && !isOff}
					<div class="picker-bar" role="tablist" aria-label={t('picker_btn')}>
						<button type="button" role="tab" class="ptab" class:on={emojiOpen} aria-selected={emojiOpen} aria-label={t('emoji_btn')} title={t('emoji_btn')} onclick={() => showPicker('emoji')}>
							<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
								<circle cx="12" cy="12" r="9" />
								<path d="M8.5 14a4 4 0 0 0 7 0" />
								<path d="M9 9.5h.01M15 9.5h.01" />
							</svg>
						</button>
						<button type="button" role="tab" class="ptab gif" class:on={gifOpen} aria-selected={gifOpen} aria-label={t('gif_btn')} title={t('gif_btn')} disabled={!!editing} onclick={() => showPicker('gif')}>GIF</button>
						<span class="grow"></span>
						{#if emojiOpen}
							<button type="button" class="ptab" aria-label={t('picker_backspace')} title={t('picker_backspace')} onclick={pickerBackspace}>
								<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
									<path d="M21 5H9l-6 7 6 7h12z" />
									<path d="M13 9.5l5 5M18 9.5l-5 5" />
								</svg>
							</button>
						{/if}
					</div>
				{/if}
				{#if group && activeGroup && !canWrite(activeGroup)}
					<div class="replybar blocked-bar" data-not-member>
						<div class="quote-text"><span>{t('g_not_member')}</span></div>
					</div>
				{:else if isOff}
					<div class="replybar blocked-bar">
						<div class="quote-text"><span>{t('blocked_banner')}</span></div>
						<button type="button" onclick={() => toggleBlock(address)}>{t('unblock')}</button>
					</div>
				{:else}
				{#if group && mItems.length}<MentionPicker items={mItems} index={mentionIdx} onpick={pickMention} />{/if}
				{#if attError}<p class="att-error" role="alert">{attError}</p>{/if}
				{#if draftPreview && !group}
					<div class="prevbar"><LinkCard preview={draftPreview.preview} src={draftPreview.src} onremove={removeDraftPreview} /></div>
				{/if}
				{@const rec = recorderFor(address)}
				{#key address}
					<VoiceBar {rec} onsend={(file) => sendVoice(address, file)} />
				{/key}
				<form class="composer" style:display={rec.state === 'idle' ? null : 'none'} onsubmit={sendMessage}>
					<div class="composer-pill">
						<button type="button" class="attach-btn" aria-label={t('att_btn')} title={t('att_btn')} disabled={!!editing} onclick={pickFiles}>
							<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
								<path d="M21 12.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l9-9a3.7 3.7 0 0 1 5.2 5.2l-9 9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2" />
							</svg>
						</button>
						<textarea class="composer-input" rows="1" bind:this={composerInput} bind:value={() => (editing ? editText : draft), (v) => { if (editing) editText = v; else draft = v; }} oninput={() => (growComposer(), group && trackCaret())} onkeyup={() => group && trackCaret()} onclick={() => group && trackCaret()} onkeydown={group ? onGroupComposerKey : onComposerKey} onfocus={() => (composerFocused = true)} onblur={() => (composerFocused = false)} onpaste={onPaste} placeholder={t('ph_message')} aria-label={t('ph_message')} enterkeyhint={enterSends ? 'send' : 'enter'} autocomplete="off" autocapitalize="sentences" maxlength={MAX_TEXT}></textarea>
						<button
							type="button"
							class="emoji-btn"
							aria-label={t('picker_btn')}
							title={t('picker_btn')}
							aria-haspopup="dialog"
							aria-expanded={emojiOpen || gifOpen}
							onclick={togglePicker}
						>
							<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
								<circle cx="12" cy="12" r="9" />
								<path d="M8.5 14a4 4 0 0 0 7 0" />
								<path d="M9 9.5h.01M15 9.5h.01" />
							</svg>
						</button>
					</div>
					{#if !draft.trim() && !editing && canRecord()}
						<button type="button" class="ibtn primary send-btn" data-mic title={t('voice_rec')} aria-label={t('voice_rec')} onclick={() => rec.start()}><Icon name="mic" size={22} /></button>
					{:else}
					<button
						type="submit"
						class="ibtn primary send-btn"
						onmousedown={(e) => e.preventDefault()}
						title={editing ? t('save_edit') : t('send')}
						aria-label={editing ? t('save_edit') : t('send')}
						disabled={!draft.trim() && !editing}
					>
						<Icon name={editing ? 'check' : 'send'} size={22} />
					</button>
					{/if}
				</form>
				{/if}
{/snippet}

{#snippet albumUploads()}
	{@const waiting = uploads.filter((u) => u.peer === active && u.album)}
	{#each new Set(waiting.map((u) => u.album?.id)) as id (id)}
		{@const items = waiting.filter((u) => u.album?.id === id)}
		<div class="bubble mine uploading" data-upload-album={items.length}>
			<Album items={items.map((u) => ({ ...u, id: u.key, mine: true, state: '', up: u }))}>
				{#snippet tile({ up: u })}
					<UploadPhoto {u} tile onretry={() => sendUpload(u.key)} oncancel={() => cancelUpload(u.key)} onsize={(w, h) => sizeUpload(u.key, w, h)} />
				{/snippet}
			</Album>
			{#if items[0].caption}<p class="selectable">{items[0].caption}</p>{/if}
		</div>
	{/each}
{/snippet}

{#snippet chatSearchBar()}
	{#if searchOpen}
		<div class="searchbar" role="search" data-ms={searchMs}>
			<input
				bind:this={searchField}
				bind:value={searchInput}
				type="search"
				autocomplete="off"
				placeholder={t('search_placeholder')}
				aria-label={t('search_placeholder')}
				oninput={onSearchInput}
				onkeydown={onSearchKey}
			/>
			<span class="count" aria-live="polite" data-count={searchHits.length}>
				{#if !searchQuery.trim()}{:else if searchHits.length}{searchCur + 1} / {searchHits.length}{:else}{t('search_none')}{/if}
			</span>
			<button type="button" class="ibtn" data-search-prev title={t('search_prev')} aria-label={t('search_prev')} disabled={!searchHits.length} onclick={() => stepSearch(-1)}><Icon name="chevron-up" /></button>
			<button type="button" class="ibtn" data-search-next title={t('search_next')} aria-label={t('search_next')} disabled={!searchHits.length} onclick={() => stepSearch(1)}><Icon name="chevron-down" /></button>
			<button type="button" class="ibtn" data-search-close title={t('search_close')} aria-label={t('search_close')} onclick={closeSearch}><Icon name="close" /></button>
		</div>
	{/if}
{/snippet}

{#snippet verifiedMark(size: number)}
	<span class="verified-mark" title={t('safety_verified')}>
		<svg viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={t('safety_verified')} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z" />
			<path d="M8.5 12l2.5 2.5 4.5-5" />
		</svg>
	</span>
{/snippet}

{#snippet marks(address: string, quiet: boolean, count: number, at = false)}
	<span class="marks">
		{#if at}<span class="badge at" data-mention-badge aria-label={t('g_mention_badge')} title={t('g_mention_badge')}>@</span>{/if}
		{#if count}
			<span class="badge" class:quiet data-unread={count} aria-label={t('unread_count', { n: count })}>{count > 99 ? '99+' : count}</span>
		{:else if pins.c.includes(address)}
			<span class="pin-mark" role="img" aria-label={t('pinned_chat')} title={t('pinned_chat')}><Icon name="pin" size={14} /></span>
		{/if}
	</span>
{/snippet}

{#snippet muteMark()}
	<svg class="mute-icon" viewBox="0 0 24 24" width="13" height="13" role="img" aria-label={t('muted_label')} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		<title>{t('muted_label')}</title>
		<path d="M6 8a6 6 0 0 1 9.3-5M18 8c0 3 .7 5 2 7H5M10 21a2 2 0 0 0 4 0M3 3l18 18" />
	</svg>
{/snippet}

{#snippet typingText(text: string)}
	<small class="typing-sub" data-typing>{text}<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span></small>
{/snippet}

{#snippet ticks(level: 'sent' | 'delivered' | 'read')}
	<span class="ticks {level}" data-level={level} role="img" aria-label={t(`state_${level}`)} title={t(`state_${level}`)}>
		<svg viewBox="0 0 24 18" width="16" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<path d="M3 10l4 4 10-10" />
			{#if level !== 'sent'}<path d="M10 10l4 4 8-8" />{/if}
		</svg>
	</span>
{/snippet}

<!-- Two lines, the same for people and groups: name and time, then the last message and the unread count. -->
{#snippet contactRow(contact: Contact)}
	{@const address = contact.address}
	{@const last = chats[address]?.at(-1)}
	{@const rowDraft = view === 'chat' && address === active ? '' : formatDraftPreview(drafts[address])}
	<li>
		<button
			type="button"
			class="contact"
			class:selected={view === 'chat' && address === active}
			onclick={() => rowClick(address)}
			oncontextmenu={(e) => rowContext(e, address)}
			onpointerdown={(e) => rowPressStart(e, address)}
			onpointerup={rowPressEnd}
			onpointercancel={rowPressEnd}
			onpointermove={rowPressMove}
		>
			<span class="avatar" aria-hidden="true"><img src={avSrc(address)} alt="" class:px={!photoUrls[address]} /></span>
			<span class="line1">
				<strong><span class="row-name">{contact.name}</span>{#if contact.verified}{@render verifiedMark(14)}{/if}{#if muted.includes(address)}{@render muteMark()}{/if}</strong>
				{#if last}<small class="when">{#if last.mine && last.state === 'sent'}{@render ticks(tickLevel(last))}{/if}{listTime(last.ts)}</small>{/if}
			</span>
			<span class="line2">
				{#if typingIn[address]}{@render typingText(t('typing_now'))}{:else if rowDraft}<small class="row-draft" data-draft>{t('draft_row', { text: rowDraft })}</small>{:else}<small>{last ? previewOf(last) : shortAddress(address)}</small>{/if}
				{@render marks(address, muted.includes(address), unread[address] ?? 0)}
			</span>
		</button>
	</li>
{/snippet}

{#snippet groupRow(g: GroupRecord)}
	{@const gid = g.state.id}
	{@const last = gc?.last[gid]}
	{@const u = gUnreadOf(gid)}
	{@const typers = (gc?.typing[gid] ?? []).map(gName)}
	{@const rowDraft = view === 'chat' && gid === active ? '' : formatDraftPreview(drafts[gid])}
	<li data-group={gid}>
		<button
			type="button"
			class="contact"
			class:selected={view === 'chat' && gid === active}
			onclick={() => rowClick(gid)}
			oncontextmenu={(e) => rowContext(e, gid)}
			onpointerdown={(e) => rowPressStart(e, gid)}
			onpointerup={rowPressEnd}
			onpointercancel={rowPressEnd}
			onpointermove={rowPressMove}
		>
			<span class="avatar" aria-hidden="true"><img src={gAvSrc(gid)} alt="" class:px={!groupPhotoUrls[gid]} /></span>
			<span class="line1">
				<strong><Icon name="users" size={14} /><span class="row-name">{g.state.name}</span>{#if g.muted}{@render muteMark()}{/if}</strong>
				{#if last}<small class="when">{listTime(last.ts)}</small>{/if}
			</span>
			<span class="line2">
				{#if typers.length}{@render typingText(t(typers.length > 1 ? 'g_typing_many' : 'g_typing_one', { name: typers.join(', ') }))}{:else if rowDraft}<small class="row-draft" data-draft>{t('draft_row', { text: rowDraft })}</small>{:else}<small data-preview>{last ? gPreview(last) : t('g_members_n', { n: g.state.members.length })}</small>{/if}
				{@render marks(gid, !!g.muted, u?.n ?? 0, !!u?.at)}
			</span>
		</button>
	</li>
{/snippet}

{#snippet requestsRow()}
	{#if reqCount || filtered}
		<li class="req-row">
			<button type="button" class="contact req" class:selected={view === 'requests'} data-requests={reqCount} onclick={() => (view = 'requests')}>
				<span class="avatar req-avatar" aria-hidden="true"><Icon name="inbox" size={20} /></span>
				<span class="line1"><strong>{t('requests')}</strong></span>
				<span class="line2">
					<small>{reqCount ? t('req_waiting', { n: reqCount }) : t('req_filtered_n', { n: filtered })}</small>
					{#if reqCount}<span class="badge" aria-label={t('req_waiting', { n: reqCount })}>{reqCount > 99 ? '99+' : reqCount}</span>{/if}
				</span>
			</button>
		</li>
	{/if}
{/snippet}

{#snippet listSearch()}
	<div class="search-field" role="search">
		<Icon name="search" size={17} />
		<input
			bind:this={gField}
			bind:value={gInput}
			type="search"
			class="search-input"
			autocomplete="off"
			data-gfield
			placeholder={t('q_search')}
			aria-label={t('search_all_placeholder')}
			onfocus={() => (gOpen = true)}
			onblur={() => !gInput && (gOpen = false)}
			oninput={onGlobalInput}
			onkeydown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), closeGlobal(), gField?.blur())}
		/>
		{#if gInput || phoneLayout}
			<button type="button" class="clear" title={t('search_close')} aria-label={t('search_close')} onclick={closeGlobal}><Icon name="close" size={16} /></button>
		{/if}
	</div>
{/snippet}

{#snippet searchResults()}
		{#if gResults}
			<div class="gresults" data-total={gResults.total}>
				{#each gResults.groups as group (group.chat)}
					<section class="ggroup">
						<h3>{nameOf(group.chat)}</h3>
						<ul>
							{#each group.hits as hit (hit.mine + hit.id)}
								<li>
									<button type="button" class="ghit" onclick={() => { closeGlobal(); void openHit(group.chat, hit); }}>
										<span class="gsnip">{#each snippet(hit.text, gQuery) as seg, si (si)}{#if seg.hit}<mark>{seg.t}</mark>{:else}{seg.t}{/if}{/each}</span>
										<small>{dateOf(hit.ts)} {timeOf(hit.ts)}</small>
									</button>
								</li>
							{/each}
						</ul>
					</section>
				{:else}
					<p class="empty center">{t('search_all_none')}</p>
				{/each}
				{#if gResults.total > GLOBAL_LIMIT}<p class="empty center">{t('search_more', { n: GLOBAL_LIMIT })}</p>{/if}
			</div>
		{/if}
{/snippet}

{#snippet hxBanner()}
	{#if hx || hxFlash}
		<div class="hx-banner" role="status" data-hx-percent={hxPercent}>
			<p>{hx ? t('hx_progress', { n: hxPercent }) : t('hx_done')}</p>
			<div class="hx-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={hxPercent} aria-label={t('hx_progress', { n: hxPercent })}>
				<span style:width="{hxPercent}%"></span>
			</div>
		</div>
	{/if}
{/snippet}

{#snippet backupBanner()}
	<BackupReminder {auto} missing={needsBackup} onprotect={() => (protectSkipped = false)} onrestore={() => (restoreOpen = true)} />
{/snippet}

{#snippet reportPendingBanner()}
	{#each identity ? pendingReports : [] as id (id)}
		<div class="notify-banner" role="status" data-report-pending-bar>
			{#if failedReports.includes(id)}
				<p>{t('rep_failed')}</p>
				<button type="button" class="quiet" data-report-retry onclick={() => retryReport(id)}>{t('rep_retry')}</button>
			{:else}
				<p>{t('rep_pending_bar')}</p>
			{/if}
			<button type="button" class="quiet" data-report-pending-cancel onclick={() => cancelPendingReport(id)}>{t('rep_cancel_btn')}</button>
		</div>
	{/each}
{/snippet}

{#snippet notifyBanner()}
	{#if notifyHint !== 'none' && identity}
		<div class="notify-banner" role="region" aria-label={t('notif_title')} data-notify-hint={notifyHint}>
			{#if notifyHint === 'perm_default'}
				<p>{t('notif_banner')}</p>
				<button type="button" class="primary" onclick={enableNotifications}>{t('notif_on')}</button>
			{:else}
				<p>{t(notifyHint === 'perm_denied' ? 'nchk_hint_off' : 'nchk_hint_silent')}</p>
				<button type="button" class="primary" onclick={openNotificationSettings}>{t('nchk_check_btn')}</button>
			{/if}
			<button type="button" class="quiet" data-notify-dismiss onclick={dismissBanner}>{t('notif_not_now')}</button>
		</div>
	{/if}
{/snippet}

{#snippet profileFields()}
	<div class="photo-edit">
		<PhotoPick src={mySrc ?? ''} has={!!ownPhotoUrl} size={72} label={t('photo_change')} clearLabel={t('photo_remove')} onpick={(file) => void openCropFile(file, 'me')} onclear={ownPhoto ? removePhoto : undefined} />
		<label class="field">
			<span>{t('profile_name')}</span>
			<input bind:value={profile.name} placeholder={t('name_unknown')} autocomplete="off" maxlength="40" />
		</label>
		{#if !identity && !ownPhoto}
			<button type="button" class="ibtn" title={t('figure_roll')} aria-label={t('figure_roll')} onclick={rollFigure}><Icon name="refresh" size={18} /></button>
		{/if}
	</div>
	<label class="check">
		<input type="checkbox" bind:checked={profile.share} />
		<span>{t('profile_share')}</span>
	</label>
	<label class="check">
		<input type="checkbox" bind:checked={profile.photo} disabled={!profile.share} />
		<span>{t('photo_share')}</span>
	</label>
	<p class="hint">{t('profile_note')} {t('photo_note')}</p>
{/snippet}

{#snippet inviteFeedback(place: InvitePlace)}
	{#if inviteNotice?.place === place}
		<p class="notice" role="status" data-invite-notice>{inviteNotice.text}</p>
	{/if}
	{#if inviteFallback?.place === place}
		<p class="hint">{t('invite_copy_hint')}</p>
		<textarea
			class="invite-fallback selectable"
			readonly
			rows="4"
			data-invite-fallback
			value={inviteFallback.text}
			use:selectAll={inviteFallback.text}
		></textarea>
	{/if}
{/snippet}

<!-- Age (18+) and Terms: required before this device gets an account in any way (create, link, restore). -->
{#snippet agreeBox()}
	<label class="check"><input type="checkbox" bind:checked={agreed} /><span>{t('ob_agree')}</span></label>
	<div class="row agree-links">
		<button type="button" onclick={() => platform.openExternal('https://miga.vniverse77.com/terms')}>{t('legal_terms')}</button>
		<button type="button" onclick={() => platform.openExternal('https://miga.vniverse77.com/privacy')}>{t('legal_privacy')}</button>
	</div>
{/snippet}

<input bind:this={fileInput} class="file-input" type="file" multiple accept="image/*,video/mp4,video/webm" tabindex="-1" aria-hidden="true" onchange={(e) => { previewFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
{#if appLock.held && appLock.ready}
	<LockScreen lock={appLock} onerase={() => eraseThisDevice(true)} />
{:else if !appLock.ready || pageGate}
	<div class="lock-boot" hidden></div>
{:else if pageIdle}
	<div class="page-idle" data-page-idle>
		<p>{t('page_other_tab')}</p>
		{#if pageUnsent}<p data-page-unsent>{t('page_files_unsent')}</p>{/if}
		<button type="button" class="primary" data-page-use onclick={() => void pageLock?.takeOver()}>{t('page_use_here')}</button>
	</div>
{:else}
<div class="shell" use:swipeNav={{ rules: navRules, haptic: () => platform.haptic?.(), ondrag: () => (pressEnd(), rowPressEnd()) }} class:desktop={wide} class:sub={view !== 'chat' && !!identity} class:chat-open={active !== null || view !== 'chat'} class:nav-fwd={nav === 'fwd'} class:nav-back={nav === 'back'} class:nav-fade={nav === 'fade'} class:nav-panel={nav === 'panel'}>
	{#if ready && !identity}
		<div class="onboard">
			<div class="onboard-lang"><LangSelect /></div>
			{#if onboard === 'create'}
				<form class="card" onsubmit={createAddress}>
					<Logo size={56} />
					<h1>{t('ob_title')}</h1>
					{#if inviteHeld || invite}
						<p class="notice invite-held" role="status">
							<span>{t('al_after_account')}</span>
							<button type="button" class="ibtn" title={t('invite_cancel')} aria-label={t('invite_cancel')} data-invite-cancel onclick={dismissPendingInvite}><Icon name="close" size={16} /></button>
						</p>
					{/if}
					<p class="lead">{t('ob_text')}</p>
					{@render profileFields()}
					{@render agreeBox()}
					<button type="submit" class="primary" disabled={!agreed}>{t('ob_create')}</button>
					<div class="row stack">
						<button type="button" class="with-icon" onclick={() => ((onboard = 'link'), clearNotice())}>
							<Icon name="device-add" size={16} />{t('ob_link')}
						</button>
						<button type="button" class="with-icon" onclick={() => (agreed ? ((restoreOpen = true), clearNotice()) : showNotice(t('ob_agree_first'), 'long'))}><Icon name="upload" size={16} />{t('ob_restore')}</button>
					</div>
					{#if notice}<p class="notice" role="status">{notice}</p>{/if}
				</form>
			{:else}
				<form class="card" onsubmit={linkThisDevice}>
					<Logo size={56} />
					<h1>{t('ob_link')}</h1>
					<p class="lead">{t('ob_link_help')}</p>
					<input
						class="code-input"
						bind:value={codeInput}
						placeholder="XXXX-XXXX-XXXX"
						autocomplete="off"
						autocapitalize="characters"
						spellcheck="false"
						maxlength="20"
						disabled={linking}
					/>
					{@render agreeBox()}
					<button type="submit" class="primary" disabled={linking || !agreed || !codeInput.trim()}>
						{linking ? t('link_wait') : t('link_go')}
					</button>
					<button type="button" class="with-icon" disabled={linking} onclick={() => (scanning = 'link')}><Icon name="scan" size={16} />{t('scan_button')}</button>
					<button type="button" disabled={linking} onclick={() => ((onboard = 'create'), clearNotice())}>
						← {t('back')}
					</button>
					{#if notice}<p class="notice" role="status">{notice}</p>{/if}
				</form>
			{/if}
		</div>
	{:else}
		<aside class="list-pane">
			<div class="list-head">
				<button type="button" class="me-btn" class:on={view === 'settings'} data-settings title={t('settings')} aria-label={t('settings')} onclick={toggleSettings}>
					<span class="avatar" aria-hidden="true"><img src={mySrc} alt="" class:px={!ownPhotoUrl} /></span>
					<i class="dot {status}" role="img" aria-label={t(`status_${status}`)} title={t(`status_${status}`)}></i>
				</button>
				{#if phoneLayout && !gOpen}
					<h1 class="list-title">{status === 'online' ? 'MIGA' : `${t(`status_${status}`)}…`}</h1>
					<button type="button" class="ibtn" data-gsearch title={t('search_all')} aria-label={t('search_all')} onclick={toggleGlobal}><Icon name="search" /></button>
					{#if appLock.on}
						<button type="button" class="ibtn" data-lock-now title={t('lock_now')} aria-label={t('lock_now')} onclick={() => appLock.lockNow()}><Icon name="lock" /></button>
					{/if}
				{:else}
					{@render listSearch()}
					{#if appLock.on}
						<button type="button" class="ibtn" data-lock-now title={t('lock_now')} aria-label={t('lock_now')} onclick={() => appLock.lockNow()}><Icon name="lock" /></button>
					{/if}
				{/if}
				{#if !phoneLayout && showNewBtn}
					<button type="button" class="ibtn" title={t('new_conversation')} aria-label={t('new_conversation')} aria-haspopup="menu" aria-expanded={newMenu} data-new onclick={toggleNewMenu}>
						<Icon name="plus" />
					</button>
				{/if}
			</div>

			{@render searchResults()}
			<div class="list-scroll" class:hidden={gResults !== null} onscroll={onListScroll}>
				{@render backupBanner()}{@render hxBanner()}{@render reportPendingBanner()}{@render notifyBanner()}
				{#if notice && whereNoticeShows(view, active) === 'list'}
					<div class="notice-wrap" role="status">
						<button type="button" class="notice notice-btn" title={t('close')} aria-label="{notice}. {t('close')}" onclick={clearNotice}>{notice}</button>
					</div>
				{/if}
				<ul class="contacts">
					{@render requestsRow()}
					{#each chatRows as row (row.key)}
						{#if row.g}{@render groupRow(row.g)}{:else if row.c}{@render contactRow(row.c)}{/if}
					{:else}
						<li class="empty">
							<p>{t('no_conversations')}</p>
							<div class="empty-actions">
								<button type="button" class="primary" onclick={openNew}>{t('new_conversation')}</button>
								{#if inviteUrl}
									<button type="button" class="with-icon" data-invite onclick={() => inviteSomeone('empty')}><Icon name="share" size={16} />{t('invite_someone')}</button>
								{/if}
							</div>
							{@render inviteFeedback('empty')}
						</li>
					{/each}
				</ul>
			</div>
			{#if phoneLayout && showNewBtn}
				<button type="button" class="fab" class:away={fabHidden} title={t('new_conversation')} aria-label={t('new_conversation')} aria-haspopup="menu" aria-expanded={newMenu} data-new onclick={toggleNewMenu}>
					<Icon name="plus" size={26} />
				</button>
			{/if}
		</aside>

		<main ondragover={onDragOver} ondragleave={() => (dragging = false)} ondrop={onDrop} class:dragging>
			{#if view === 'settings'}
				<header class="chat-head">
					<button type="button" class="ibtn back" title={t('back')} aria-label={t('back')} onclick={settingsBack}><Icon name="back" /></button>
					<div class="who title">{#if !phoneLayout}<Icon name="settings" size={18} />{/if}<strong>{phoneLayout && setPage ? t(setTitle[setPage]) : t('settings')}</strong></div>
					{#if !phoneLayout || !setPage || setPage === 'appearance'}
						{@const label = t(isLight(shownPalette()) ? 'theme_to_dark' : 'theme_to_light')}
						<button type="button" class="ibtn" data-theme-toggle title={label} aria-label={label} onclick={switchLight}><Icon name={isLight(shownPalette()) ? 'moon' : 'sun'} /></button>
					{/if}
					<button type="button" class="ibtn close" aria-label={t('close')} title={t('close')} onclick={() => (view = 'chat')}>
						<Icon name="close" />
					</button>
				</header>

				<div class="set" class:two={!phoneLayout}>
					{#if !phoneLayout || !setPage}
						<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
						<nav class="set-nav" aria-label={t('settings')} onkeydown={setNavKeys}>
							{#each setGroups as group (group.id)}
								<div class="set-group">
									{#if group.title}<h3 class="set-gh">{t(group.title)}</h3>{/if}
									<div class="set-rows">
										{#each group.pages as p (p)}
											<button type="button" class="set-row" class:on={curPage === p} data-set={p} aria-current={curPage === p ? 'page' : undefined} onclick={() => (setPage = p)}>
												<Icon name={setIcon[p]} size={20} />
												<span class="set-label">{t(setTitle[p])}</span>
												{#if setSummary(p)}<span class="set-sum" class:bad={p === 'key' && needsBackup}>{setSummary(p)}</span>{/if}
												<Icon name="chevron-right" size={18} />
											</button>
										{/each}
									</div>
								</div>
							{/each}
						</nav>
					{/if}
					{#if !phoneLayout || setPage}
						{#key curPage}
						<div class="settings set-body" data-page={curPage}>
							{#if curPage === 'profile'}
					<form class="card" onsubmit={saveProfileForm}>
						<h2>{t('set_profile')}</h2>
						{@render profileFields()}
						<button type="submit" class="primary">{t('save')}</button>
					</form>

							{:else if curPage === 'address'}
					<section class="card">
						<h2>{t('your_address')}</h2>
						<Address address={identity?.address ?? '…'} />
						<button type="button" class="with-icon" onclick={copyAddress}><Icon name="copy" size={16} />{t('copy_address')}</button>
						{#if inviteUrl}
							<h3>{t('qr_contact_title')}</h3>
							<QrCode text={inviteUrl} label={t('qr_contact_title')} />
							<p class="hint">{t('qr_contact_help')}</p>
							<button type="button" class="primary with-icon" data-invite onclick={() => inviteSomeone('address')}><Icon name="share" size={16} />{t('invite_someone')}</button>
							{@render inviteFeedback('address')}
						{/if}
						{#if notice}<p class="notice" role="status">{notice}</p>{/if}
					</section>

							{:else if curPage === 'appearance'}
					<Appearance />

							{:else if curPage === 'language'}
					<LanguageList />

							{:else if curPage === 'notifications'}
					<NotifyCheck runner={testRunner} onsnapshot={applyNotifySnapshot} ontesttap={openNotificationSettings} />
					<section class="card">
						<h2>{t('notif_title')}</h2>
						<p class="hint" data-notif-state={notifyPerm}>{t(`notif_state_${notifyPerm === 'granted' ? 'on' : notifyPerm}`)}</p>
						{#if notifyPerm === 'default'}
							<button type="button" class="primary" onclick={enableNotifications}>{t('notif_enable')}</button>
						{/if}
						<h3>{t('notif_content')}</h3>
						<div class="seg seg-wide" role="group" aria-label={t('notif_content')}>
							{#each ['full', 'name', 'generic'] as const as mode (mode)}
								<button type="button" aria-pressed={notifyMode === mode} onclick={() => setNotifyMode(mode)}>
									{t(`notif_${mode}`)}
								</button>
							{/each}
						</div>
						<p class="hint">{t('notif_privacy')}</p>
						<p class="hint">{t(platform.target === 'desktop' ? 'notif_note_desktop' : platform.target === 'web' ? 'notif_note_web' : 'notif_note_android')}</p>
						<BackgroundSetting />
					</section>

							{:else if curPage === 'data'}
					<section class="card">
						<h2>{t('low_title')}</h2>
						<label class="check">
							<input type="checkbox" checked={lowData.on} data-low-data onchange={(e) => lowData.set(e.currentTarget.checked)} />
							<span>{t('low_label')}</span>
						</label>
						<p class="hint">{t('low_note')}</p>
						<div class="auto-load" class:off={lowData.on}>
							<h3>{t('auto_title')}</h3>
							{#each autoLoad.nets as net (net)}
								<div class="auto-row">
									{#if net !== 'any'}<span>{t(`auto_${net}`)}</span>{/if}
									<div class="seg3" role="group" aria-label={t(net === 'any' ? 'auto_title' : `auto_${net}`)} data-auto={net}>
										{#each LEVELS as level (level)}
											<button type="button" class:on={autoLoad.level(net) === level} aria-pressed={autoLoad.level(net) === level} disabled={lowData.on} data-level={level} onclick={() => autoLoad.set(net, level)}>{t(`auto_${level}`)}</button>
										{/each}
									</div>
								</div>
							{/each}
							<p class="hint">{t(lowData.on ? 'auto_off' : 'auto_note')}</p>
						</div>
					</section>

							{:else if curPage === 'lock'}
					<LockSettings lock={appLock} hasBackup={!!backupInfo || auto.status.on} onmakebackup={() => (backupOpen = true)} />

							{:else if curPage === 'privacy'}
					<section class="card">
						<h2>{t('receipts_title')}</h2>
						<label class="check">
							<input
								type="checkbox"
								checked={receipts}
								onchange={(e) => setReceipts(e.currentTarget.checked)}
							/>
							<span>{t('receipts_label')}</span>
						</label>
						<p class="hint">{t('receipts_note')}</p>
					</section>

					{#if previewsAvailable()}
						<section class="card">
							<h2>{t('linkprev_title')}</h2>
							<label class="check">
								<input type="checkbox" checked={linkPreviews} onchange={(e) => setLinkPreviews(e.currentTarget.checked)} />
								<span>{t('linkprev_label')}</span>
							</label>
							<p class="hint">{t('linkprev_note')}</p>
						</section>
					{/if}

					<section class="card" id="message-requests">
						<h2>{t('requests')}</h2>
						<label class="check">
							<input type="checkbox" checked={strict} onchange={(e) => setStrict(e.currentTarget.checked)} />
							<span>{t('req_strict')}</span>
						</label>
						<p class="hint">{t('req_strict_note')}</p>
					</section>

					<section class="card">
						<label class="check">
							<input type="checkbox" data-enter-sends checked={enterSends} onchange={(e) => {
								enterSends = e.currentTarget.checked;
								saveEnterSends(enterSends);
							}} />
							<span>{t('enter_sends')}</span>
						</label>
					</section>

					<section class="card" id="live-typing">
						<h2>{t('live_title')}</h2>
						<div class="seg3" role="radiogroup" aria-label={t('live_title')}>
							{#each ['off', 'typing', 'live'] as const as mode (mode)}
								<button type="button" role="radio" aria-checked={typingMode === mode} class:on={typingMode === mode} data-typing-mode={mode} onclick={() => setTypingChoice(mode)}>
									{t(mode === 'off' ? 'typing_off' : mode === 'typing' ? 'typing_indicator' : 'typing_live')}
								</button>
							{/each}
						</div>
						<p class="hint">{t('live_note')}</p>
					</section>

					<section class="card">
						<h2>{t('set_blocked')}</h2>
						<ul class="devices blocked-list">
							{#each blocked as address (address)}
								{@const known = contacts.find((c) => c.address === address)}
								<li>
									<span class="who">
										<strong>{known?.name ?? shortAddress(address)}</strong>
										{#if known}<small>{shortAddress(address)}</small>{/if}
									</span>
									<button type="button" onclick={() => toggleBlock(address)}>{t('unblock')}</button>
								</li>
							{:else}
								<li class="empty">{t('blocked_none')}</li>
							{/each}
						</ul>
						<p class="hint">{t('blocked_help')}</p>
					</section>

							{:else if curPage === 'devices'}
					<section class="card">
						<h2>{t('set_devices')}</h2>
						<ul class="devices">
							<li>
								<span class="who">
									<strong>{deviceLabel}</strong>
									<small>{t('dev_this')}</small>
								</span>
							</li>
							{#each devices as other (other.address)}
								<li>
									<span class="who">
										<strong>{other.label}</strong>
										<small>{dateOf(other.added)}</small>
									</span>
									<button type="button" class="ibtn" data-hx-from title={t('dev_resync')} aria-label={t('dev_resync')} disabled={!!hx} onclick={() => copyHistoryFrom(other.address)}>
										<Icon name="download" />
									</button>
									<button type="button" class="ibtn" title={t('dev_remove')} aria-label={t('dev_remove')} onclick={() => removeDevice(other.address)}>
										<Icon name="trash" />
									</button>
								</li>
							{:else}
								<li class="empty">{t('dev_none')}</li>
							{/each}
						</ul>

						{#if link}
							<div class="link-box">
								<h3>{t('dev_code_title')}</h3>
<QrCode text={appUrl(platform.publicOrigin(), { link: link.code })} label={t('qr_link_title')} />
								<p class="hint warn">{t('qr_link_warn')}</p>
								<p class="code selectable">{formatLinkCode(link.code)}</p>
								<p class="hint">{t('dev_code_help')}</p>
								<button type="button" onclick={() => endLink('')}>{t('cancel')}</button>
							</div>
						{:else}
							<button type="button" class="primary with-icon" onclick={addDevice}><Icon name="device-add" size={16} />{t('dev_add')}</button>
						{/if}
						{#if linkNotice}<p class="notice" role="status">{linkNotice}</p>{/if}
						<p class="hint">{t('dev_hint')}</p>
					</section>

							{:else if curPage === 'key'}
					<section class="card">
						<h2>{t('set_key')}</h2>
{#if !auto.status.on}
						<div class="bk-status" class:bad={needsBackup}>
							<Icon name={backupInfo ? 'shield' : 'alert'} size={18} />
							<span>{backupInfo ? t(backupInfo.kind === 'restored' ? 'set_backup_restored' : 'set_backup_last', { when: dateOf(backupInfo.ts) }) : t('set_backup_never')}</span>
						</div>
						{/if}
						<BackupStatus {auto} onsetup={() => (protectSkipped = false)} onrestore={() => (restoreOpen = true)} />
						<p class="hint">{t('set_backup_help')}</p>
						<div class="row stack">
							<button type="button" class="primary with-icon" onclick={() => (backupOpen = true)}><Icon name="download" size={16} />{t('set_backup_make')}</button>
							<button type="button" class="with-icon" onclick={() => (restoreOpen = true)}><Icon name="upload" size={16} />{t('set_backup_restore')}</button>
						</div>
						{#if notice}<p class="notice" role="status">{notice}</p>{/if}
					</section>

							{:else if curPage === 'about'}
						<section class="card">
							<h2>{t('set_about')}</h2>
							<p class="about-name"><strong>MIGA</strong> <span class="ver selectable" title={VERSION_TITLE}>{VERSION_LABEL}</span></p>
							<p class="hint">{t('about_text')}</p>
							{#if platform.target === 'web' && !pwa.standalone && (pwa.canInstall || pwa.ios)}
								<div class="install-row">
									<p class="hint">{t(pwa.canInstall ? 'install_hint' : 'install_ios')}</p>
									{#if pwa.canInstall}
										<button type="button" class="primary" onclick={() => void promptInstall()}><Icon name="download" size={16} />{t('install_app')}</button>
									{/if}
								</div>
							{/if}
							<div class="row about-links">
								<button type="button" onclick={() => platform.openExternal('https://github.com/Vniverse77/MIGA')}>{t('nav_source')}</button>
								<button type="button" onclick={() => platform.openExternal('https://forum.vniverse77.com/')}>{t('about_forum')}</button>
								<button type="button" onclick={() => platform.openExternal('https://vniverse77.com/')}>Vniverse77</button>
								<button type="button" onclick={() => platform.openExternal('https://miga.vniverse77.com/privacy')}>{t('legal_privacy')}</button>
								<button type="button" onclick={() => platform.openExternal('https://miga.vniverse77.com/terms')}>{t('legal_terms')}</button>
								<button type="button" onclick={() => platform.openExternal('https://miga.vniverse77.com/kvkk')}>{t('legal_kvkk')}</button>
								<button type="button" onclick={() => platform.openExternal('https://miga.vniverse77.com/data-deletion')}>{t('legal_deletion')}</button>
								<button type="button" onclick={() => platform.openExternal('https://miga.vniverse77.com/child-safety')}>{t('legal_child')}</button>
							</div>
						</section>
							{:else if curPage === 'advanced'}
					<section class="card">
						<h2>{t('set_erase')}</h2>
						<p class="hint">{t('set_erase_help')}</p>
						<button type="button" class="danger" onclick={() => eraseThisDevice()}>{t('erase')}</button>
					</section>
							{/if}
						</div>
						{/key}
					{/if}
				</div>
			{:else if view === 'requests'}
				<header class="chat-head">
					<button type="button" class="ibtn back" title={t('back')} aria-label={t('back')} onclick={() => (view = 'chat')}><Icon name="back" /></button>
					<div class="who title"><Icon name="inbox" size={18} /><strong>{t('requests')}</strong></div>
					<button type="button" class="ibtn close" aria-label={t('close')} title={t('close')} onclick={() => (view = 'chat')}>
						<Icon name="close" />
					</button>
				</header>

				<div class="settings req-page" data-requests={reqCount}>
					<p class="hint">{t('req_intro')}</p>
					{#each gInvites as g (g.state.id)}
						<section class="card req-card" data-group-invite={g.state.id}>
							<div class="req-head">
								<span class="avatar" aria-hidden="true"><img class:px={!groupPhotoUrls[g.state.id]} src={gAvSrc(g.state.id)} alt="" /></span>
								<div class="who">
									<strong>{g.state.name}</strong>
									<small>{t('g_invited_by', { name: gName(g.state.admin) })}</small>
								</div>
								{#if g.request && g.unverified}
									<span class="req-badge" title={t('req_unverified_help')}><Icon name="alert" size={13} />{t('req_unverified')}</span>
								{:else if g.request}
									<span class="req-badge ok" title={t('req_verified_help')}><Icon name="shield" size={13} />{t('req_verified')}</span>
								{/if}
							</div>
							<ul class="req-msgs">
								<li><span><Icon name="users" size={14} /> {g.state.members.map(gName).join(', ')}</span><small>{g.state.members.length}/{MAX_MEMBERS}</small></li>
							</ul>
							<div class="req-actions" role="group" aria-label={t('requests')}>
								<button type="button" class="ibtn req-accept" title={t('req_accept')} aria-label={t('req_accept')} onclick={() => acceptGroup(g.state.id)}><Icon name="check" size={22} /></button>
								<button type="button" class="ibtn req-delete" title={t('req_delete')} aria-label={t('req_delete')} onclick={() => declineGroup(g.state.id)}><Icon name="trash" size={22} /></button>
								<button type="button" class="ibtn req-block" title={t('block')} aria-label={t('block')} onclick={() => blockGroupInvite(g.state.id)}><Icon name="block" size={22} /></button>
								<button type="button" class="ibtn req-block" title={t('report')} aria-label={t('report')} data-req-report onclick={() => openReport({ target: g.state.admin, kind: 'request' })}><Icon name="alert" size={22} /></button>
							</div>
						</section>
					{/each}
					{#each requests as r (r.address)}
						{@const msgs = (chats[r.address] ?? []).filter((m) => !m.mine)}
						<section class="card req-card" data-address={r.address}>
							<div class="req-head">
								<span class="avatar" aria-hidden="true"><img src={avSrc(r.address)} alt="" class:px={!photoUrls[r.address]} /></span>
								<div class="who">
									<strong>{r.name}</strong>
									<code class="selectable" title={r.address}>{shortAddress(r.address)}</code>
								</div>
								{#if r.unverified}
									<span class="req-badge" title={t('req_unverified_help')}><Icon name="alert" size={13} />{t('req_unverified')}</span>
								{:else}
									<span class="req-badge ok" title={t('req_verified_help')}><Icon name="shield" size={13} />{t('req_verified')}</span>
								{/if}
							</div>
							<ul class="req-msgs">
								{#each msgs.slice(-3) as m (m.id)}
									<li><span>{previewOf(m)}</span><small>{timeOf(m.ts)}</small></li>
								{/each}
								{#if msgs.length > 3}<li class="more">{t('req_more', { n: msgs.length - 3 })}</li>{/if}
							</ul>
							{#if identity}
								<details class="req-safety">
									<summary>{t('safety_title')}</summary>
									<code class="selectable">{groupSafety(safetyNumber(identity.address, r.address))}</code>
								</details>
							{/if}
							<div class="req-actions" role="group" aria-label={t('requests')}>
								<button type="button" class="ibtn req-accept" title={t('req_accept')} aria-label={t('req_accept')} onclick={() => acceptRequest(r.address)}><Icon name="check" size={22} /></button>
								<button type="button" class="ibtn req-delete" title={t('req_delete')} aria-label={t('req_delete')} onclick={() => denyRequest(r.address)}><Icon name="trash" size={22} /></button>
								<button type="button" class="ibtn req-block" title={t('block')} aria-label={t('block')} onclick={() => blockRequest(r.address)}><Icon name="block" size={22} /></button>
								<button type="button" class="ibtn req-block" title={t('report')} aria-label={t('report')} data-req-report onclick={() => openReport({ target: r.address, kind: 'request', chatId: r.address })}><Icon name="alert" size={22} /></button>
							</div>
						</section>
					{/each}
					{#if !requests.length && !gInvites.length}
						<div class="req-empty"><Icon name="inbox" size={28} /><p>{t('req_none')}</p></div>
					{/if}
					{#if filtered}
						<p class="req-filtered" role="status">
							<Icon name="shield" size={16} /><span>{t('req_filtered_n', { n: filtered })}</span>
							<button type="button" class="ibtn" title={t('req_filtered_clear')} aria-label={t('req_filtered_clear')} onclick={() => ((filtered = 0), saveFiltered(0))}><Icon name="close" size={16} /></button>
						</p>
						<p class="hint">{t('req_filtered_help')}</p>
					{/if}
				</div>
			{:else if view === 'new'}
				<header class="chat-head">
					<button type="button" class="ibtn back" title={t('back')} aria-label={t('back')} onclick={() => (view = 'chat')}><Icon name="back" /></button>
					<div class="who title"><Icon name="plus" size={18} /><strong>{t('new_conversation')}</strong></div>
					<button type="button" class="ibtn close" aria-label={t('close')} title={t('close')} onclick={() => (view = 'chat')}>
						<Icon name="close" />
					</button>
				</header>

				<div class="settings">
					<form class="card" onsubmit={addContact}>
						<input bind:value={newAddress} placeholder={t('ph_address')} autocomplete="off" spellcheck="false" enterkeyhint="next" onkeydown={(e) => onEnter(e, () => (e.currentTarget as HTMLInputElement).form?.querySelectorAll('input')[1]?.focus())} />
						<input bind:value={newName} placeholder={t('ph_name')} autocomplete="off" maxlength="40" enterkeyhint="go" onkeydown={(e) => onEnter(e, () => addContact())} />
						<button type="submit" class="primary">{t('start_chat')}</button>
						<button type="button" class="with-icon" onclick={() => (scanning = 'to')}><Icon name="scan" size={16} />{t('scan_button')}</button>
						{#if notice}<p class="notice" role="status">{notice}</p>{/if}
					</form>

					{#if inviteUrl}
						<section class="card invite-card">
							<div class="invite-head">
								<h2>{t('invite_someone')}</h2>
								<div class="seg3 invite-langs" role="group" aria-label={t('invite_lang')}>
									{#each INVITE_LANGS as code (code)}
										<button
											type="button"
											class:on={inviteLang === code}
											aria-pressed={inviteLang === code}
											data-invite-lang={code}
											onclick={() => pickInviteLang(code)}>{code.toUpperCase()}</button
										>
									{/each}
								</div>
							</div>
							<p class="invite-preview selectable" data-invite-preview>{readyInviteText}</p>
							<button type="button" class="primary with-icon" data-invite onclick={() => inviteSomeone('new')}><Icon name="share" size={16} />{t('invite_someone')}</button>
							<p class="hint" data-invite-note>{t('invite_anyone_hint')}</p>
							{@render inviteFeedback('new')}
						</section>
					{/if}

					<section class="card">
						<h2>{t('your_address')}</h2>
						<Address address={identity?.address ?? '…'} />
						<button type="button" class="with-icon" onclick={copyAddress}><Icon name="copy" size={16} />{t('copy_address')}</button>
					</section>
				</div>
			{:else if view === 'verify' && activeContact}
				<header class="chat-head">
					<button type="button" class="ibtn back" title={t('back')} aria-label={t('back')} onclick={() => (view = 'chat')}><Icon name="back" /></button>
					<div class="who title"><Icon name="shield" size={18} /><strong>{t('safety_title')}</strong></div>
					<button type="button" class="ibtn close" aria-label={t('close')} title={t('close')} onclick={() => (view = 'chat')}>
						<Icon name="close" />
					</button>
				</header>

				<div class="settings">
					<section class="card safety">
						<span class="avatar big" aria-hidden="true"><img src={avSrc(activeContact.address)} alt="" class:px={!photoUrls[activeContact.address]} /></span>
						<p class="hint">{t('safety_help', { name: activeContact.name })}</p>
						<div class="safety-number selectable" data-safety={activeSafety} aria-label={groupSafety(activeSafety)}>
							{#each groupSafety(activeSafety).split(' ') as group, i (i)}<span>{group}</span>{/each}
						</div>
						<QrCode text={appUrl(platform.publicOrigin(), { verify: activeSafety })} label={t('safety_qr')} />
						<p class="safety-state" class:ok={!!activeContact.verified} data-verified={activeContact.verified ? '1' : '0'}>
							{#if activeContact.verified}{@render verifiedMark(16)}{/if}
							{t(activeContact.verified ? 'safety_verified' : 'safety_not_verified')}
						</p>
						{#if verifyResult === 'already' && verificationHolds(activeContact, identity?.address ?? '')}
							<p class="notice" role="status" data-result="already">{t('safety_already', { name: activeContact.name })}</p>
						{:else if verifyResult === 'match'}
							<p class="notice" role="status" data-result="match">{t('safety_match', { name: activeContact.name })}</p>
						{:else if verifyResult === 'mismatch'}
							<p class="notice warn-box" role="alert" data-result="mismatch">{t('safety_mismatch')}</p>
						{/if}
						<div class="row">
							<button type="button" class:primary={!activeContact.verified} data-verify-scan onclick={() => ((verifyResult = verifyResult === 'already' ? 'already' : null), (scanning = 'verify'))}>{t(activeContact.verified ? 'safety_scan_again' : 'safety_scan')}</button>
							<button type="button" onclick={copySafety}>{t('safety_copy')}</button>
							{#if activeContact.verified}
								<button type="button" onclick={() => ((verifyResult = null), setVerified(activeContact.address, false))}>{t('safety_clear')}</button>
							{:else}
								<button type="button" onclick={() => setVerified(activeContact.address, true)}>{t('safety_mark')}</button>
							{/if}
						</div>
						{#if notice}<p class="notice" role="status">{notice}</p>{/if}
					</section>
				</div>
			{:else if activeGroup}
				{@const g = activeGroup}
				{@const gst = g.state}
				<header class="chat-head" data-group-head={gst.id}>
					<button type="button" class="ibtn back" title={t('back')} aria-label={t('back')} onclick={() => switchChat(null)}><Icon name="back" /></button>
					<button type="button" class="head-who" data-group-open title={t('g_settings')} onclick={() => (gSettingsOpen = true)}>
						<span class="avatar" aria-hidden="true"><img class:px={!groupPhotoUrls[gst.id]} src={gAvSrc(gst.id)} alt="" /></span>
						<span class="who">
							<strong>{gst.name}</strong>
							{#if gTypingNames.length}{@render typingText(t(gTypingNames.length > 1 ? 'g_typing_many' : 'g_typing_one', { name: gTypingNames.join(', ') }))}{:else}<small data-members>{t('g_members_n', { n: gst.members.length })}</small>{/if}
						</span>
					</button>
					<button type="button" class="ibtn" data-search-open title={t('search_chat')} aria-label={t('search_chat')} aria-pressed={searchOpen} onclick={() => (searchOpen ? closeSearch() : openSearch())}><Icon name="search" /></button>
					<div class="menu-wrap">
						<button type="button" class="ibtn kebab" aria-label={t('chat_menu')} aria-haspopup="menu" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}><Icon name="more-v" /></button>
						{#if menuOpen}
							<div class="menu" role="menu">
								<button type="button" role="menuitem" onclick={() => togglePinnedChat(gst.id)}>
									<Icon name={pins.c.includes(gst.id) ? 'pin-off' : 'pin'} size={16} />{t(pins.c.includes(gst.id) ? 'unpin_chat' : 'pin_chat')}
								</button>
								<button type="button" role="menuitem" onclick={() => toggleMute(gst.id)}>
									<Icon name={g.muted ? 'bell' : 'bell-off'} size={16} />{t(g.muted ? 'unmute_chat' : 'mute_chat')}
								</button>
							</div>
						{/if}
					</div>
				</header>

				{#if pinnedMsgs.length}
					{@const shown = pinnedMsgs[pinCursor % pinnedMsgs.length]}
					<div class="pinbar" data-pinbar>
						<button type="button" class="pin-main" aria-label={t('pinned_msg')} title={t('pinned_msg')} onclick={jumpToPin}>
							<span class="pin-ico"><Icon name="pin" size={16} /></span>
							<span class="pin-text">
								{#if pinnedMsgs.length > 1}<small class="pin-n">{t('pinned_of', { i: (pinCursor % pinnedMsgs.length) + 1, n: pinnedMsgs.length })}</small>{/if}
								<span class="pin-prev">{previewOf(shown)}</span>
							</span>
						</button>
						<button type="button" class="ibtn pin-x" data-unpin aria-label={t('unpin_msg')} title={t('unpin_msg')} onclick={() => active && unpinMessage(active, pinKey(shown))}><Icon name="pin-off" size={18} /></button>
					</div>
				{/if}

				{@render chatSearchBar()}

				<div class="messages in-group" bind:this={scroller} use:keepEnd onscroll={onMessagesScroll} data-group-messages>
					{#each groupView.rows as message, i (message.id)}
						{@const prev = groupView.rows[i - 1]}
						{@const next = groupView.rows[i + 1]}
						{@const album = groupView.albums.get(itemKey(message))}
						{#if !prev || !sameDay(prev.ts, message.ts)}
							<div class="date-sep" data-date-sep><span>{dateLabel(message.ts)}</span></div>
						{/if}
						{#if line === itemKey(message)}{@render unreadLine()}{/if}
						{#if message.sys}
							<div class="sysline" data-sys={message.sys.k}><span>{sysText(message.sys)}</span></div>
						{:else}
							{@const showSender = !message.mine && !(prev && !prev.sys && prev.from === message.from)}
							{@const samePrev = !!prev && !prev.sys && prev.from === message.from && sameDay(prev.ts, message.ts) && message.ts - prev.ts < 180_000}
							{@const sameNext = !!next && !next.sys && next.from === message.from && sameDay(next.ts, message.ts) && next.ts - message.ts < 180_000}
							{@const mediaOnly = !!message.att && !isVoice(message.att) && !message.text && !message.reply}
							<div
								class="bubble"
								class:mine={message.mine}
								class:cont-prev={samePrev}
								class:cont-next={sameNext}
								class:media-only={mediaOnly}
								class:mentioned={message.mentionsMe}
								class:emoji-only={isEmojiOnly(message.text)}
								class:flash={!album && highlighted === (message.mine ? 'm' : 't') + message.id}
								class:sel={!album && gMenu?.message.id === message.id}
								data-key={(message.mine ? 'm' : 't') + message.id}
								data-from={message.from}
								role="group"
								oncontextmenu={(e) => groupContext(e, photoAt(e.target, message, album))}
								use:appear
								use:swipeReply={{ onreply: () => startGroupReply(photoAt(pressEl, message, album)), haptic: () => platform.haptic?.() }}
								onpointerdown={(e) => groupPressStart(e, photoAt(e.target, message, album))}
								onpointerup={pressEnd}
								onpointercancel={pressEnd}
								onpointermove={pressMove}
							>
								{#if !message.mine && !sameNext}<button type="button" class="face person" data-face={message.from} title={t('info')} aria-label="{gName(message.from)}, {t('info')}" onclick={() => openProfile(message.from)}><img class:px={!photoUrls[message.from]} src={avSrc(message.from)} alt="" /></button>{/if}
								{#if showSender}
									<div class="sender">
										<button type="button" class="person" data-sender={message.from} title={t('info')} aria-label="{gName(message.from)}, {t('info')}" onclick={() => openProfile(message.from)}><strong style:color="var(--gm-{memberColor(gst.members, message.from)})">{gName(message.from)}</strong></button>
									</div>
								{/if}
								{#if message.reply}
									<button type="button" class="quote" onclick={() => message.reply && jumpTo(message.reply)}>
										<strong>{quoteName(message.reply.from)}</strong>
										<span>{message.reply.text}</span>
									</button>
								{/if}
								{#if album}
									<Album items={album} marked={highlighted || (gMenu ? itemKey(gMenu.message) : '')} onview={(url, a) => showPhoto(url, a, album)} />
								{:else if message.att && isVoice(message.att)}
									<Voice att={message.att} mine={message.mine} />
								{:else if message.att}
									<Attachment att={message.att} onview={showPhoto} />
								{/if}
								{#if message.unknown}
									<p class="unknown-msg" data-unknown-msg>{t('msg_unknown')}</p>
								{/if}
								{#if message.text || (!message.att && !message.unknown)}
									<p class="selectable">{#if searchKeys.has(messageKey(message))}{#each segments(message.text, searchQuery) as seg, si (si)}{#if seg.hit}<mark class:cur={messageKey(message) === searchCurKey}>{seg.t}</mark>{:else}{seg.t}{/if}{/each}{:else}{#each mentionParts(message.text, message.mentions, (a) => (a === identity?.address ? myName || t('you') : gName(a))) as part, pi (pi)}{#if part.mention}<span class="mention" class:me={part.mention === identity?.address} data-mention-chip={part.mention}>{part.t}</span>{:else}{#each linkify(part.t) as lp, li (li)}{#if lp.url}<a href={lp.url} target="_blank" rel="noopener noreferrer" onclick={(e) => (e.preventDefault(), platform.openExternal(lp.url as string))}>{lp.t}</a>{:else}{lp.t}{/if}{/each}{/if}{/each}{/if}</p>
								{/if}
								<div class="foot">
									<small>
										{#if message.edited}<span class="edited">{t('edited')}</span>{' · '}{/if}{timeOf(message.ts)}{#if message.mine}{@const st = worstOfGroup(message, album)}{#if st === 'sent'}<span class="ticks sent" data-level="sent" role="img" aria-label={t('state_sent')} title={t('state_sent')}><svg viewBox="0 0 24 18" width="16" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10l4 4 10-10" /></svg></span>{:else if st === 'pending'}<span class="pending" role="img" data-state="pending" aria-label={t('state_pending')} title={t('state_pending')}><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg></span>{:else}<span class="gfail" role="img" aria-label={t('state_failed')} title={t('state_failed')}><Icon name="alert" size={13} /></span>{/if}{/if}
									</small>
									{#if message.mine && worstOfGroup(message, album) === 'failed'}
										<span class="failed-actions">
											<button type="button" data-retry aria-label={t('att_retry')} title={t('att_retry')} onclick={() => void retryGroupFailed(message, album ?? [message])}><Icon name="refresh" size={18} /></button>
											<button type="button" data-discard aria-label={t('discard_failed')} title={t('discard_failed')} onclick={() => void discardGroupFailed(message, album ?? [message])}><Icon name="trash" size={18} /></button>
										</span>
									{/if}
								</div>
								<div class="cluster" role="toolbar" aria-label={t('msg_actions')}>
									<button type="button" aria-label={t('reply')} title={t('reply')} onclick={() => startGroupReply(message)}><Icon name="reply" size={16} /></button>
									<button type="button" class:on={pinnedNow(message)} aria-pressed={pinnedNow(message)} aria-label={t(pinnedNow(message) ? 'unpin_msg' : 'pin_msg')} title={t(pinnedNow(message) ? 'unpin_msg' : 'pin_msg')} onclick={() => toggleMessagePin(message)}><Icon name={pinnedNow(message) ? 'pin-off' : 'pin'} size={16} /></button>
									<button
										type="button"
										class="act-btn"
										aria-label={t('msg_actions')}
										aria-haspopup="menu"
										title={t('msg_actions')}
										onclick={(e) => {
											const r = e.currentTarget.getBoundingClientRect();
											openGroupMenu(r.left, r.bottom + 4, message, 'menu');
										}}
									>
										<Icon name="more" size={16} />
									</button>
								</div>
							</div>
						{/if}
					{:else}
						{#if !uploads.some((u) => u.peer === active)}<p class="empty-box">{t('no_messages')}</p>{/if}
					{/each}
					{#each uploads.filter((u) => u.peer === active && !u.album) as u (u.key)}
						<div class="bubble mine uploading" class:failed={u.state === 'failed'} data-upload={u.state}>
							{#if u.voice}<VoiceSending voice={u.voice} state={u.state} progress={u.progress} error={u.error} onretry={() => sendUpload(u.key)} oncancel={() => cancelUpload(u.key)} />{:else}
							<UploadPhoto {u} onretry={() => sendUpload(u.key)} oncancel={() => cancelUpload(u.key)} onsize={(w, h) => sizeUpload(u.key, w, h)} />
							{#if u.caption}<p class="selectable">{u.caption}</p>{/if}{/if}
						</div>
					{/each}
					{@render albumUploads()}
					{#if gTypingNames.length}
						<div class="typing-row" data-typing-row role="status"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="sr">{t(gTypingNames.length > 1 ? 'g_typing_many' : 'g_typing_one', { name: gTypingNames.join(', ') })}</span></div>
					{/if}
					{@render jumpButton()}
				</div>
				{@render composerArea(gst.id, true)}
			{:else if activeContact}
				<header class="chat-head">
					<button type="button" class="ibtn back" title={t('back')} aria-label={t('back')} onclick={() => switchChat(null)}><Icon name="back" /></button>
					<button type="button" class="head-who" data-info-open title={t('info')} onclick={() => (infoFor = activeContact.address)}>
						<span class="avatar" aria-hidden="true"><img src={avSrc(activeContact.address)} alt="" class:px={!photoUrls[activeContact.address]} /></span>
						<span class="who">
							<strong>{activeContact.name}{#if activeContact.verified}{@render verifiedMark(14)}{/if}</strong>
							{#if typingIn[activeContact.address]}{@render typingText(t('typing_now'))}{:else}<small>{status === 'online' ? shortAddress(activeContact.address) : `${t(`status_${status}`)}…`}</small>{/if}
						</span>
					</button>
					<button type="button" class="ibtn" data-search-open title={t('search_chat')} aria-label={t('search_chat')} aria-pressed={searchOpen} onclick={() => (searchOpen ? closeSearch() : openSearch())}><Icon name="search" /></button>
					<div class="menu-wrap">
						<button
							type="button"
							class="ibtn kebab"
							aria-label={t('chat_menu')}
							aria-haspopup="menu"
							aria-expanded={menuOpen}
							onclick={() => (menuOpen = !menuOpen)}
						>
							<Icon name="more-v" />
						</button>
						{#if menuOpen}
							<div class="menu" role="menu">
								<button type="button" role="menuitem" onclick={() => openVerify(activeContact.address)}>
									<Icon name="shield" size={16} />{t('verify_safety')}
								</button>
								<button type="button" role="menuitem" onclick={() => togglePinnedChat(activeContact.address)}>
									<Icon name={pins.c.includes(activeContact.address) ? 'pin-off' : 'pin'} size={16} />{t(pins.c.includes(activeContact.address) ? 'unpin_chat' : 'pin_chat')}
								</button>
								<button type="button" role="menuitem" onclick={() => toggleHidePhoto(activeContact.address)}>
									<Icon name={activeContact.hidePhoto ? 'eye' : 'eye-off'} size={16} />{t(activeContact.hidePhoto ? 'photo_show_for' : 'photo_hide_for')}
								</button>
								<button type="button" role="menuitem" onclick={() => toggleMute(activeContact.address)}>
									<Icon name={muted.includes(activeContact.address) ? 'bell' : 'bell-off'} size={16} />{t(muted.includes(activeContact.address) ? 'unmute_chat' : 'mute_chat')}
								</button>
								<button
									type="button"
									role="menuitem"
									class="danger"
									onclick={() => deleteConversation(activeContact.address)}
								>
									<Icon name="trash" size={16} />{t('delete_chat')}
								</button>
								<button
									type="button"
									role="menuitem"
									class="danger"
									onclick={() => deleteContact(activeContact.address)}
								>
									<Icon name="user-x" size={16} />{t('delete_contact')}
								</button>
								<button
									type="button"
									role="menuitem"
									class={blocked.includes(activeContact.address) ? '' : 'danger'}
									onclick={() => toggleBlock(activeContact.address)}
								>
									<Icon name="block" size={16} />{t(blocked.includes(activeContact.address) ? 'unblock' : 'block')}
								</button>
								<button type="button" role="menuitem" class="danger" data-contact-report onclick={() => openReport({ target: activeContact.address, kind: 'contact', chatId: activeContact.address })}>
									<Icon name="alert" size={16} />{t('report')}
								</button>
							</div>
						{/if}
					</div>
				</header>

				{#if activeContact.keyChanged}
					<div class="safety-banner" role="alert">
						<p>{t('safety_changed', { name: activeContact.name })}</p>
						<div class="row">
							<button type="button" class="primary" onclick={() => openVerify(activeContact.address)}>{t('verify_safety')}</button>
							<button type="button" onclick={() => dismissChanged(activeContact.address)}>{t('safety_dismiss')}</button>
						</div>
					</div>
				{/if}

				{#if pinnedMsgs.length}
					{@const shown = pinnedMsgs[pinCursor % pinnedMsgs.length]}
					<div class="pinbar" data-pinbar>
						<button type="button" class="pin-main" aria-label={t('pinned_msg')} title={t('pinned_msg')} onclick={jumpToPin}>
							<span class="pin-ico"><Icon name="pin" size={16} /></span>
							<span class="pin-text">
								{#if pinnedMsgs.length > 1}<small class="pin-n">{t('pinned_of', { i: (pinCursor % pinnedMsgs.length) + 1, n: pinnedMsgs.length })}</small>{/if}
								<span class="pin-prev">{previewOf(shown)}</span>
							</span>
						</button>
						<button type="button" class="ibtn pin-x" data-unpin aria-label={t('unpin_msg')} title={t('unpin_msg')} onclick={() => active && unpinMessage(active, pinKey(shown))}><Icon name="pin-off" size={18} /></button>
					</div>
				{/if}

				{@render chatSearchBar()}

				<div class="messages" bind:this={scroller} use:keepEnd onscroll={onMessagesScroll}>
					{#each chatView.rows as message, i (message.mine + message.id)}
						{@const prev = chatView.rows[i - 1]}
						{@const next = chatView.rows[i + 1]}
						{@const album = chatView.albums.get(itemKey(message))}
						{@const worst = worstOf(message, album)}
						{@const samePrev = !!prev && prev.mine === message.mine && sameDay(prev.ts, message.ts) && message.ts - prev.ts < 180_000}
						{@const sameNext = !!next && next.mine === message.mine && sameDay(next.ts, message.ts) && next.ts - message.ts < 180_000}
						{@const mediaOnly = !!message.att && !isVoice(message.att) && !message.text && !message.reply && !message.preview}
						{#if !prev || !sameDay(prev.ts, message.ts)}
							<div class="date-sep" data-date-sep><span>{dateLabel(message.ts)}</span></div>
						{/if}
						{#if line === itemKey(message)}{@render unreadLine()}{/if}
						<div
							class="bubble"
							class:mine={message.mine}
							class:cont-prev={samePrev}
							class:cont-next={sameNext}
							class:media-only={mediaOnly}
							class:failed={worst.state === 'failed'}
							class:emoji-only={isEmojiOnly(message.text)}
							class:flash={!album && highlighted === (message.mine ? 'm' : 't') + message.id}
							class:sel={!album && msgMenu?.message.id === message.id && msgMenu.message.mine === message.mine}
							data-key={(message.mine ? 'm' : 't') + message.id}
							role="group"
							oncontextmenu={(e) => msgContext(e, photoAt(e.target, message, album))}
							use:appear
							use:swipeReply={{ onreply: () => startReply(photoAt(pressEl, message, album)), haptic: () => platform.haptic?.() }}
							onpointerdown={(e) => pressStart(e, photoAt(e.target, message, album))}
							onpointerup={pressEnd}
							onpointercancel={pressEnd}
							onpointermove={pressMove}
						>
							{#if message.reply}
								<button type="button" class="quote" onclick={() => message.reply && jumpTo(message.reply)}>
									<strong>{quoteName(message.reply.from)}</strong>
									<span>{message.reply.text}</span>
								</button>
							{/if}
							{#if album}
								<Album items={album} marked={highlighted || (msgMenu ? itemKey(msgMenu.message) : '')} onview={(url, a) => showPhoto(url, a, album)} onretry={retryFailed} ondiscard={discardFailed} />
							{:else if message.att && isVoice(message.att)}
								<Voice att={message.att} mine={message.mine} />
							{:else if message.att}
								<Attachment att={message.att} onview={showPhoto} />
							{/if}
							{#if message.unknown}
								<p class="unknown-msg" data-unknown-msg>{t('msg_unknown')}</p>
							{/if}
							{#if message.text || (!message.att && !message.unknown)}
								<p class="selectable">{#if searchKeys.has(messageKey(message))}{#each segments(message.text, searchQuery) as seg, si (si)}{#if seg.hit}<mark class:cur={messageKey(message) === searchCurKey}>{seg.t}</mark>{:else}{seg.t}{/if}{/each}{:else}{#each linkify(message.text) as part, pi (pi)}{#if part.url}<a href={part.url} target="_blank" rel="noopener noreferrer" onclick={(e) => (e.preventDefault(), platform.openExternal(part.url as string))}>{part.t}</a>{:else}{part.t}{/if}{/each}{/if}</p>
							{/if}
							{#if message.preview}
								<div class="bubble-card"><LinkCard preview={message.preview} /></div>
							{/if}
							<div class="foot">
							<small>
								{#if message.edited}<span class="edited">{t('edited')}</span>{' · '}{/if}{timeOf(message.ts)}{#if message.mine}{#if worst.state === 'sent'}{@render ticks(tickLevel(worst))}{:else if worst.state === 'pending'}<span class="pending" role="img" data-state="pending" aria-label={t('state_pending')} title={t('state_pending')}><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg></span>{:else}{' · '}{stateLabel(worst.state)}{/if}{/if}
							</small>
							{#if message.mine && message.state === 'failed' && !album}
								<span class="failed-actions">
									<button type="button" data-retry aria-label={t('att_retry')} title={t('att_retry')} onclick={() => retryFailed(message)}><Icon name="refresh" size={18} /></button>
									<button type="button" data-discard aria-label={t('discard_failed')} title={t('discard_failed')} onclick={() => discardFailed(message)}><Icon name="trash" size={18} /></button>
								</span>
							{/if}
							</div>
						<div class="cluster" role="toolbar" aria-label={t('msg_actions')}>
							<button type="button" aria-label={t('reply')} title={t('reply')} onclick={() => startReply(message)}>
								<Icon name="reply" size={16} />
							</button>
							<button type="button" class:on={pinnedNow(message)} aria-pressed={pinnedNow(message)} aria-label={t(pinnedNow(message) ? 'unpin_msg' : 'pin_msg')} title={t(pinnedNow(message) ? 'unpin_msg' : 'pin_msg')} onclick={() => toggleMessagePin(message)}>
								<Icon name={pinnedNow(message) ? 'pin-off' : 'pin'} size={16} />
							</button>
							<button
								type="button"
								class="act-btn"
								aria-label={t('msg_actions')}
								aria-haspopup="menu"
								title={t('msg_actions')}
								onclick={(e) => {
									const r = e.currentTarget.getBoundingClientRect();
									openMsgMenu(r.left, r.bottom + 4, message, 'menu');
								}}
							>
								<Icon name="more" size={16} />
							</button>
						</div>
						</div>
					{:else}
						{#if !uploads.some((u) => u.peer === active)}<p class="empty-box">{t('no_messages')}</p>{/if}
					{/each}
					{#each uploads.filter((u) => u.peer === active && !u.album) as u (u.key)}
						<div class="bubble mine uploading" class:failed={u.state === 'failed'} data-upload={u.state}>
							{#if u.voice}<VoiceSending voice={u.voice} state={u.state} progress={u.progress} error={u.error} onretry={() => sendUpload(u.key)} oncancel={() => cancelUpload(u.key)} />{:else}
							<UploadPhoto {u} onretry={() => sendUpload(u.key)} oncancel={() => cancelUpload(u.key)} onsize={(w, h) => sizeUpload(u.key, w, h)} />
							{#if u.caption}<p class="selectable">{u.caption}</p>{/if}{/if}
						</div>
					{/each}
					{@render albumUploads()}
					{#if !later && liveIn && liveIn.peer === active}
						<div class="live-line" data-live aria-live="off">
							<span class="live-tag"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>{t('live_tag')}</span>
							<span class="live-text">{liveIn.text}</span>
						</div>
					{/if}
					{#if !later && active && typingIn[active] && !(liveIn && liveIn.peer === active)}
						<div class="typing-row" data-typing-row role="status"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="sr">{t('typing_now')}</span></div>
					{/if}
					{@render jumpButton()}
				</div>

				{@render composerArea(activeContact.address, false)}
			{:else}
<div class="welcome">
					{#if !isDesktop}
						<Logo size={72} />
						<h1>MIGA</h1>
						<p class="tagline">Make Internet Great Again</p>
					{/if}
					<p>{t('pick')}</p>
					<button type="button" class="primary" onclick={openNew}>{t('new_conversation')}</button>
				</div>
			{/if}
		</main>
	{/if}
</div>
{/if}

{#if pageLive && ctx}
	<div class="menu ctx" role="menu" use:inView style:left="{ctx.x}px" style:top="{ctx.y}px">
	{#if gc?.get(ctx.address)}
		{@const gr = gc.get(ctx.address)}
		<button type="button" role="menuitem" onclick={() => ctx && togglePinnedChat(ctx.address)}>
			<Icon name={ctx && pins.c.includes(ctx.address) ? 'pin-off' : 'pin'} size={16} />{t(ctx && pins.c.includes(ctx.address) ? 'unpin_chat' : 'pin_chat')}
		</button>
		<button type="button" role="menuitem" onclick={() => ctx && toggleMute(ctx.address)}>
			<Icon name={gr?.muted ? 'bell' : 'bell-off'} size={16} />{t(gr?.muted ? 'unmute_chat' : 'mute_chat')}
		</button>
	{:else}
		<button type="button" role="menuitem" onclick={() => ctx && openVerify(ctx.address)}>
			<Icon name="shield" size={16} />{t('verify_safety')}
		</button>
		<button type="button" role="menuitem" onclick={() => ctx && togglePinnedChat(ctx.address)}>
			<Icon name={ctx && pins.c.includes(ctx.address) ? 'pin-off' : 'pin'} size={16} />{t(ctx && pins.c.includes(ctx.address) ? 'unpin_chat' : 'pin_chat')}
								</button>
		<button type="button" role="menuitem" onclick={() => ctx && toggleHidePhoto(ctx.address)}>
			<Icon name={ctx && contacts.find((c) => c.address === ctx?.address)?.hidePhoto ? 'eye' : 'eye-off'} size={16} />{t(ctx && contacts.find((c) => c.address === ctx?.address)?.hidePhoto ? 'photo_show_for' : 'photo_hide_for')}
		</button>
		<button type="button" role="menuitem" onclick={() => ctx && toggleMute(ctx.address)}>
			<Icon name={ctx && muted.includes(ctx.address) ? 'bell' : 'bell-off'} size={16} />{t(ctx && muted.includes(ctx.address) ? 'unmute_chat' : 'mute_chat')}
		</button>
		<button type="button" role="menuitem" class="danger" onclick={() => ctx && deleteConversation(ctx.address)}>
			<Icon name="trash" size={16} />{t('delete_chat')}
		</button>
		<button type="button" role="menuitem" class="danger" onclick={() => ctx && deleteContact(ctx.address)}>
			<Icon name="user-x" size={16} />{t('delete_contact')}
		</button>
		<button type="button" role="menuitem" onclick={() => ctx && toggleBlock(ctx.address)}>
			<Icon name="block" size={16} />{t(ctx && blocked.includes(ctx.address) ? 'unblock' : 'block')}
		</button>
		<button type="button" role="menuitem" class="danger" data-ctx-report onclick={() => ctx && openReport({ target: ctx.address, kind: 'contact', chatId: ctx.address })}>
			<Icon name="alert" size={16} />{t('report')}
		</button>
	{/if}
	</div>
{/if}

{#if chatSheet && pageLive}
	{@const addr = chatSheet}
	{@const who = contacts.find((c) => c.address === addr)}
	{@const grp = gc?.get(addr)}
	{@const isMuted = isChatMuted(addr, muted, grp)}
	<MessageSheet
		preview={who?.name ?? grp?.state.name ?? ''}
		onclose={() => (chatSheet = null)}
		actions={[
			{ icon: pins.c.includes(addr) ? 'pin-off' : 'pin', label: t(pins.c.includes(addr) ? 'unpin_chat' : 'pin_chat'), run: () => togglePinnedChat(addr) },
			{ icon: isMuted ? 'bell' : 'bell-off', label: t(isMuted ? 'unmute_chat' : 'mute_chat'), run: () => toggleMute(addr) }
		]}
	/>
{/if}

{#if msgMenu?.kind === 'sheet' && pageLive}
	{@const target = msgMenu.message}
	<MessageSheet
		preview={previewOf(target)}
		onclose={() => (msgMenu = null)}
		actions={[
			{ icon: 'reply', label: t('reply'), run: () => reply(target) },
			{ icon: pinnedNow(target) ? 'pin-off' : 'pin', label: t(pinnedNow(target) ? 'unpin_msg' : 'pin_msg'), run: () => toggleMessagePin(target) },
			...(target.text ? [{ icon: 'copy' as const, label: t('msg_copy'), run: () => void copyMessage(target) }] : []),
			...(target.mine && target.state === 'sent' && !isVoice(target.att) && !target.unknown ? [{ icon: 'edit' as const, label: t('edit_msg'), run: () => startEdit(target) }] : []),
			...(!target.mine && activeContact ? [{ icon: 'alert' as const, label: t('report'), danger: true, run: () => openReport({ target: activeContact.address, kind: 'message', chatId: activeContact.address, messageId: target.id }) }] : []),
			{ icon: 'trash', label: t('delete_msg_me'), danger: true, run: () => void deleteForMe(target) },
			...(target.mine ? [{ icon: 'trash' as const, label: t('delete_msg_all'), danger: true, run: () => void deleteForEveryone(target) }] : [])
		]}
	/>
{:else if msgMenu && pageLive}
	{@const target = msgMenu.message}
	<div
		class="menu ctx msg-menu"
		role="menu"
		tabindex="-1"
		bind:this={msgMenuEl}
		style:left="{msgMenu.x}px"
		style:top="{msgMenu.y}px"
		onkeydown={menuKey}
	>
		<button type="button" role="menuitem" onclick={() => reply(target)}>
			<Icon name="reply" size={16} />{t('reply')}
		</button>
		<button type="button" role="menuitem" onclick={() => toggleMessagePin(target)}>
			<Icon name={pinnedNow(target) ? 'pin-off' : 'pin'} size={16} />{t(pinnedNow(target) ? 'unpin_msg' : 'pin_msg')}
		</button>
		{#if target.text}
			<button type="button" role="menuitem" onclick={() => void copyMessage(target)}>
				<Icon name="copy" size={16} />{t('msg_copy')}
			</button>
		{/if}
		{#if target.mine && target.state === 'sent' && !isVoice(target.att) && !target.unknown}
			<button type="button" role="menuitem" onclick={() => startEdit(target)}>
				<Icon name="edit" size={16} />{t('edit_msg')}
			</button>
		{/if}
		{#if !target.mine && activeContact}
			<button type="button" role="menuitem" class="danger" data-msg-report onclick={() => openReport({ target: activeContact.address, kind: 'message', chatId: activeContact.address, messageId: target.id })}>
				<Icon name="alert" size={16} />{t('report')}
			</button>
		{/if}
		<button type="button" role="menuitem" class="danger" onclick={() => deleteForMe(target)}>
			<Icon name="trash" size={16} />{t('delete_msg_me')}
		</button>
		{#if target.mine}
			<button type="button" role="menuitem" class="danger" onclick={() => deleteForEveryone(target)}>
				<Icon name="trash" size={16} />{t('delete_msg_all')}
			</button>
		{/if}
	</div>
{/if}

{#if gMenu?.kind === 'sheet' && pageLive}
	{@const target = gMenu.message}
	<MessageSheet
		preview={previewOf(target)}
		onclose={() => (gMenu = null)}
		actions={[
			{ icon: 'reply', label: t('reply'), run: () => startGroupReply(target) },
			{ icon: pinnedNow(target) ? 'pin-off' : 'pin', label: t(pinnedNow(target) ? 'unpin_msg' : 'pin_msg'), run: () => toggleMessagePin(target) },
			...(target.text ? [{ icon: 'copy' as const, label: t('msg_copy'), run: () => void copyGroupMessage(target) }] : []),
			...(target.mine && !isVoice(target.att) && !target.unknown && activeGroup && canWrite(activeGroup) ? [{ icon: 'edit' as const, label: t('edit_msg'), run: () => startGroupEdit(target) }] : []),
			...(!target.mine && activeGroup ? [{ icon: 'alert' as const, label: t('report'), danger: true, run: () => openReport({ target: target.from, kind: 'message', groupId: activeGroup.state.id, messageId: target.id }) }] : []),
			{ icon: 'trash', label: t('delete_msg_me'), danger: true, run: () => void groupDeleteMe(target) },
			...(target.mine ? [{ icon: 'trash' as const, label: t('delete_msg_all'), danger: true, run: () => void groupDeleteAll(target) }] : [])
		]}
	/>
{:else if gMenu && pageLive}
	{@const target = gMenu.message}
	<div class="menu ctx msg-menu" role="menu" tabindex="-1" bind:this={gMenuEl} style:left="{gMenu.x}px" style:top="{gMenu.y}px" onkeydown={menuKey}>
		<button type="button" role="menuitem" onclick={() => startGroupReply(target)}><Icon name="reply" size={16} />{t('reply')}</button>
		<button type="button" role="menuitem" onclick={() => toggleMessagePin(target)}>
			<Icon name={pinnedNow(target) ? 'pin-off' : 'pin'} size={16} />{t(pinnedNow(target) ? 'unpin_msg' : 'pin_msg')}
		</button>
		{#if target.text}<button type="button" role="menuitem" onclick={() => void copyGroupMessage(target)}><Icon name="copy" size={16} />{t('msg_copy')}</button>{/if}
		{#if target.mine && !isVoice(target.att) && !target.unknown && activeGroup && canWrite(activeGroup)}<button type="button" role="menuitem" onclick={() => startGroupEdit(target)}><Icon name="edit" size={16} />{t('edit_msg')}</button>{/if}
		{#if !target.mine && activeGroup}<button type="button" role="menuitem" class="danger" data-msg-report onclick={() => openReport({ target: target.from, kind: 'message', groupId: activeGroup.state.id, messageId: target.id })}><Icon name="alert" size={16} />{t('report')}</button>{/if}
		<button type="button" role="menuitem" class="danger" onclick={() => void groupDeleteMe(target)}><Icon name="trash" size={16} />{t('delete_msg_me')}</button>
		{#if target.mine}<button type="button" role="menuitem" class="danger" onclick={() => void groupDeleteAll(target)}><Icon name="trash" size={16} />{t('delete_msg_all')}</button>{/if}
	</div>
{/if}

{#if newMenu && pageLive}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="newmenu-backdrop" onclick={() => (newMenu = false)}></div>
	<div class="menu newmenu" role="menu" data-new-menu>
		<button type="button" role="menuitem" data-new-chat onclick={newChat}><Icon name="user-plus" size={18} />{t('new_conversation')}</button>
		<button type="button" role="menuitem" data-new-group onclick={newGroup}><Icon name="users" size={18} />{t('g_new')}</button>
	</div>
{/if}

{#if gCreateOpen && pageLive}
	<GroupCreate
		contacts={pickableContacts(contacts, blocked).map((c) => ({ address: c.address, name: c.name }))}
		{avSrc}
		photoPreview={pendingNewGroupPhoto?.url ?? null}
		onpickphoto={(file) => void openCropFile(file, 'newGroup')}
		onclearphoto={clearPendingNewGroupPhoto}
		oncreate={createGroup}
		onclose={() => {
			clearPendingNewGroupPhoto();
			gCreateOpen = false;
		}}
	/>
{/if}

{#if gSettingsOpen && activeGroup && identity && gc && pageLive}
	{@const gr = activeGroup}
	{@const gid = gr.state.id}
	<GroupSettings
		rec={gr}
		me={identity.address}
		nameOf={gName}
		{avSrc}
		gavSrc={gAvSrc(gid)}
		hasPhoto={!!groupPhotoUrls[gid]}
		muted={!!gr.muted}
		addable={pickableContacts(contacts, blocked).filter((c) => !gr.state.members.includes(c.address) && !gr.state.banned.includes(c.address)).map((c) => ({ address: c.address, name: c.name }))}
		onrename={async (name) => void (await gc?.engine.rename(gid, name))}
		onphoto={(file) => void openCropFile(file, { group: gid })}
		onremovephoto={() => removeGroupPhoto(gid)}
		onmember={groupMemberAction}
		onunban={async (a) => void (await gc?.engine.unban(gid, a))}
		oninvite={async (a) => {
			try {
				await gc?.engine.invite(gid, a);
			} catch (e) {
				showNotice(t('g_err', { code: e instanceof GroupError ? e.code : 'error' }), 'long');
			}
		}}
		onmute={() => toggleMute(gid)}
		onleave={groupLeave}
		ondelete={groupDelete}
		onsearch={() => ((gSettingsOpen = false), openSearch())}
		onprofile={openProfile}
		onreport={(a) => openReport({ target: a, kind: 'group_member', groupId: gid })}
		onclose={() => (gSettingsOpen = false)}
	/>
{/if}

{#if infoFor && identity && pageLive}
	{@const address = infoFor}
	{@const target = profileTarget(address, identity.address, contacts)}
	{@const who = contacts.find((c) => c.address === address)}
	<ContactInfo
		{target}
		name={who?.name ?? gName(address)}
		{address}
		src={avSrc(address)}
		hasPhoto={!!photoUrls[address]}
		verified={!!who?.verified}
		muted={muted.includes(address)}
		pinned={pins.c.includes(address)}
		blocked={blocked.includes(address)}
		hidePhoto={!!who?.hidePhoto}
		onclose={() => (infoFor = null)}
		onstart={() => fromProfile(address, startChatWith)}
		onsearch={() => fromProfile(address, searchChat)}
		onmute={() => toggleMute(address)}
		onpin={() => togglePinnedChat(address)}
		oncopy={() => copyText(address)}
		onverify={() => fromProfile(address, openVerify)}
		onphoto={() => toggleHidePhoto(address)}
		onblock={() => (target === 'request' ? blockRequest(address) : toggleBlock(address))}
		onreport={() =>
			openReport({
				target: address,
				kind: target === 'request' ? 'request' : activeGroup ? 'group_member' : 'contact',
				chatId: target !== 'request' && activeGroup ? undefined : address,
				groupId: target !== 'request' && activeGroup ? activeGroup.state.id : undefined
			})}
		ondeletechat={() => fromProfile(address, deleteConversation, false)}
		ondelete={() => fromProfile(address, deleteContact, false)}
	/>
{/if}

{#if reportCtx && identity && pageLive}
	{@const r = reportCtx}
	{@const who = contacts.find((c) => c.address === r.target)}
	<ReportSheet
		target={r.target}
		targetName={who?.name ?? gName(r.target)}
		kind={r.kind}
		inGroup={!!r.groupId}
		candidates={reportCandidates}
		focusMessageId={r.messageId}
		blocked={blocked.includes(r.target)}
		destination={reportDestination}
		checkLimit={(addr, reason) => reportStore.checkLimit(addr, reason)}
		pendingIds={pendingReports}
		failedIds={failedReports}
		onretry={retryReport}
		sentIds={sentReportIds}
		onblock={() => blockReportedAddress(r.target)}
		oncopy={copyText}
		onclose={() => (reportCtx = null)}
	/>
{/if}

{#if cropBitmap && pageLive}
	<PhotoCrop bitmap={cropBitmap} onsave={useCroppedPhoto} oncancel={() => { cropBitmap?.close(); cropBitmap = null; cropTarget = null; }} />
{/if}

{#if picked && pageLive}
	<PhotoPreview {enterSends} files={picked.files} bind:caption={pickedCaption} max={MAX_TEXT} error={attError} onsend={(...args) => { const p = picked; const cap = pickedCaption; picked = null; pickedCaption = ''; if (p) void attachFiles(p.peer, args[0], args[1], args[2], cap); }} oncancel={cancelPicked} />
{/if}

{#if viewer && pageLive}
	<Viewer {...viewer} onclose={() => (viewer = null)} />
{/if}

<ConfirmDialog />
{#if protectOpen && pageLive}
	<ProtectAccount
		{auto}
		onbusy={(on) => (protectHold = on)}
		onskip={() => ((protectSkipped = true), (protectHold = false), saveAutoBackupSkip(Date.now()))}
		ondone={() => {
			protectHold = false;
			protectSkipped = true;
			saveAutoBackupSkip(Date.now());
			backedUp('file');
		}}
	/>
{/if}
{#if backupOpen && identity && pageLive}
	<BackupDialog {identity} snapshot={backupSnapshot} last={backupInfo} onsaved={backedUp} onclose={() => (backupOpen = false)} />
{/if}
{#if restoreOpen && ready && pageLive}
	<RestoreDialog replacing={!!identity} onrestore={applyRestored} onclose={() => (restoreOpen = false)} />
{/if}
{#if pageLive}<Shortcuts contacts={chatContacts} entries={switcherEntries} {chats} onchat={openChat} onhit={(address, message) => void openHit(address, message)} />{/if}
{#if scanning}
	<Scanner accept={scanning} held={appLock.held} onresult={scanned} onclose={() => (scanning = null)} />
{/if}

<svelte:window
	onkeydown={(e) => {
		if (appLock.held || !appLock.ready) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') e.preventDefault();
			return;
		}
		if (e.key === 'Escape') onEscape();
		else onShortcutKey(e, shortcutActions);
	}}
	onclick={(e) => {
		ctx = null;
		if (emojiOpen && !(e.target as Element | null)?.closest?.('.emoji-panel, .gif-panel, .picker-bar, .emoji-btn')) emojiOpen = false;
		if (gifOpen && !(e.target as Element | null)?.closest?.('.emoji-panel, .gif-panel, .picker-bar, .emoji-btn')) gifOpen = false;
		// A long-press may be followed by a click on touch screens; keep the menu it just opened.
		if (msgMenu && Date.now() - msgMenu.at > 400 && !(e.target as Element | null)?.closest?.('.act-btn')) msgMenu = null;
		if (!(e.target as Element | null)?.closest?.('.menu-wrap')) menuOpen = false;
	}}
	onblur={() => ((menuOpen = false), (ctx = null), (msgMenu = null))}
	onresize={() => ((menuOpen = false), (ctx = null), (msgMenu = null))}
/>

<style>
	.shell {
		font-size: var(--fs-body);
		display: grid;
		grid-template-columns: 22rem 1fr;
		grid-template-rows: 3.5rem 1fr;
		height: calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom));
	}

	/* Top bar, same as the landing page */

	/* Connection dot: the state in one glance, used in the phone list title and chat header. */
	.dot {
		display: inline-block;
		flex: none;
		width: 0.5rem;
		height: 0.5rem;
		margin-left: 0.5rem;
		border-radius: 50%;
		background: var(--dim);
		vertical-align: middle;
	}
	.dot.online {
		background: var(--accent-2);
	}
	.dot.offline {
		background: var(--danger);
	}

	/* Sidebar */
	.card {
		padding: 1rem;
		border: 0;
		border-radius: var(--radius-lg);
		background: var(--panel);
	}
	h2 {
		margin: 0 0 0.6rem;
		color: var(--dim);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	code {
		display: block;
		padding: 0.6rem 0.7rem;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--bg);
		color: var(--link);
		font-size: 0.75rem;
		line-height: 1.5;
		overflow-wrap: anywhere;
		user-select: all;
	}
	.row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.4rem;
	}

	/* Profile and first-run screen */
	.blocked-bar .quote-text span {
		white-space: normal;
	}
	.hidden,
	.contacts.hidden {
		display: none;
	}
	.searchbar .count {
		min-width: 3.4rem;
		text-align: center;
		font-size: 0.8rem;
		color: var(--muted);
		white-space: nowrap;
	}
	:global(mark) {
		background: color-mix(in srgb, #f2b84b 38%, transparent);
		color: inherit;
		border-radius: 2px;
		padding: 0 0.08em;
	}
	:global(mark.cur) {
		background: #f2b84b;
		color: #1a1200;
		outline: 1.5px solid #f2b84b;
	}
	.gresults {
		overflow-y: auto;
		flex: 1;
		min-height: 0;
	}
	.ggroup h3 {
		margin: 0;
		padding: 0.6rem 0.9rem 0.2rem;
		font-size: 0.78rem;
		letter-spacing: 0.04em;
		color: var(--dim);
	}
	.ggroup ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.ghit {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.15rem;
		width: 100%;
		padding: 0.5rem 0.9rem;
		border: 0;
		border-radius: 0;
		background: transparent;
		text-align: left;
		color: var(--text);
	}
	.ghit:hover {
		background: var(--panel-2);
	}
	.ghit small {
		color: var(--muted);
	}
	.gsnip {
		overflow-wrap: anywhere;
	}
	.empty p {
		margin: 0 0 0.8rem;
	}
	.empty-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.invite-held {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.invite-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.invite-head h2 {
		margin: 0;
	}
	.invite-langs {
		width: auto;
	}
	.invite-langs button {
		min-height: 2rem;
		min-width: 2.5rem;
		padding: 0 0.5rem;
		font-size: 0.78rem;
		font-weight: 600;
	}
	.invite-preview {
		margin: 0;
		padding: 0.7rem 0.8rem;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--bg);
		color: var(--text);
		font-size: 0.85rem;
		line-height: 1.45;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.invite-fallback {
		width: 100%;
		min-height: 5.5rem;
		padding: 0.65rem 0.75rem;
		border: 1px solid var(--accent);
		border-radius: var(--radius);
		background: var(--bg);
		color: var(--text);
		font: inherit;
		font-size: 0.82rem;
		line-height: 1.45;
		resize: vertical;
		box-sizing: border-box;
	}
	.menu-wrap {
		position: relative;
	}
	.kebab {
		display: grid;
		place-items: center;
		width: 2.2rem;
		height: 2.2rem;
		padding: 0;
	}
	.field {
		display: grid;
		gap: 0.3rem;
		color: var(--muted);
		font-size: 0.8rem;
	}
	.check {
		display: flex;
		align-items: flex-start;
		gap: 0.55rem;
		color: var(--text);
		font-size: 0.85rem;
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 1rem;
		height: 1rem;
		margin: 0.2rem 0 0;
		padding: 0;
		accent-color: var(--accent);
	}
	.hint {
		margin: 0;
		color: var(--dim);
		font-size: 0.78rem;
	}
	.hint.warn {
		color: var(--link);
	}
	.unknown-msg {
		margin: 0;
		font-size: 0.86rem;
		color: var(--dim);
		line-height: 1.4;
	}
	.page-idle {
		min-height: 100%;
		display: grid;
		place-content: center;
		gap: 1rem;
		padding: 1.25rem;
		text-align: center;
		background: var(--bg);
		color: var(--text);
	}
	.page-idle p {
		margin: 0;
		font-size: 1.05rem;
		color: var(--heading);
	}
	.page-idle button {
		justify-self: center;
		min-width: 10rem;
		padding: 0.65rem 1rem;
		border: 0;
		border-radius: 0.5rem;
		background: var(--accent);
		color: #fff;
		font: inherit;
	}
	.onboard {
		grid-column: 1 / -1;
		display: grid;
		place-items: center;
		min-height: 0;
		padding: 1.25rem;
		overflow-y: auto;
	}
	.onboard .card {
		display: grid;
		gap: 0.8rem;
		width: 100%;
		max-width: 30rem;
		padding: 1.75rem;
	}
	.onboard h1 {
		margin: 0.3rem 0 0;
		color: var(--heading);
		font-size: 1.5rem;
	}
	.onboard .lead {
		margin: 0 0 0.3rem;
		color: var(--muted);
		font-size: 0.92rem;
	}
	.onboard button {
		padding: 0.7rem 1rem;
	}
	.code-input,
	.code {
		font-family: var(--font-mono);
		font-size: 1.35rem;
		font-weight: 700;
		letter-spacing: 0.14em;
		text-align: center;
		text-transform: uppercase;
	}
	.code-input::placeholder {
		font-weight: 400;
	}

	/* Settings v0.8.x: grouped list that opens pages (phone) or a two-column panel (wide). */
	.set {
		display: grid;
		flex: 1;
		grid-template-columns: minmax(0, 1fr);
		min-height: 0;
		overflow: hidden;
	}
	.set.two {
		grid-template-columns: 15rem minmax(0, 1fr);
	}
	.set-nav {
		display: grid;
		align-content: start;
		gap: 0.9rem;
		min-height: 0;
		padding: 1rem 0.75rem;
		overflow-y: auto;
	}
	.set.two .set-nav {
		gap: 0.5rem;
		padding: 0.9rem 0.6rem;
		border-right: 1px solid var(--line);
		background: var(--panel);
	}
	.set-gh {
		margin: 0 0 0.4rem 0.35rem;
	}
	.set.two .set-gh {
		display: none;
	}
	.set-rows {
		display: grid;
		overflow: hidden;
		border-radius: var(--radius-lg);
		background: var(--panel);
		box-shadow: 0 0 0 1px var(--edge, transparent);
	}
	.set.two .set-rows {
		box-shadow: none;
		gap: 2px;
		border: 0;
		border-radius: 0;
		background: transparent;
	}
	.shell .set-nav button.set-row {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		width: 100%;
		min-height: 3.5rem;
		height: auto;
		padding: 0 1rem;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-size: var(--fs-body);
		font-weight: 400;
		text-align: left;
	}
	.set-row > :global(.icon) {
		color: var(--muted);
	}
	.set-row > :global(.icon:last-child) {
		color: var(--dim);
		opacity: 0.7;
	}
	.set-label {
		flex: 1;
		line-height: 1.5;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.set-sum {
		color: var(--muted);
		font-size: var(--fs-small);
	}
	.shell .set-nav button.set-row:hover:not(:disabled) {
		background: var(--panel-2);
		color: var(--text);
	}
	.shell .set-nav button.set-row:focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: -2px;
	}
	.set.two .set-nav {
		grid-auto-rows: max-content;
	}
	.set.two .set-nav {
		align-content: start;
		grid-template-rows: none;
	}
	.set.two .set-group:last-child {
		position: sticky;
		bottom: 0;
	}
	.shell .set.two .set-nav button.set-row {
		min-height: 34px;
		padding: 0 0.7rem;
		border-radius: var(--radius);
		font-size: 13px;
		gap: 0.65rem;
	}
	.shell .set.two .set-nav button.set-row.on {
		background: var(--panel-2);
		color: var(--heading);
	}
	.shell .set.two .set-nav button.set-row.on > :global(.icon:first-child) {
		color: var(--accent-2);
	}
	.set.two .set-row > :global(.icon:last-child),
	.set.two .set-sum {
		display: none;
	}
	/* The page title repeats the first card's heading on a phone; Privacy, Notifications and Advanced keep their card headings. */
	.set:not(.two) .set-body:not([data-page='privacy']):not([data-page='notifications']):not([data-page='advanced']) > :global(.card:first-child > h2) {
		display: none;
	}
	.set-body {
		min-height: 0;
		animation: set-in 0.18s ease-out;
	}
	.set.two .set-body {
		justify-items: start;
		padding: 1.25rem 1.5rem;
	}
	.set.two .set-body .card {
		max-width: 38rem;
	}
	@keyframes set-in {
		from {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.set-body {
			animation: none;
		}
	}

	/* Settings */
	.settings {
		display: grid;
		align-content: start;
		justify-items: center;
		gap: 0.9rem;
		min-height: 0;
		padding: 1.25rem;
		overflow-y: auto;
	}
	.settings .card {
		display: grid;
		gap: 0.7rem;
		box-shadow: 0 0 0 1px var(--edge, transparent);
		width: 100%;
		max-width: min(40rem, 100%);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.settings h2 {
		margin: 0;
	}
	.devices {
		display: grid;
		gap: 0.4rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.devices li {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--bg);
	}
	.devices li.empty {
		border-style: dashed;
		background: transparent;
	}
	.devices button {
		flex: none;
		padding: 0.3rem 0.7rem;
		font-size: 0.8rem;
	}
	.link-box {
		display: grid;
		gap: 0.6rem;
		padding: 1rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--bg);
	}
	h3 {
		margin: 0;
		color: var(--muted);
		font-size: 0.8rem;
		font-weight: 500;
	}
	.code {
		margin: 0;
		color: var(--heading);
		user-select: all;
	}
	button.danger {
		border-color: var(--danger);
		color: var(--danger);
	}
	button.danger:hover:not(:disabled) {
		border-color: var(--danger);
		background: var(--danger);
		color: var(--bg);
	}

	/* Controls */
	button {
		padding: 0.5rem 0.9rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--link);
		font-size: 0.85rem;
		font-weight: 500;
		cursor: pointer;
		transition:
			background-color 0.2s ease,
			color 0.2s ease,
			border-color 0.2s ease;
	}
	button:hover:not(:disabled) {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	button.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	button.primary:hover:not(:disabled) {
		border-color: var(--accent-2);
		background: var(--accent-2);
	}
	button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	input {
		width: 100%;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--bg);
		font-size: 0.9rem;
		transition: border-color 0.2s ease;
	}
	input::placeholder {
		color: var(--dim);
	}
	input:focus {
		border-color: var(--accent-2);
		outline: none;
	}
	.notice {
		margin: 0;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--panel-2);
		font-size: 0.85rem;
	}
	.notice-btn {
		display: block;
		width: 100%;
		min-height: 0;
		border: 0;
		color: var(--text);
		text-align: left;
		cursor: pointer;
	}
	.chat-notice-anchor {
		position: relative;
		flex: none;
		height: 0;
		z-index: 25;
	}
	.chat-notice {
		position: absolute;
		left: 50%;
		bottom: 10px;
		transform: translateX(-50%);
		max-width: min(calc(100% - 24px), 32rem);
		min-height: 0;
		margin: 0;
		padding: 0.55rem 0.9rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--panel);
		color: var(--heading);
		font-size: 0.85rem;
		line-height: 1.35;
		text-align: center;
		overflow-wrap: anywhere;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.22);
		cursor: pointer;
	}

	/* Conversation list */
	/* Touch: no sticky hover and no "selected" tint on the phone list (the chat covers it), so a tapped row does not stay lit while the screen slides. */
	@media (hover: none) {
		.contact {
			transition: transform 0.15s ease-out, background-color 0.15s ease-out;
		}
	}
	.avatar img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.avatar img.px {
		image-rendering: pixelated;
	}
	.avatar.big {
		width: 4.5rem;
		height: 4.5rem;
	}
	.safety > .avatar.big {
		justify-self: center;
	}
	.photo-edit {
		display: flex;
		align-items: center;
		gap: 1rem;
		width: 100%;
	}
	.photo-edit .field {
		flex: 1;
		min-width: 0;
	}
	small {
		color: var(--muted);
		font-size: 0.75rem;
	}
	.ticks {
		display: inline-flex;
		vertical-align: -2px;
		color: var(--muted);
	}
	.ticks.read {
		color: var(--link);
	}
	.bk-status {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--text);
		font-size: 0.88rem;
	}
	.bk-status :global(.icon) {
		color: var(--accent-2);
	}
	.bk-status.bad :global(.icon) {
		color: var(--danger);
	}
	.set-sum.bad {
		color: var(--danger);
	}
	.notify-banner {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.5rem 0.5rem 0.5rem 0.75rem;
		border-radius: 12px;
		background: var(--panel-2);
	}
	.hx-banner {
		display: grid;
		gap: 0.4rem;
		padding: 0.65rem 0.75rem;
		border-radius: 12px;
		background: var(--panel-2);
	}
	.hx-banner p {
		margin: 0;
		font-size: 0.82rem;
		color: var(--text);
	}
	.hx-bar {
		height: 4px;
		border-radius: 2px;
		background: var(--panel-2);
		overflow: hidden;
	}
	.hx-bar span {
		display: block;
		height: 100%;
		background: var(--accent);
		transition: width 0.3s ease;
	}
	.notify-banner p {
		flex: 1;
		min-width: 0;
		margin: 0;
		color: var(--text);
		font-size: 0.78rem;
		line-height: 1.35;
	}
	.notify-banner button {
		flex: none;
		width: auto;
		min-height: var(--ctl);
		padding: 0 0.7rem;
		font-size: 0.8rem;
	}
	.notify-banner button.quiet {
		border-color: transparent;
		background: transparent;
		color: var(--muted);
	}
	.verified-mark {
		display: inline-flex;
		margin-left: 0.3rem;
		vertical-align: -0.12em;
		color: var(--accent-2, var(--accent));
	}
	.safety-banner {
		display: grid;
		gap: 0.5rem;
		margin: 0.5rem;
		padding: 0.7rem 0.8rem;
		border: 1px solid var(--danger);
		border-radius: var(--radius-lg);
		background: var(--panel);
	}
	.safety-banner p {
		margin: 0;
		font-size: 0.85rem;
	}
	.safety-banner .row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.safety-number {
		display: grid;
		grid-template-columns: repeat(4, auto);
		justify-content: center;
		/* Shrinks on narrow phones (320 to 400 px) so the four columns never overflow. */
		gap: 0.5rem clamp(0.5rem, 3vw, 1.1rem);
		font-family: var(--font-mono);
		font-size: clamp(0.95rem, 4.6vw, 1.25rem);
		letter-spacing: 0.06em;
		color: var(--heading);
	}
	.safety-state {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin: 0;
		justify-content: center;
		color: var(--dim);
		font-size: 0.85rem;
	}
	.safety-state.ok {
		color: var(--accent-2, var(--accent));
	}
	.safety .row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		justify-content: center;
	}
	.warn-box {
		color: var(--danger);
		font-weight: 600;
	}
	.empty {
		color: var(--muted);
		font-size: 0.9rem;
	}

	/* Chat */
	main {
		background: var(--bg);
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.back {
		display: none;
	}
	.live-line {
		align-self: flex-start;
		max-width: min(36rem, 85%);
		padding: 0.4rem 0.75rem 0.45rem;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-lg);
		border-bottom-left-radius: var(--radius);
		background: transparent;
		color: var(--muted);
		font-size: 0.9rem;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.live-text {
		font-style: italic;
	}
	.live-tag {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin-bottom: 0.15rem;
		font-size: 0.68rem;
		font-style: normal;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		opacity: 0.85;
	}
	.typing-row {
		align-self: flex-start;
		margin-top: 8px;
		padding: 0.6rem 0.8rem;
		border-radius: 16px;
		border-bottom-left-radius: 5px;
		background: var(--bubble-in);
		color: var(--muted);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.dots {
		display: inline-flex;
		gap: 3px;
		align-items: center;
	}
	.dots i {
		width: 4px;
		height: 4px;
		border-radius: 50%;
		background: currentColor;
		animation: typing-dot 1.2s infinite ease-in-out;
	}
	.dots i:nth-child(2) {
		animation-delay: 0.15s;
	}
	.dots i:nth-child(3) {
		animation-delay: 0.3s;
	}
	@keyframes typing-dot {
		0%,
		60%,
		100% {
			opacity: 0.3;
			transform: translateY(0);
		}
		30% {
			opacity: 1;
			transform: translateY(-2px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.dots i {
			animation: none;
			opacity: 0.7;
		}
	}
	.pinbar {
		display: flex;
		flex: none;
		align-items: center;
		min-height: 2.25rem;
		border-bottom: 1px solid var(--line);
		background: var(--panel);
	}
	.pin-main {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 0.6rem;
		min-width: 0;
		min-height: 2.25rem;
		padding: 0.2rem 0.5rem 0.2rem 0.9rem;
		border: 0;
		border-left: 3px solid var(--accent-2);
		background: transparent;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.pin-ico {
		display: grid;
		color: var(--accent-2);
	}
	.pin-text {
		display: grid;
		min-width: 0;
	}
	.pin-n {
		color: var(--accent-2);
		font-size: 0.68rem;
	}
	.pin-prev {
		overflow: hidden;
		color: var(--muted);
		font-size: 0.85rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pin-x {
		flex: none;
	}
	.pin-mark {
		display: inline-grid;
		color: var(--muted);
	}
	.auto-row {
		display: grid;
		gap: 0.35rem;
		margin: 0.6rem 0;
	}
	.auto-load.off .auto-row {
		opacity: 0.5;
	}
	.seg3 {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 2px;
		padding: 2px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--bg);
	}
	.seg3 button {
		min-height: 2.25rem;
		padding: 0 0.4rem;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--muted);
		font: inherit;
		font-size: 0.85rem;
		cursor: pointer;
	}
	.seg3 button.on {
		background: var(--panel-2);
		color: var(--heading);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.bubble.cont-prev:not(.mine) {
		border-top-left-radius: 6px;
	}
	.bubble.mine.cont-prev {
		border-top-right-radius: 6px;
	}
	.bubble.cont-next:not(.mine) {
		border-bottom-left-radius: 6px;
	}
	.bubble.mine.cont-next {
		border-bottom-right-radius: 6px;
	}
	.bubble.media-only :global(.att) {
		margin-bottom: 0;
	}
	.bubble.media-only .foot {
		position: absolute;
		right: 0.55rem;
		bottom: 0.55rem;
		min-height: 0;
		padding: 0.14rem 0.45rem;
		border-radius: 999px;
		background: rgba(17, 17, 18, 0.72);
		color: #ffffff;
	}
	.bubble.media-only .foot small,
	.bubble.media-only .foot .ticks,
	.bubble.media-only .foot .pending {
		color: #ffffff;
	}
	.bubble.media-only .foot .ticks.read {
		color: var(--accent-2);
	}
	.bubble.flash {
		background: var(--panel-2);
	}
	.quote {
		display: block;
		width: 100%;
		margin: 0 0 0.35rem;
		padding: 0.25rem 0.5rem;
		border: 0;
		border-left: 3px solid var(--accent-2);
		border-radius: var(--radius);
		background: var(--bg);
		color: var(--muted);
		font: inherit;
		font-size: 0.85em;
		text-align: left;
		cursor: pointer;
	}
	.quote strong,
	.quote span,
	.quote-text strong,
	.quote-text span {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.quote span,
	.replybar:not(.blocked-bar) .quote-text span {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	/* A quote in the chat: three lines, whatever its sender put in it. */
	.quote span {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	.replybar:not(.blocked-bar) .quote-text span {
		max-height: 4.5em;
		overflow-y: auto;
	}
	.blocked-bar button {
		flex: none;
	}
	.replybar {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.5rem 1.25rem;
		border-top: 1px solid var(--line);
		border-left: 3px solid var(--accent-2);
		background: var(--panel);
		color: var(--muted);
		font-size: 0.85em;
	}
	.quote-text {
		flex: 1;
		min-width: 0;
	}
	.replybar button {
		border: 0;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.pending {
		display: inline-flex;
		vertical-align: -2px;
		color: var(--muted);
	}
	.failed-actions {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		margin-left: 0.25rem;
		vertical-align: middle;
	}
	.failed-actions button {
		display: grid;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--danger);
		cursor: pointer;
	}
	.failed-actions button:hover,
	.failed-actions button:focus-visible {
		background: var(--panel-2);
	}
	@media (hover: hover) and (pointer: fine) {
		.failed-actions button {
			width: 1.75rem;
			height: 1.75rem;
		}
	}
	.bubble p {
		margin: 0 0 0.15rem;
		font-size: var(--fs-msg);
		color: var(--heading);
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.composer .emoji-btn,
	.composer .attach-btn {
		flex: none;
		display: grid;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		min-height: 2.25rem;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.file-input {
		display: none;
	}
	.prevbar {
		padding: 0.5rem 1.25rem 0;
		background: var(--panel);
		border-top: 1px solid var(--line);
	}
	.prevbar + :global(.composer) {
		border-top: 0;
	}
	.bubble-card {
		margin: 0.35rem 0;
		min-width: 0;
		width: min(20rem, 100%);
	}
	.att-error {
		margin: 0;
		padding: 0.4rem 1.25rem;
		border-top: 1px solid var(--danger);
		background: var(--panel);
		color: var(--danger);
		font-size: 0.85em;
	}
	main.dragging {
		outline: 2px dashed var(--accent-2);
		outline-offset: -6px;
	}
	.bubble :global(.att) {
		margin-bottom: 0.3rem;
	}
	.composer .emoji-btn:hover:not(:disabled),
	.composer .attach-btn:hover:not(:disabled),
	.composer .emoji-btn[aria-expanded='true'] {
		border: 0;
		background: none;
		color: var(--accent-2);
	}
	.bubble .edited {
		font-style: italic;
	}
	.bubble.emoji-only p {
		font-size: 2.6rem;
		line-height: 1.2;
	}
	.center {
		margin: auto;
		padding: 1rem;
		text-align: center;
	}
	.welcome {
		display: grid;
		justify-items: center;
		gap: 0.4rem;
		max-width: 30rem;
		margin: auto;
		padding: 2rem;
		color: var(--muted);
		text-align: center;
	}
	.welcome h1 {
		margin: 0.8rem 0 0;
		color: var(--heading);
		font-size: 2.2rem;
		letter-spacing: 0.1em;
		line-height: 1;
	}
	.welcome .tagline {
		margin: 0 0 0.8rem;
		color: var(--link);
		font-weight: 600;
	}
	.welcome p {
		margin: 0;
	}

	/* Nothing may be wider than the screen: grid and flex children shrink instead of pushing the page out. */

	/* Desktop: a fixed two-pane messenger. Nothing scrolls except the list and the message area. */
	.shell.desktop {
		grid-template-columns: 300px minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr);
		height: calc(100vh - env(safe-area-inset-top) - env(safe-area-inset-bottom));
		overflow: hidden;
	}
	.side-bottom {
		cursor: pointer;
	}
	.shell.desktop .icon-btn {
		display: grid;
		flex: none;
		place-items: center;
		width: 2rem;
		height: 2rem;
		padding: 0;
		border-color: transparent;
	}
	.shell.desktop .icon-btn:hover:not(:disabled),
	.shell.desktop .icon-btn.on {
		border-color: transparent;
		background: var(--panel-2);
		color: var(--link);
	}
	.shell.desktop .settings {
		flex: 1;
	}
	.shell.desktop .welcome {
		gap: 0.8rem;
	}

	/* Desktop: compact, quiet controls in the spirit of macOS apps. Web and mobile keep their sizes. */
	/* Buttons with two lines of text (quotes, search hits, the pin bar) grow with their content. */
	.shell.desktop button:not(.contact):not(:where(.quote, .ghit, .pin-main, .person)) {
		min-height: 0;
		height: 28px;
		padding: 0 0.7rem;
		border-radius: var(--radius);
		font-size: 13px;
		line-height: 1;
	}
	.shell.desktop button.kebab {
		padding: 0;
	}
	.shell.desktop .chat-head .close {
		display: grid;
		place-items: center;
		width: 28px;
		padding: 0;
		border-color: transparent;
		color: var(--muted);
	}
	.shell.desktop .chat-head .close:hover:not(:disabled) {
		background: var(--panel-2);
		color: var(--heading);
		border-color: transparent;
	}
	/* Desktop hover and keyboard focus: flat colour shifts only, 110 ms, no glow or motion. */
	.shell.desktop button:not(.contact):not(.primary):not(.icon-btn):not(.close):not(.danger):hover:not(:disabled) {
		border-color: var(--accent-2);
		background: var(--panel-2);
		color: var(--heading);
	}
	.shell.desktop button.primary:hover:not(:disabled) {
		border-color: var(--accent-2);
		background: var(--accent-2);
		color: var(--accent-ink);
	}
	.shell.desktop button.danger:hover:not(:disabled) {
		border-color: var(--danger);
		background: var(--panel-2);
		color: var(--danger);
	}
	.shell.desktop .icon-btn:hover:not(:disabled),
	.shell.desktop .chat-head .close:hover:not(:disabled) {
		border-color: var(--line-strong);
		background: var(--panel-2);
		color: var(--heading);
	}
	.shell.desktop .icon-btn.on {
		border-color: transparent;
		background: var(--panel-2);
	}
	.shell.desktop input {
		height: 32px;
		padding: 0 0.65rem;
		border-radius: var(--radius);
		font-size: 13px;
	}
	.shell.desktop .check input {
		height: 1rem;
		padding: 0;
	}
	.shell.desktop .card,
	.shell.desktop .onboard .card {
		padding: 0.85rem 1rem;
		border-radius: var(--radius-lg);
	}
	.shell.desktop .onboard .card {
		padding: 1.4rem;
		gap: 0.7rem;
		justify-items: start;
	}
	.shell.desktop .onboard .card > :global(.logo) {
		width: 44px;
		height: 44px;
	}
	.shell.desktop .onboard .card input {
		justify-self: stretch;
	}
	.shell.desktop .onboard button {
		padding: 0 0.8rem;
	}
	.shell.desktop .settings {
		gap: 0.7rem;
		padding: 1rem;
	}
	.shell.desktop .settings .card {
		justify-items: start;
		gap: 0.6rem;
	}
	.shell.desktop .settings .card > :global(*) {
		max-width: 100%;
	}
	.shell.desktop .settings .card :is(code, input, .devices, .link-box, .notice, .hint, p) {
		justify-self: stretch;
	}
	.shell.desktop .row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.shell.desktop .devices button {
		padding: 0 0.6rem;
		font-size: 12px;
		height: 26px;
	}
	/* The desktop sidebar has no padding of its own, so its notices bring their margin. */
	.seg {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.4rem;
	}
	.seg.seg-wide {
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
	}
	.seg button[aria-pressed='true'] {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
	}
	.about-name {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0;
		color: var(--heading);
	}
	.about-links {
		grid-template-columns: repeat(3, auto);
		justify-content: start;
	}
	.onboard-lang {
		position: fixed;
		top: 0.75rem;
		right: 0.75rem;
	}

	/* Icon buttons: 44 px hit area, same on web, mobile and desktop. */
	.shell button.ibtn.ibtn {
		display: inline-grid;
		flex: none;
		place-items: center;
		width: var(--icon-btn);
		height: var(--icon-btn);
		min-height: var(--icon-btn);
		padding: 0;
		border-color: transparent;
		border-radius: 50%;
		background: transparent;
		color: var(--muted);
		font-size: inherit;
	}
	.shell button.ibtn.ibtn:hover:not(:disabled) {
		border-color: transparent;
		background: var(--panel-2);
		color: var(--heading);
	}
	.shell button.ibtn.ibtn.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	.shell button.ibtn.ibtn.primary:hover:not(:disabled) {
		border-color: var(--accent-2);
		background: var(--accent-2);
		color: var(--accent-ink);
	}
	.shell button.ibtn.ibtn:disabled {
		opacity: 0.4;
	}
	.shell button.ibtn.ibtn.back {
		display: none;
	}
	.shell .replybar:not(.blocked-bar) > button {
		display: grid;
		place-items: center;
		width: 2.5rem;
		height: 2.5rem;
		min-height: 2.5rem;
		padding: 0;
		border-color: transparent;
	}

	/* v0.8 consistency pass: one button, one icon size, one heading style, one spacing rhythm. */
	.with-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
	}
	.settings .card > .with-icon {
		justify-self: start;
	}
	h3 {
		color: var(--dim);
		font-size: 0.75rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.who.title {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.who.title :global(.icon) {
		color: var(--dim);
	}
	.chat-head .who.title strong {
		font-size: 0.92rem;
	}
	/* Sub screens (settings, new conversation, safety number): a single bar, not three. */
	.shell.sub:not(.desktop) {
		grid-template-rows: minmax(0, 1fr);
	}
	/* Buttons in a row are equal in width, the last odd one spans. Same on every platform. */
	.row,
	.shell.desktop .row,
	.safety-banner .row,
	.safety .row {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.5rem;
	}
	.row.stack {
		grid-template-columns: minmax(0, 1fr);
	}
	.row > :global(button:only-child),
	.row > :global(button:first-child:nth-last-child(3)) {
		grid-column: 1 / -1;
	}
	.about-links,
	.shell.desktop .about-links {
		grid-template-columns: repeat(3, auto);
		justify-content: start;
	}
	.empty-box {
		max-width: 22rem;
		margin: auto;
		padding: 10px 16px;
		border-radius: 14px;
		background: var(--panel-2);
		color: var(--muted);
		font-size: var(--fs-row);
		line-height: 1.5;
		text-align: center;
	}
	.devices li.empty {
		border-color: var(--line-strong);
		color: var(--muted);
	}
	/* Bubble footer: time and actions share a line below the text, never on top of it. */
	.foot {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.35rem;
		min-height: 1rem;
		margin-top: 0.1rem;
	}
	/* The time sits at the end of the last line when it fits there, and drops below it when it does not. */
	.bubble p {
		display: inline;
	}
	.bubble:not(.media-only) .foot {
		float: right;
		margin: 0.42rem 0 -0.08rem 0.7rem;
	}
	.foot small {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.7rem;
		font-variant-numeric: tabular-nums;
	}
	/* Message actions. Touch has the long-press sheet; with a mouse the cluster sits just outside the bubble, never on its text. */
	.cluster {
		display: none;
	}
	@media (hover: hover) and (pointer: fine) {
		.bubble {
			max-width: min(30rem, 85%, calc(100% - 5.5rem));
		}
		.cluster {
			position: absolute;
			top: 0;
			right: calc(100% + 0.3rem);
			z-index: 2;
			display: flex;
			padding: 2px;
			border: 1px solid var(--line-strong);
			border-radius: var(--radius);
			background: var(--panel);
			opacity: 0;
			pointer-events: none;
			transition: opacity 0.12s;
		}
		.bubble:not(.mine) .cluster {
			right: auto;
			left: calc(100% + 0.3rem);
		}
		.bubble:hover .cluster,
		.bubble:focus-within .cluster,
		.bubble.sel .cluster {
			opacity: 1;
			pointer-events: auto;
		}
		.cluster button {
			display: grid;
			place-items: center;
			width: 1.75rem;
			height: 1.75rem;
			min-height: 0;
			padding: 0;
			border: 0;
			border-radius: 4px;
			background: transparent;
			color: var(--muted);
			cursor: pointer;
		}
		.cluster button.on {
			color: var(--accent-2);
		}
		.cluster button:hover,
		.cluster button:focus-visible {
			background: var(--panel-2);
			color: var(--heading);
		}
	}
	/* Touch: no text selection menu fighting the long-press sheet. */
	@media (hover: none), (pointer: coarse) {
		.bubble {
			-webkit-touch-callout: none;
			-webkit-user-select: none;
			user-select: none;
		}
		.bubble :global(.selectable) {
			-webkit-user-select: none;
			user-select: none;
		}
	}
	.bubble.mine small,
	.bubble.mine .ticks {
		color: color-mix(in srgb, var(--text) 84%, transparent);
	}
	.bubble.mine .ticks.read {
		color: var(--accent-2);
	}
	.bubble p :global(a),
	.bubble p a {
		color: var(--link);
		text-decoration: underline;
		text-underline-offset: 2px;
		overflow-wrap: anywhere;
	}
	.bubble.mine p a {
		color: var(--heading);
	}
	/* Composer: grows to a few lines, then scrolls. */
	.composer-input {
		flex: 1;
		min-width: 0;
		min-height: 2.25rem;
		max-height: 8.5rem;
		padding: 0.42rem 0.5rem;
		border: 0;
		border-radius: 0;
		background: transparent;
		font-size: 0.94rem;
		line-height: 1.4rem;
		resize: none;
		overflow-y: hidden;
	}
	.composer-input::placeholder {
		color: var(--dim);
	}
	.composer-input:focus {
		outline: none;
	}
	.shell.desktop .composer-input {
		min-height: 30px;
		padding: 5px 0.45rem;
		font-size: 13.5px;
		line-height: 20px;
	}
	.shell.desktop .composer .attach-btn,
	.shell.desktop .composer .emoji-btn {
		width: 30px;
		height: 30px;
		min-height: 30px;
		padding: 0;
	}

	/* Bottom tab bar of the emoji / GIF panel (like a phone keyboard): the active tab is a filled pill. */
	.picker-bar {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.35rem 1.25rem;
		border-top: 1px solid var(--line);
		background: var(--panel);
	}
	.picker-bar .grow {
		flex: 1;
	}
	.picker-bar .ptab {
		display: inline-grid;
		place-items: center;
		min-width: 2.75rem;
		height: 2.25rem;
		min-height: 2.25rem;
		padding: 0 0.7rem;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--muted);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		cursor: pointer;
	}
	.picker-bar .ptab:hover:not(:disabled) {
		background: var(--panel-2);
		color: var(--heading);
	}
	.picker-bar .ptab.on,
	.picker-bar .ptab.on:hover:not(:disabled) {
		background: var(--accent);
		color: var(--accent-ink);
	}
	.picker-bar .ptab:disabled {
		opacity: 0.4;
	}

	@keyframes nav-in-right {
		from {
			transform: translateX(100%);
		}
	}
	@keyframes nav-in-left {
		from {
			transform: translateX(-24%);
			opacity: 0.4;
		}
	}
	@keyframes nav-out-left {
		to {
			transform: translateX(-24%);
			opacity: 0.4;
		}
	}
	@keyframes nav-fade {
		from {
			opacity: 0;
		}
	}
	/* Phone layout (`.shell:not(.desktop)`): the script decides it (narrow window, or the phone app at any width). */
	@media all {
		.shell:not(.desktop) {
			grid-template-columns: minmax(0, 1fr);
		}
		/* One bar per screen. The logo, version, links and language live in Settings; the list and the chat
		   each carry their own bar of at most 56px. */
		.shell:not(.desktop) {
			grid-template-rows: minmax(0, 1fr);
		}
		.shell:not(.desktop) .about-links {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.shell:not(.desktop) .about-links button:first-child {
			grid-column: 1 / -1;
		}
		.shell:not(.desktop) .chat-head .title {
			display: flex;
			align-items: center;
			gap: 0.5rem;
			padding-left: 0.25rem;
		}
		/* Comfortable touch targets, and 16px inputs so phones do not zoom in on focus. */
		.shell:not(.desktop) :global(button),
		.shell:not(.desktop) :global(.btn) {
			min-height: 2.75rem;
		}
		.shell:not(.desktop) :global(input),
		.shell:not(.desktop) :global(textarea),
		.shell:not(.desktop) :global(select) {
			font-size: 16px;
		}
		.shell.chat-open:not(.desktop) aside,
		.shell:not(.chat-open):not(.desktop) main {
			display: none;
		}
		/* Swipe navigation (gestures.ts): while a finger drags a screen, the one underneath stays visible. Classes are set from script. */
		.shell:global(.swiping):not(.desktop) {
			position: relative;
			overflow: hidden;
			touch-action: pan-y pinch-zoom;
		}
		.shell:global(.swiping):not(.desktop) main {
			display: flex;
			grid-area: 1 / 1;
			z-index: 1;
			background: var(--bg);
			box-shadow: -1px 0 0 var(--line-strong);
		}
		.shell:global(.swiping):global(.under):not(.desktop) aside {
			display: flex;
			grid-area: 1 / 1;
		}
		/* The pane the finger drags can start from anywhere: vertical scrolling stays with the browser, horizontal is ours. */
		.shell:not(.desktop) main,
		.shell:not(.desktop) aside {
			touch-action: pan-y pinch-zoom;
		}
		/* Screen transitions on phones: list <-> chat slide for 250ms, other screens fade. Both panes stay on screen
		   (stacked in one grid cell) while the animation runs; reduced motion gets none. */
		@media (prefers-reduced-motion: no-preference) {
			.shell.nav-fwd:not(.desktop),
			.shell.nav-back:not(.desktop) {
				position: relative;
				overflow: hidden;
			}
			.shell.nav-fwd:not(.desktop) aside,
			.shell.nav-fwd:not(.desktop) main {
				display: flex;
				grid-area: 1 / 1;
				background: var(--bg);
			}
			.shell.nav-fwd:not(.desktop) main {
				z-index: 1;
				animation: nav-in-right 250ms cubic-bezier(0.3, 0, 0, 1) both;
			}
			.shell.nav-fwd:not(.desktop) aside {
				animation: nav-out-left 250ms cubic-bezier(0.3, 0, 0, 1) both;
			}
			/* Going back, the chat that leaves is a snapshot (see goBackGhost) sliding off over the incoming list. */
			.shell.nav-back:not(.desktop) aside {
				animation: nav-in-left 250ms cubic-bezier(0.3, 0, 0, 1) both;
			}
			/* Profile panel opened by a left swipe: slides in from the right over the chat. */
			.shell.nav-panel:not(.desktop) main {
				animation: nav-in-right 250ms cubic-bezier(0.3, 0, 0, 1) both;
			}
			.shell.nav-fade:not(.desktop) main,
			.shell.nav-fade:not(.desktop) aside {
				animation: nav-fade 180ms ease-out both;
			}
		}
		.shell:not(.desktop) button.ibtn.ibtn.back {
			display: inline-grid;
		}
		.shell:not(.desktop) button.ibtn.ibtn.close {
			display: none;
		}
		/* Compact, phone-native composer: rounded pill + round cobalt send button. */
		.shell:not(.desktop) .composer .attach-btn,
		.shell:not(.desktop) .composer .emoji-btn {
			width: 2.4rem;
			height: 2.4rem;
			min-height: 2.4rem;
			padding: 0;
			border-radius: 50%;
		}
		.shell:not(.desktop) .composer .attach-btn :global(svg),
		.shell:not(.desktop) .composer .emoji-btn :global(svg) {
			width: 21px;
			height: 21px;
		}
		.shell:not(.desktop) .composer .composer-input {
			min-height: 2.4rem;
			max-height: 6.7rem;
			padding: 0.48rem 0.45rem;
			line-height: 1.4rem;
		}
		.shell:not(.desktop) .picker-bar {
			padding: 0.3rem 0.5rem;
		}
		.shell:not(.desktop) .picker-bar .ptab {
			min-height: 2.25rem;
		}
		.shell:not(.desktop) :global(.emoji-panel),
		.shell:not(.desktop) :global(.gif-panel) {
			padding-inline: 0.6rem;
		}
	}

	/* Touch: 16px body (from --fs-body) and captions that stay readable. Desktop keeps the dense 14px scale. */
	@media (pointer: coarse), (hover: none) {
		.shell:not(.desktop) small,
		.shell:not(.desktop) .hint,
		.shell:not(.desktop) .field {
			font-size: var(--fs-small);
		}
		.shell:not(.desktop) .badge,
		.shell:not(.desktop) .live-tag,
		.shell:not(.desktop) .ggroup h3,
		.shell:not(.desktop) .settings h3,
		.shell:not(.desktop) .card h2 {
			font-size: var(--fs-cap);
		}
		.shell:not(.desktop) code {
			font-size: var(--fs-small);
		}
	}
	/* Jump to latest: a round button pinned to the bottom of the scrolling chat, with the unread count when there is one. */
	.messages {
		overflow-x: hidden;
	}
	.unread-line {
		display: flex;
		flex: none;
		align-items: center;
		gap: 0.65rem;
		margin: 0.65rem 0 0.25rem;
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--accent);
	}
	.unread-line::before, .unread-line::after {
		content: '';
		flex: 1;
		height: 1px;
		background: currentColor;
	}
	.jump-wrap {
		position: sticky;
		bottom: 0.25rem;
		align-self: flex-end;
		height: 0;
		overflow: visible;
		z-index: 2;
	}
	.jump {
		position: absolute;
		right: 0;
		bottom: 0;
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 50%;
		background: var(--panel-2);
		color: var(--heading);
		cursor: pointer;
		animation: jump-in 0.15s ease-out;
	}
	.jump:hover {
		border-color: var(--accent);
		background: var(--panel);
	}
	.jump:focus-visible {
		outline: 1px solid var(--accent-2);
		outline-offset: 2px;
	}
	.jump-count {
		position: absolute;
		top: -0.4rem;
		right: -0.2rem;
		min-width: 1.15rem;
		padding: 0 0.3rem;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: 0.7rem;
		font-weight: 600;
		line-height: 1.15rem;
		text-align: center;
	}
	@keyframes jump-in {
		from {
			opacity: 0;
			transform: translateY(0.5rem);
		}
	}
	.install-row {
		display: grid;
		gap: 0.6rem;
		justify-items: start;
	}
	.install-row button {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	/* Installed as an app: no links back to the website. */
	/* Touch phones: swipe-to-reply needs vertical panning left to the browser; new chat is a floating button instead of the header plus. */
	@media (hover: none), (pointer: coarse) {
		.bubble {
			touch-action: pan-y pinch-zoom;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.jump,
		.fab {
			animation: none;
			transition: none;
		}
	}

	/* Message requests */
	.req-avatar {
		background: var(--panel-2);
		color: var(--muted);
	}
	.req-page {
		display: grid;
		align-content: start;
		gap: 0.75rem;
	}
	.req-card {
		gap: 0.65rem;
	}
	.req-head {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		min-width: 0;
	}
	.req-head .who {
		display: grid;
		flex: 1;
		min-width: 0;
	}
	.req-head .who strong,
	.req-head .who code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.req-head .who code {
		padding: 0;
		border: 0;
		background: none;
		color: var(--muted);
		font-size: 0.75rem;
	}
	.req-badge {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 0.25rem;
		padding: 0.15rem 0.5rem;
		border: 1px solid var(--danger);
		border-radius: var(--radius);
		color: var(--danger);
		font-size: 0.7rem;
		font-weight: 600;
	}
	.req-badge.ok {
		border-color: var(--line-strong);
		color: var(--muted);
	}
	.req-msgs {
		display: grid;
		gap: 0.35rem;
		margin: 0;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--panel-2);
		list-style: none;
	}
	.req-msgs li {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
		min-width: 0;
	}
	.req-msgs li span {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow-wrap: anywhere;
	}
	.req-msgs small,
	.req-msgs .more {
		color: var(--muted);
		font-size: 0.72rem;
		white-space: nowrap;
	}
	.req-safety summary {
		color: var(--muted);
		font-size: 0.78rem;
		cursor: pointer;
	}
	.req-safety code {
		display: block;
		margin-top: 0.4rem;
		font-size: 0.78rem;
		line-height: 1.5;
		overflow-wrap: anywhere;
	}
	.req-actions {
		display: flex;
		gap: 0.5rem;
		justify-content: flex-end;
	}
	.shell button.ibtn.ibtn.req-accept,
	.shell button.ibtn.ibtn.req-delete,
	.shell button.ibtn.ibtn.req-block {
		width: 3rem;
		height: 3rem;
		min-height: 3rem;
		border: 1px solid var(--line-strong);
		border-radius: 50%;
	}
	.shell button.ibtn.ibtn.req-accept {
		border-color: transparent;
		background: var(--accent);
		color: var(--accent-ink);
	}
	.shell button.ibtn.ibtn.req-accept:hover:not(:disabled) {
		background: var(--accent);
		color: var(--accent-ink);
		filter: brightness(1.08);
	}
	.shell button.ibtn.ibtn.req-block {
		color: var(--danger);
	}
	.req-empty {
		display: grid;
		justify-items: center;
		gap: 0.5rem;
		padding: 2rem 1rem;
		color: var(--muted);
		text-align: center;
	}
	.req-filtered {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		color: var(--muted);
		font-size: 0.85rem;
	}
	.req-filtered span {
		flex: 1;
	}
	.pow-note {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		padding: 0.25rem 0.9rem;
		color: var(--muted);
		font-size: 0.75rem;
	}
	.pow-spin {
		width: 0.75rem;
		height: 0.75rem;
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--accent);
		border-radius: 50%;
		animation: pow-turn 0.9s linear infinite;
	}
	@keyframes pow-turn {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pow-spin {
			animation: none;
		}
	}
	/* On phones the entry is a slim row above the chats. */

	/* Groups & Date separators */
	.sender {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin: 0 0 0.2rem;
		min-width: 0;
	}
	/* Picture and name of a sender keep their drawn size: no minimum height of a control here. */
	.shell .messages .bubble .person {
		min-height: 0;
	}
	.sender button {
		display: flex;
		min-width: 0;
		/* A bigger tap area than the small text, without moving anything. */
		margin: -8px;
		padding: 8px;
		border: 0;
		background: transparent;
		text-align: left;
	}
	.sender button:hover:not(:disabled) {
		background: transparent;
		text-decoration: underline;
	}
	.sender strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--fs-small);
	}
	.mention {
		padding: 0 0.25em;
		border-radius: 4px;
		background: color-mix(in srgb, var(--accent-2) 22%, transparent);
		color: var(--accent-2);
		font-weight: 600;
	}
	.mention.me {
		background: color-mix(in srgb, var(--accent-2) 40%, transparent);
		color: var(--heading);
	}
	.gwho {
		cursor: pointer;
	}
	.gfail {
		display: inline-grid;
		vertical-align: middle;
		color: var(--danger);
	}
	.newmenu-backdrop {
		position: fixed;
		inset: 0;
		z-index: 40;
	}
	.agree-links {
		justify-content: center;
		flex-wrap: wrap;
	}

	/* ── One layout for the phone, the web and the desktop app: list, chat, and the info page over the chat ── */
	.shell > :global(*) {
		min-width: 0;
	}
	.list-pane {
		position: relative;
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow: hidden;
		border-right: 1px solid var(--line);
		background: var(--panel);
	}
	.list-head {
		display: flex;
		flex: none;
		align-items: center;
		gap: 6px;
		height: var(--bar-h);
		padding: 0 8px 0 10px;
	}
	.list-title {
		flex: 1;
		margin: 0 0 0 6px;
		overflow: hidden;
		color: var(--heading);
		font-size: 1.2rem;
		font-weight: 700;
		letter-spacing: 0.01em;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.list-title::first-letter {
		text-transform: uppercase;
	}
	.shell .list-head button.me-btn.me-btn {
		position: relative;
		flex: none;
		width: 40px;
		height: 40px;
		min-height: 40px;
		padding: 3px;
		border: 0;
		border-radius: 50%;
		background: transparent;
	}
	.me-btn .avatar {
		width: 34px;
		height: 34px;
	}
	.me-btn.on .avatar {
		box-shadow: 0 0 0 2px var(--accent-2);
	}
	.me-btn .dot {
		position: absolute;
		right: 2px;
		bottom: 2px;
		width: 11px;
		height: 11px;
		margin: 0;
		border: 2px solid var(--panel);
	}
	.search-field {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 6px;
		min-width: 0;
		height: 36px;
		padding: 0 4px 0 12px;
		border-radius: 18px;
		background: var(--panel-2);
		color: var(--muted);
	}
	.shell .search-field input.search-input {
		flex: 1;
		min-width: 0;
		height: 36px;
		padding: 0;
		border: 0;
		background: transparent;
	}
	.search-input::-webkit-search-cancel-button {
		display: none;
	}
	.search-field:focus-within {
		box-shadow: inset 0 0 0 1.5px var(--accent-2);
	}
	.shell .search-field button.clear.clear {
		display: grid;
		flex: none;
		place-items: center;
		width: 28px;
		height: 28px;
		min-height: 28px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--muted);
	}
	.list-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.list-scroll > :global(.rem),
	.list-scroll > .hx-banner,
	.list-scroll > .notify-banner,
	.list-scroll > .notice-wrap,
	.list-scroll > .notice {
		margin: 4px 10px 8px;
	}

	/* Rows: edge to edge, two lines. */
	.contacts {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.contacts > .empty {
		padding: 1rem;
	}
	.contact {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-rows: 1fr 1fr;
		column-gap: 11px;
		row-gap: 1px;
		width: 100%;
		height: 62px;
		padding: 7px 10px;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-size: inherit;
		font-weight: 400;
		text-align: left;
		transition: none;
	}
	.contact:hover:not(:disabled) {
		background: var(--panel-2);
		color: var(--text);
	}
	.contact:active:not(:disabled) {
		background: var(--panel-2);
		color: var(--text);
	}
	.contact.selected.selected,
	.contact.selected.selected:hover {
		background: color-mix(in srgb, var(--accent) 34%, var(--panel));
	}
	.contact.selected :is(small, .ticks, .mute-icon, .pin-mark) {
		color: color-mix(in srgb, var(--heading) 82%, transparent);
	}
	.contact:focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: -2px;
	}
	.avatar {
		display: grid;
		flex: none;
		place-items: center;
		width: 46px;
		height: 46px;
		overflow: hidden;
		border-radius: 50%;
		background: var(--panel-2);
		color: var(--link);
	}
	.contact > .avatar {
		grid-row: 1 / 3;
		align-self: center;
	}
	.line1,
	.line2 {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.line1 {
		align-self: end;
		line-height: 1.35;
	}
	.line2 {
		align-self: start;
		min-height: 20px;
		line-height: 20px;
	}
	.line1 strong {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 4px;
		min-width: 0;
		overflow: hidden;
		color: var(--heading);
		font-size: var(--fs-body);
		font-weight: 600;
		white-space: nowrap;
	}
	.line1 strong :global(.icon) {
		flex: none;
		color: var(--muted);
	}
	.row-name {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.line2 > small {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		font-size: var(--fs-row);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.line2 > small.row-draft {
		color: var(--accent-2);
	}
	.when {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 4px;
		font-size: var(--fs-small);
		font-variant-numeric: tabular-nums;
	}
	.marks {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 4px;
	}
	.mute-icon {
		flex: none;
		color: var(--dim);
	}
	.badge {
		flex: none;
		min-width: 20px;
		height: 20px;
		padding: 0 6px;
		border-radius: 10px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: 12px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 20px;
		text-align: center;
	}
	.badge.quiet {
		background: var(--line-strong);
		color: var(--heading);
	}
	.typing-sub.typing-sub {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--accent-2);
	}
	.fab {
		position: absolute;
		right: 16px;
		bottom: 16px;
		z-index: 20;
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: var(--accent);
		color: var(--accent-ink);
		transition:
			transform 0.2s ease-out,
			opacity 0.2s ease-out;
	}
	.fab:active {
		transform: scale(0.95);
	}
	.fab.away {
		opacity: 0;
		pointer-events: none;
		transform: translateY(calc(100% + 1.5rem));
	}

	/* Chat header: the whole name area opens the info page. */
	.chat-head {
		display: flex;
		flex: none;
		align-items: center;
		gap: 4px;
		height: var(--bar-h);
		padding: 0 8px 0 16px;
		border-bottom: 1px solid var(--line);
		background: var(--panel);
	}
	.chat-head .avatar {
		width: 38px;
		height: 38px;
	}
	.shell .chat-head button.head-who.head-who {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 11px;
		min-width: 0;
		height: 100%;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: inherit;
		font-weight: 400;
		line-height: 1.3;
		text-align: left;
	}
	.who {
		display: grid;
		flex: 1;
		min-width: 0;
	}
	.who strong,
	.who small {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.who strong {
		color: var(--heading);
		font-size: var(--fs-body);
		font-weight: 600;
	}

	/* Messages: no frames, tight inside a run and open between runs. */
	.messages {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-height: 0;
		padding: 8px 16px 10px;
		overflow: hidden auto;
		overscroll-behavior: contain;
	}
	.bubble {
		position: relative;
		display: flow-root;
		align-self: flex-start;
		max-width: min(30rem, 85%);
		margin-top: 8px;
		padding: 6px 11px 6px;
		border-radius: 16px;
		border-bottom-left-radius: 5px;
		background: var(--bubble-in);
		transition: background-color 0.2s;
	}
	.bubble.mine {
		align-self: flex-end;
		border-radius: 16px;
		border-bottom-right-radius: 5px;
		background: var(--mine);
	}
	.bubble.cont-prev {
		margin-top: 2px;
	}
	.bubble.media-only {
		padding: 3px;
	}
	.bubble.failed {
		box-shadow: inset 0 0 0 1px var(--danger);
	}
	.bubble.sel,
	.bubble.mentioned:not(.mine) {
		box-shadow: inset 0 0 0 1.5px var(--accent-2);
	}
	.in-group .bubble:not(.mine) {
		margin-left: 42px;
	}
	.face {
		position: absolute;
		bottom: 0;
		left: -42px;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		padding: 0;
		border: 0;
		background: var(--panel-2);
	}
	.face:hover:not(:disabled) {
		background: var(--panel-2);
	}
	/* Tap area of 44 px around the 34 px picture. */
	.face::after {
		position: absolute;
		inset: -5px;
		content: '';
	}
	.face img {
		display: block;
		width: 100%;
		height: 100%;
		border-radius: 50%;
		object-fit: cover;
	}
	.face img.px {
		image-rendering: pixelated;
	}
	.date-sep {
		display: flex;
		justify-content: center;
		margin: 14px 0 6px;
	}
	.date-sep span,
	.sysline {
		padding: 3px 12px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--panel-2) 82%, transparent);
		color: var(--text);
		font-size: var(--fs-small);
		font-weight: 500;
		line-height: 1.5;
	}
	.sysline {
		align-self: center;
		max-width: 88%;
		margin-top: 8px;
		border-radius: 13px;
		text-align: center;
		overflow-wrap: anywhere;
	}

	/* Composer: one flat bar, icons on both ends. */
	.composer {
		display: flex;
		flex: none;
		align-items: flex-end;
		min-height: 44px;
		padding: 4px 6px;
		border-top: 1px solid var(--line);
		background: var(--panel);
	}
	.composer-pill {
		display: flex;
		flex: 1;
		align-items: flex-end;
		min-width: 0;
	}
	.shell .composer button.emoji-btn.emoji-btn,
	.shell .composer button.attach-btn.attach-btn,
	.shell .composer button.send-btn.send-btn {
		width: 36px;
		height: 36px;
		min-height: 36px;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--muted);
	}
	.shell .composer button.send-btn.send-btn:not(:disabled) {
		color: var(--accent-2);
	}
	.shell .composer button.send-btn.send-btn:hover:not(:disabled) {
		background: color-mix(in srgb, var(--accent) 22%, transparent);
		color: var(--accent-2);
	}
	.shell .composer textarea.composer-input.composer-input {
		min-height: 36px;
		padding: 8px 6px;
		font-size: var(--fs-body);
		line-height: 20px;
	}

	/* Menus: plain text on a floating panel. */
	.menu {
		position: absolute;
		top: calc(100% + 4px);
		right: 0;
		z-index: 5;
		min-width: 11rem;
		padding: 4px;
		border-radius: 10px;
		background: var(--panel-2);
		/* A hairline, no blurred shadow: on black some phones draw the blur as a solid halo. */
		box-shadow: 0 0 0 1px var(--line-strong);
		transform-origin: top right;
		animation: menu-in 0.12s ease-out;
	}
	.shell .menu button,
	.menu button {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		height: auto;
		min-height: var(--menu-row);
		padding: 0 10px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text);
		font-size: var(--fs-row);
		font-weight: 400;
		text-align: left;
		white-space: nowrap;
	}
	.menu button:hover:not(:disabled) {
		background: var(--line);
		color: var(--heading);
	}
	.menu button :global(.icon) {
		color: var(--muted);
	}
	.menu button.danger,
	.menu button.danger:hover:not(:disabled),
	.menu button.danger :global(.icon) {
		color: var(--danger);
	}
	/* Placed at the pointer by an inline left and top. */
	.ctx,
	.msg-menu {
		position: fixed;
		right: auto;
		z-index: 90;
		transform-origin: top left;
	}
	.newmenu {
		position: fixed;
		top: calc(env(safe-area-inset-top, 0px) + var(--bar-h));
		right: auto;
		left: 170px;
		z-index: 41;
	}
	@keyframes menu-in {
		from {
			opacity: 0;
			transform: scale(0.95);
		}
	}

	/* Phone and other touch screens: the same parts, sized for a thumb. */
	@media (pointer: coarse), (hover: none) {
		.contact {
			column-gap: 12px;
			height: 72px;
			padding: 8px 14px 8px 12px;
		}
		.contact > .avatar {
			width: 54px;
			height: 54px;
		}
		.menu {
			min-width: 13rem;
			border-radius: 12px;
		}
		.menu button {
			gap: 14px;
			padding: 0 12px;
			font-size: var(--fs-body);
		}
		.shell .composer button.emoji-btn.emoji-btn,
		.shell .composer button.attach-btn.attach-btn,
		.shell .composer button.send-btn.send-btn {
			width: 44px;
			height: 44px;
			min-height: 44px;
		}
		.shell .composer textarea.composer-input.composer-input {
			min-height: 44px;
			padding: 10px 6px;
			line-height: 24px;
		}
		.shell.desktop button:not(.contact):not(.ibtn):not(.me-btn):not(.clear):not(.head-who):not(:where(.quote, .ghit, .pin-main, .person)) {
			height: auto;
			min-height: 40px;
		}
		.shell.desktop input:not([type='checkbox']) {
			height: 40px;
			font-size: 16px;
		}
	}
	/* Phone layout (`.shell:not(.desktop)`): the script decides it (narrow window, or the phone app at any width). */
	@media all {
		.shell:not(.desktop) .list-pane {
			border-right: 0;
		}
		/* The strips behind the status and gesture bars match the header and the composer. */
		:global(body:has(.shell:not(.desktop))) {
			background: var(--panel);
		}
		.shell:not(.desktop) .list-scroll {
			padding-bottom: 88px;
		}
		.shell:not(.desktop) .contacts > li + li .contact::before {
			content: '';
			position: absolute;
			top: 0;
			right: 0;
			left: 78px;
			height: 1px;
			background: var(--line);
		}
		.shell:not(.desktop) .contact {
			position: relative;
		}
		.shell:not(.desktop) .chat-head {
			padding: 0 4px 0 2px;
		}
		/* Settings: full-width sections, like the info page. */
		.shell:not(.desktop) .set-nav {
			gap: 10px;
			padding: 0 0 1rem;
		}
		.shell:not(.desktop) .set-group {
			background: var(--panel);
		}
		.shell:not(.desktop) .set-gh {
			margin: 0;
			padding: 10px 16px 2px;
			color: var(--accent-2);
			font-size: var(--fs-small);
			font-weight: 600;
			letter-spacing: 0;
			text-transform: none;
		}
		.shell:not(.desktop) .set-rows {
			border-radius: 0;
		}
		.shell:not(.desktop) .settings {
			gap: 10px;
			padding: 0 0 1rem;
		}
		.shell:not(.desktop) .settings .card {
			max-width: none;
			border-radius: 0;
		}
		.shell:not(.desktop) .settings > .hint {
			margin: 0;
			padding: 0.9rem 1rem 0.2rem;
		}
		.shell:not(.desktop) .messages {
			padding-inline: 8px;
		}
		.shell:not(.desktop) .chat-head .who.title {
			padding-left: 0.25rem;
		}
		:global(body:has(.shell:not(.desktop))) .newmenu {
			top: auto;
			right: 16px;
			bottom: calc(84px + env(safe-area-inset-bottom));
			left: auto;
			transform-origin: bottom right;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.menu {
			animation: none;
		}
	}
</style>
