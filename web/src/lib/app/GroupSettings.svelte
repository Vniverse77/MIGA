<script lang="ts">
	// Group settings: name (admin), members with admin actions as icons, banned list, add, mute, leave.
	// A bottom sheet on touch, a centred modal with a mouse (Sheet). Non-admins only see leave and mute.
	import Sheet from './Sheet.svelte';
	import Icon from './Icon.svelte';
	import PhotoPick from './PhotoPick.svelte';
	import { ask } from './ConfirmDialog.svelte';
	import { groupAvatarUrl } from '../avatar';
	import { canInvite, canRename, isAdmin, memberActions, memberColor, mustTransferBeforeLeaving, type MemberAction } from '../group-ui';
	import { MAX_GROUP_NAME, MAX_MEMBERS, type GroupRecord } from '../groups';
	import { t } from '../i18n.svelte';

	type Pick = { address: string; name: string };
	let {
		rec,
		me,
		nameOf,
		avSrc,
		gavSrc,
		hasPhoto = false,
		muted,
		addable,
		onrename,
		onphoto,
		onremovephoto,
		onmember,
		onunban,
		oninvite,
		onmute,
		onleave,
		ondelete,
		onsearch,
		onprofile,
		onreport,
		onclose
	}: {
		rec: GroupRecord;
		me: string;
		nameOf: (address: string) => string;
		avSrc: (address: string) => string;
		gavSrc?: string;
		hasPhoto?: boolean;
		muted: boolean;
		/** My contacts that could still be added (not members, not banned, not blocked). */
		addable: Pick[];
		onrename: (name: string) => Promise<void>;
		onphoto?: (file: File) => Promise<void> | void;
		onremovephoto?: () => Promise<void> | void;
		onmember: (action: MemberAction, address: string) => Promise<void>;
		onunban: (address: string) => Promise<void>;
		oninvite: (address: string) => Promise<void>;
		onmute: () => void;
		onleave: () => Promise<void>;
		ondelete: () => Promise<void>;
		onsearch?: () => void;
		/** Opens the profile of a member (my own row: my profile in the settings). */
		onprofile: (address: string) => void;
		/** Opens the in-app report sheet for a group member (never includes member list). */
		onreport?: (address: string) => void;
		onclose: () => void;
	} = $props();

	const st = $derived(rec.state);
	const admin = $derived(isAdmin(rec, me));
	const live = $derived(rec.status === 'active');
	let name = $state('');
	let nameInit = false;
	$effect(() => {
		if (!nameInit) {
			name = rec.state.name;
			nameInit = true;
		}
	});
	let adding = $state(false);
	let busy = $state(false);
	const full = $derived(st.members.length >= MAX_MEMBERS);
	const nameChanged = $derived(name.trim() !== '' && name.trim().replace(/\s+/g, ' ') !== st.name);

	const label = (a: string) => (a === me ? t('you') : nameOf(a));
	const ICON: Record<MemberAction, 'crown' | 'user-x' | 'block'> = { admin: 'crown', remove: 'user-x', ban: 'block' };
	const TITLE: Record<MemberAction, 'g_make_admin' | 'g_remove' | 'g_ban'> = { admin: 'g_make_admin', remove: 'g_remove', ban: 'g_ban' };
	const BODY: Record<MemberAction, 'g_q_admin' | 'g_q_remove' | 'g_q_ban'> = { admin: 'g_q_admin', remove: 'g_q_remove', ban: 'g_q_ban' };

	async function run(job: () => Promise<void>): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await job();
		} finally {
			busy = false;
		}
	}

	async function act(action: MemberAction, address: string): Promise<void> {
		const ok = await ask({ body: t(BODY[action], { name: label(address) }), confirm: t(TITLE[action]), danger: action !== 'admin' });
		if (ok) await run(() => onmember(action, address));
	}

	async function leave(): Promise<void> {
		const ok = await ask({ body: t('g_q_leave', { name: st.name }), confirm: t('g_leave'), danger: true });
		if (ok) await run(onleave);
	}
	async function drop(): Promise<void> {
		const ok = await ask({ body: t('g_q_delete', { name: st.name }), confirm: t('delete_chat'), danger: true });
		if (ok) await run(ondelete);
	}
</script>

<Sheet title={t('info')} variant="page" {onclose} {busy}>
	<div data-group-settings>
		<div class="info-hero">
			{#if live && onphoto}
				<PhotoPick src={gavSrc ?? groupAvatarUrl(st.id)} has={hasPhoto} size={104} label={t('g_photo_change')} disabled={busy} onpick={(file) => void onphoto(file)} />
			{:else}
				<img class="info-photo" class:px={!hasPhoto} src={gavSrc ?? groupAvatarUrl(st.id)} alt="" width="104" height="104" />
			{/if}
			{#if admin}
				<form
					class="rename"
					onsubmit={(e) => {
						e.preventDefault();
						if (nameChanged) void run(() => onrename(name));
					}}
				>
					<input bind:value={name} maxlength={MAX_GROUP_NAME} aria-label={t('g_name')} autocomplete="off" enterkeyhint="done" data-group-name />
					{#if nameChanged}<button type="submit" class="ic ok" disabled={busy} title={t('save')} aria-label={t('save')}><Icon name="check" size={20} /></button>{/if}
				</form>
			{:else}
				<strong>{st.name}</strong>
			{/if}
			<span class="count">{t('g_members_n', { n: st.members.length })}</span>
		</div>
		<div class="info-quick">
			{#if onsearch}<button type="button" onclick={onsearch}><Icon name="search" size={21} /><span>{t('q_search')}</span></button>{/if}
			<button type="button" aria-pressed={muted} data-mute onclick={onmute}><Icon name={muted ? 'bell' : 'bell-off'} size={21} /><span>{t(muted ? 'q_unmute' : 'q_mute')}</span></button>
			{#if live && hasPhoto && onremovephoto}
				<button type="button" data-group-photo-remove disabled={busy} title={t('g_photo_remove')} onclick={() => run(async () => void (await onremovephoto()))}><Icon name="trash" size={21} /><span>{t('g_photo_remove')}</span></button>
			{/if}
		</div>

		<section class="info-sec">
		<h3>{t('g_members')} <span class="n" class:full data-count>{st.members.length}/{MAX_MEMBERS}</span></h3>
		<ul class="members">
			{#each st.members as a (a)}
				<li data-member={a}>
					<button type="button" class="who" data-profile={a} title={t('info')} aria-label="{label(a)}, {t('info')}" onclick={() => onprofile(a)}>
						<img src={avSrc(a)} alt="" class="av" />
						<span class="nm" style:color="var(--gm-{memberColor(st.members, a)})">{label(a)}</span>
					</button>
					{#if a === st.admin}<span class="badge" title={t('g_admin')} aria-label={t('g_admin')} role="img"><Icon name="crown" size={15} /></span>{/if}
					{#if !rec.accepted.includes(a) && a !== me}<span class="wait" title={t('g_pending')} aria-label={t('g_pending')} role="img">&hellip;</span>{/if}
					<span class="acts">
						{#if onreport && a !== me}
							<button type="button" class="ic danger" title={t('report')} aria-label={t('report')} disabled={busy} data-act="report" onclick={() => onreport(a)}><Icon name="alert" size={19} /></button>
						{/if}
						{#each memberActions(rec, me, a) as action (action)}
							<button type="button" class="ic" class:danger={action !== 'admin'} title={t(TITLE[action])} aria-label={t(TITLE[action])} disabled={busy} data-act={action} onclick={() => act(action, a)}><Icon name={ICON[action]} size={19} /></button>
						{/each}
					</span>
				</li>
			{/each}
		</ul>

			{#if admin && live}
				<button type="button" class="info-line" disabled={full || !addable.length} aria-expanded={adding} data-add onclick={() => (adding = !adding)}>
					<Icon name="user-plus" size={19} /><span>{t('g_add_member')}</span>
				</button>
				{#if full}<p class="hint" role="status">{t('g_full', { n: MAX_MEMBERS })}</p>{/if}
				{#if adding && !full}
					<ul class="members pick">
						{#each addable as c (c.address)}
							<li>
								<img src={avSrc(c.address)} alt="" class="av" />
								<span class="nm">{c.name}</span>
								<button type="button" class="ic ok" title={t('g_add_member')} aria-label={t('g_add_member')} disabled={busy} data-invite={c.address} onclick={() => run(() => oninvite(c.address)).then(() => (adding = false))}><Icon name="plus" size={19} /></button>
							</li>
						{/each}
					</ul>
				{/if}
			{/if}
		</section>

		{#if admin && st.banned.length}
			<section class="info-sec">
			<h3>{t('g_banned')}</h3>
			<ul class="members">
				{#each st.banned as a (a)}
					<li data-banned={a}>
						<img src={avSrc(a)} alt="" class="av" />
						<span class="nm">{nameOf(a)}</span>
						<span class="acts"><button type="button" class="ic" title={t('g_unban')} aria-label={t('g_unban')} disabled={busy} data-act="unban" onclick={() => run(() => onunban(a))}><Icon name="undo" size={19} /></button></span>
					</li>
				{/each}
			</ul>
			</section>
		{/if}

		<section class="info-sec">
			{#if live}
				<button type="button" class="info-line danger" disabled={busy || mustTransferBeforeLeaving(rec, me)} data-leave onclick={leave}>
					<Icon name="logout" size={19} /><span>{t('g_leave')}</span>
				</button>
				{#if mustTransferBeforeLeaving(rec, me)}<p class="hint">{t('g_admin_leave_hint')}</p>{/if}
			{:else}
				<button type="button" class="info-line danger" disabled={busy} onclick={drop}><Icon name="trash" size={20} /><span>{t('delete_chat')}</span></button>
			{/if}
		</section>
	</div>
</Sheet>

<style>
	.count {
		color: var(--muted);
		font-size: var(--fs-small);
	}
	.rename {
		position: relative;
		width: min(100%, 280px);
	}
	.rename input {
		width: 100%;
		height: 40px;
		padding: 0 40px;
		border: 0;
		border-bottom: 1px solid var(--line-strong);
		border-radius: 0;
		background: transparent;
		color: var(--heading);
		font-size: 1.25rem;
		font-weight: 600;
		text-align: center;
	}
	.rename input:focus {
		border-bottom-color: var(--accent-2);
		outline: none;
	}
	.rename .ic {
		position: absolute;
		top: 0;
		right: 0;
	}
	.n {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
		font-weight: 500;
	}
	.n.full {
		color: var(--accent-2);
	}
	.members {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.members li {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
		min-height: 54px;
		padding: 0 8px 0 18px;
	}
	.av {
		flex: none;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		object-fit: cover;
		image-rendering: pixelated;
	}
	.who {
		display: flex;
		flex: 1;
		align-items: center;
		align-self: stretch;
		gap: 12px;
		min-width: 0;
		/* The whole row up to its left edge reacts to the tap. */
		margin-left: -18px;
		padding: 0 0 0 18px;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.who:hover {
		background: var(--panel-2);
	}
	.nm {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.badge {
		display: grid;
		flex: none;
		place-items: center;
		padding-right: 10px;
		color: var(--accent-2);
	}
	.wait {
		flex: none;
		color: var(--muted);
		letter-spacing: 0.1em;
	}
	.acts {
		display: flex;
		flex: none;
	}
	.ic {
		display: grid;
		flex: none;
		place-items: center;
		width: 40px;
		height: 40px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	.ic:hover:not(:disabled) {
		background: var(--panel-2);
		color: var(--text);
	}
	.ic.danger:hover:not(:disabled) {
		color: var(--danger);
	}
	.ic.ok {
		color: var(--accent-2);
	}
	.ic:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.hint {
		margin: 0;
		padding: 2px 18px 8px;
		color: var(--muted);
		font-size: var(--fs-small);
	}
</style>
