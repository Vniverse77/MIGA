<script module lang="ts">
	/** One file to send. `w` and `h` are known once its picture has loaded here; until then 4 by 3. */
	export type PickedFile = { file: File; w: number; h: number; /** Object URL of the picture shown here. Whoever gets it revokes it. */ url?: string };
</script>

<script lang="ts">
	// What was picked, pasted or dropped, before anything is sent: large and whole, with the caption, Cancel and Send.
	// The files stay on this device until Send. Several files get a strip: tap to look, drag to change the order, or take one
	// out. A selection that makes an album can be seen the way the chat will show it, or be sent as separate messages.
	import { flushSync, onDestroy, onMount } from 'svelte';
	import { ALBUM_MIN, albumSizes } from '../album';
	import { sendsOnEnter } from '../enter-key';
	import { t } from '../i18n.svelte';
	import { prepare } from '../media';
	import { platform } from '../platform';
	import Album from './Album.svelte';
	import { eatNextClick, SLOP } from './gestures';
	import Icon from './Icon.svelte';
	import PlayMark from './PlayMark.svelte';

	let { enterSends, files, caption = $bindable(), max, error = '', onsend, oncancel }: { enterSends: boolean; files: File[]; caption: string; max: number; error?: string; onsend: (files: PickedFile[], grouped: boolean, hd: boolean) => void; oncancel: () => void } = $props();

	type Item = PickedFile & { id: string; mine: true; url: string; video: boolean; bad: boolean; tried: boolean; seconds: number };
	// svelte-ignore state_referenced_locally
	let items = $state.raw<Item[]>(files.map((file, i) => ({ id: String(i), mine: true, file, w: 4, h: 3, url: URL.createObjectURL(file), video: file.type.startsWith('video/'), bad: false, tried: false, seconds: 0 })));
	let at = $state(0);
	let grouped = $state(true);
	/** The one quality switch: photos go out in the next better quality. Off for every new selection. */
	let hd = $state(false);
	/** The stage shows the messages as the chat will, instead of one picture. */
	let look = $state(false);
	let dialog = $state<HTMLDialogElement | null>(null);
	let sendBtn = $state<HTMLButtonElement | null>(null);
	let field = $state<HTMLTextAreaElement | null>(null);
	let strip = $state<HTMLElement | null>(null);
	let gone = false;
	let sent = false;
	const cur = $derived(items[Math.min(at, items.length - 1)]);
	const albums = $derived(items.length >= ALBUM_MIN);
	/** Videos and animations go out as they are, so there is nothing to choose for them. */
	const choice = $derived(items.some((i) => !i.video && !i.bad && i.file.type !== 'image/gif'));
	/** The messages this becomes: one list of items each. */
	const parts = $derived.by(() => {
		let from = 0;
		return (grouped ? albumSizes(items.length) : items.map(() => 1)).map((n) => items.slice(from, (from += n)));
	});

	/** What is left above an on-screen keyboard that covers the page instead of shrinking it. */
	let room = $state<{ top: number; height: number } | null>(null);
	function fitRoom(): void {
		const v = window.visualViewport;
		room = v && v.scale === 1 && v.height < innerHeight - 1 ? { top: v.offsetTop, height: v.height } : null;
	}

	onMount(() => {
		dialog?.showModal();
		sendBtn?.focus();
		const v = window.visualViewport;
		v?.addEventListener('resize', fitRoom);
		v?.addEventListener('scroll', fitRoom);
		return () => {
			v?.removeEventListener('resize', fitRoom);
			v?.removeEventListener('scroll', fitRoom);
		};
	});
	onDestroy(() => {
		gone = true;
		cancelAnimationFrame(frame);
		clearTimeout(hold);
		if (!sent) for (const i of items) URL.revokeObjectURL(i.url);
	});
	$effect(() => {
		if (!lifted) strip?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
	$effect(() => {
		void caption;
		if (!field) return;
		field.style.height = 'auto';
		field.style.height = field.scrollHeight + 2 + 'px';
	});

	const change = (item: Item, now: Partial<Item>) => (items = items.map((i) => (i.id === item.id ? { ...i, ...now } : i)));
	function sized(item: Item, w: number, h: number, seconds = 0): void {
		if (w && h && (item.w !== w || item.h !== h || item.seconds !== seconds)) change(item, { w, h, seconds });
	}

	const loaded = (item: Item, el: EventTarget) => sized(item, (el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight);

	/** The web view cannot show it (HEIC): the decoder used for sending gets a try, on this device. */
	async function convert(item: Item): Promise<void> {
		if (item.tried) return;
		change(item, { tried: true });
		const p = await prepare(item.file).catch(() => null);
		if (gone || !items.some((i) => i.id === item.id)) return;
		if (p) URL.revokeObjectURL(item.url);
		change(item, p ? { url: URL.createObjectURL(new Blob([p.bytes as BlobPart], { type: p.mime })), video: p.mime.startsWith('video/') } : { bad: true });
	}

	function go(i: number): void {
		at = Math.max(0, Math.min(items.length - 1, i));
	}

	function remove(i: number): void {
		URL.revokeObjectURL(items[i].url);
		items = items.filter((_, n) => n !== i);
		if (!items.length) return oncancel();
		if (!albums) look = false;
		go(i < at ? at - 1 : at);
		// The button that had the focus is gone; without a new place the keys would go nowhere.
		sendBtn?.focus();
	}

	/** The current item goes to place `to`. */
	function move(to: number): void {
		if (to < 0 || to >= items.length || to === at) return;
		const rest = items.filter((_, n) => n !== at);
		items = [...rest.slice(0, to), items[at], ...rest.slice(to)];
		at = to;
	}

	// Changing the order: a mouse drags at once, a finger holds first (a plain swipe scrolls the strip).
	const HOLD_MS = 280;
	let lifted = $state(false);
	/** How far the lifted thumbnail is from its place, so that it stays under the finger. */
	let shift = $state(0);
	let press: { id: number; x: number; y: number; now: number; inside: number; item: string } | null = null;
	let hold: ReturnType<typeof setTimeout> | undefined;
	let frame = 0;

	function pressDown(e: PointerEvent, i: number): void {
		if (items.length < 2 || e.button !== 0 || !e.isPrimary) return;
		press = { id: e.pointerId, x: e.clientX, y: e.clientY, now: e.clientX, inside: e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left, item: items[i].id };
		clearTimeout(hold);
		if (e.pointerType !== 'mouse') hold = setTimeout(lift, HOLD_MS);
	}
	function lift(): void {
		const i = items.findIndex((x) => x.id === press?.item);
		if (!press || i < 0) return;
		go(i);
		lifted = true;
		strip?.setPointerCapture(press.id);
		platform.haptic?.();
		follow();
	}
	function pressMove(e: PointerEvent): void {
		if (!press || e.pointerId !== press.id) return;
		press.now = e.clientX;
		if (lifted || Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLOP) return;
		if (e.pointerType === 'mouse') lift();
		else drop();
	}
	function drop(): void {
		clearTimeout(hold);
		cancelAnimationFrame(frame);
		press = null;
		if (lifted) eatNextClick();
		lifted = false;
		shift = 0;
	}
	/** Every frame while lifted: scroll at the ends of the strip, change places, stay under the finger. */
	function follow(): void {
		if (!lifted || !press || !strip) return;
		const box = strip.getBoundingClientRect();
		if (press.now < box.left + 32) strip.scrollLeft -= 7;
		else if (press.now > box.right - 32) strip.scrollLeft += 7;
		const x = press.now - box.left + strip.scrollLeft;
		const cells = [...strip.children] as HTMLElement[];
		const over = cells.findIndex((c) => x < c.offsetLeft + c.offsetWidth);
		if (over !== at) flushSync(() => move(over < 0 ? items.length - 1 : over));
		shift = x - press.inside - ((strip.children[at] as HTMLElement | undefined)?.offsetLeft ?? 0);
		frame = requestAnimationFrame(follow);
	}
	/** Once lifted, the finger must not scroll the strip as well. Only a listener that is not passive can say so. */
	function noScroll(el: HTMLElement) {
		const stop = (e: Event) => lifted && e.preventDefault();
		el.addEventListener('touchmove', stop, { passive: false });
		return { destroy: () => el.removeEventListener('touchmove', stop) };
	}

	const send = () => ((sent = true), onsend(items.map(({ file, w, h, url, bad }) => ({ file, w, h, url: bad ? '' : url })), grouped, hd));

	function onkeydown(e: KeyboardEvent): void {
		// The page under the preview must not react as well (Esc there drops the quote).
		e.stopPropagation();
		if (e.isComposing || e.keyCode === 229) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			oncancel();
		} else if (e.target === field) {
			if (sendsOnEnter(e, enterSends)) {
				e.preventDefault();
				send();
			}
		} else if (e.target instanceof HTMLVideoElement) return;
		else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			const to = at + (e.key === 'ArrowLeft' ? -1 : 1);
			if (!e.shiftKey) return go(to);
			// Moving a thumbnail in the page takes the focus from it, and the next key would go nowhere.
			const had = document.activeElement as HTMLElement | null;
			flushSync(() => move(to));
			had?.focus();
		}
	}
</script>

{#snippet still(item: Item, size: number)}
	{#if item.bad}
		<span class="bad"><Icon name="alert" /></span>
	{:else if item.video}
		<video src={item.url} muted playsinline preload="metadata" onloadedmetadata={(e) => sized(item, e.currentTarget.videoWidth, e.currentTarget.videoHeight, e.currentTarget.duration)}></video>
		<PlayMark seconds={size > 30 ? item.seconds : 0} {size} />
	{:else}
		<img src={item.url} alt="" draggable="false" onload={(e) => loaded(item, e.currentTarget)} onerror={() => convert(item)} />
	{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	class="pp"
	class:tight={!!room && room.height < 330}
	style:top={room ? room.top + 'px' : null}
	style:height={room ? room.height + 'px' : null}
	aria-label={t('att_photo')}
	data-photo-preview
	{onkeydown}
	oncancel={(e) => (e.preventDefault(), oncancel())}
	ondragover={(e) => e.preventDefault()}
	ondrop={(e) => e.preventDefault()}
>
	<div class="stage">
		{#if look}
			<div class="look" data-look>
				{#each parts as part, i (part[0].id)}
					<div class="msg">
						{#if part.length > 1}
							<Album items={part}>
								{#snippet tile(item)}{@render still(item, 34)}{/snippet}
							</Album>
						{:else}
							<div class="one" style:aspect-ratio={part[0].w / part[0].h} style:--ratio={part[0].w / part[0].h}>{@render still(part[0], 34)}</div>
						{/if}
						{#if !i && caption.trim()}<p>{caption.trim()}</p>{/if}
					</div>
				{/each}
			</div>
		{:else if cur.bad}
			<p role="alert">{t('att_decode')}</p>
		{:else if cur.video}
			{#key cur.url}
				<!-- svelte-ignore a11y_media_has_caption -->
				<video src={cur.url} controls playsinline preload="metadata" onloadedmetadata={(e) => sized(cur, e.currentTarget.videoWidth, e.currentTarget.videoHeight, e.currentTarget.duration)}></video>
			{/key}
		{:else}
			<img src={cur.url} alt={t('att_img_alt')} draggable="false" onload={(e) => loaded(cur, e.currentTarget)} onerror={() => convert(cur)} />
		{/if}
	</div>
	{#if albums || choice}
		<div class="tools">
			{#if albums}
				<button type="button" class="look-btn" class:on={look} aria-pressed={look} data-look-btn onclick={() => (look = !look)}><Icon name="grid" size={18} />{t('pp_look')}</button>
				<label><input type="checkbox" role="switch" bind:checked={grouped} data-grouped />{t('pp_group')}</label>
			{/if}
			{#if choice}<button type="button" class="hd" class:on={hd} aria-pressed={hd} aria-label={t('pp_hd')} title={t('pp_hd')} data-hd onclick={() => (hd = !hd)}>HD</button>{/if}
		</div>
	{/if}
	{#if items.length > 1}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="strip" bind:this={strip} use:noScroll onpointermove={pressMove} onpointerup={drop} onpointercancel={drop} oncontextmenu={(e) => e.preventDefault()}>
			{#each items as item, i (item.id)}
				<div class="cell" class:on={i === at} class:lifted={lifted && i === at} style:transform={lifted && i === at ? `translateX(${shift}px) scale(1.08)` : null}>
					<button type="button" class="pick" aria-label="{t(item.video ? 'att_open_video' : 'att_photo')} {i + 1} / {items.length}" title={t('pp_move')} aria-pressed={i === at} aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight" onpointerdown={(e) => pressDown(e, i)} onclick={() => (go(i), (look = false))}>
						{@render still(item, 24)}
						<span class="no" aria-hidden="true">{i + 1}</span>
					</button>
					<button type="button" class="drop" aria-label="{t('att_remove')} {i + 1}" title={t('att_remove')} onclick={() => remove(i)}><Icon name="close" size={14} /></button>
				</div>
			{/each}
		</div>
	{/if}
	{#if error}<p class="err" role="alert">{error}</p>{/if}
	<textarea class="cap" rows="1" bind:this={field} bind:value={caption} maxlength={max} placeholder={t('pp_caption')} aria-label={t('pp_caption')} enterkeyhint={enterSends ? 'send' : 'enter'} autocomplete="off" autocapitalize="sentences"></textarea>
	<div class="bar">
		<button type="button" onclick={oncancel}>{t('cancel')}</button>
		{#if items.length > 1}<span class="n" aria-live="polite">{at + 1} / {items.length}</span>{/if}
		<button type="button" class="primary" bind:this={sendBtn} onclick={send}><Icon name="send" size={18} />{t('send')}</button>
	</div>
</dialog>

<style>
	.pp {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		width: 100%;
		max-width: none;
		height: 100%;
		max-height: none;
		margin: 0;
		padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
		border: 0;
		background: var(--bg);
		color: var(--text);
	}
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		margin: 0.75rem;
	}
	.stage img,
	.stage video {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.stage p {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		margin: 0;
		text-align: center;
	}
	.strip {
		display: flex;
		flex: none;
		gap: 0.5rem;
		max-width: 100%;
		margin: 0 auto;
		padding: 0.5rem 0.75rem;
		overflow-x: auto;
		position: relative; /* the cells measure their place from here */
		user-select: none;
		-webkit-touch-callout: none;
	}
	.cell {
		position: relative;
		flex: none;
		width: 4rem;
		height: 4rem;
	}
	.cell.lifted {
		z-index: 2;
	}
	.lifted .pick {
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
		cursor: grabbing;
	}
	.no {
		position: absolute;
		left: 3px;
		bottom: 3px;
		min-width: 1.15rem;
		padding: 0 4px;
		border-radius: 999px;
		background: rgba(17, 17, 18, 0.78);
		color: #ffffff;
		font-size: 0.72rem;
		line-height: 1.15rem;
		text-align: center;
	}
	.pick {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		min-height: 0;
		padding: 0;
		overflow: hidden;
		border: 2px solid transparent;
		border-radius: var(--radius);
		background: var(--panel-2);
		color: var(--danger);
		cursor: pointer;
	}
	.on .pick {
		border-color: var(--accent);
	}
	.pick img,
	.pick video {
		width: 100%;
		height: 100%;
		object-fit: cover;
		pointer-events: none;
	}
	.drop {
		position: absolute;
		top: 0;
		right: 0;
		display: grid;
		place-items: center;
		width: 1.75rem;
		height: 1.75rem;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 999px;
		background: rgba(17, 17, 18, 0.78);
		color: #ffffff;
		cursor: pointer;
	}
	.cap {
		flex: none;
		max-height: 6.5rem;
		margin: 0.35rem 1rem 0;
		padding: 0.6rem 0.9rem;
		resize: none;
		overflow-y: auto;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--panel-2);
		color: var(--text);
		font: inherit;
		font-size: 16px; /* smaller, and some phones zoom the page in on focus */
		line-height: 1.35;
	}
	.tools {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 0.25rem 1rem;
		padding: 0 0.75rem;
		font-size: 0.9rem;
	}
	.tools label,
	.tools button {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		min-height: 2.5rem;
		padding: 0 0.6rem;
		cursor: pointer;
	}
	.tools button {
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--text);
		font: inherit;
	}
	.tools .hd {
		min-width: 3rem;
		justify-content: center;
		font-weight: 700;
	}
	.tools button.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 22%, transparent);
	}
	.tools input {
		width: 1.15rem;
		height: 1.15rem;
		min-height: 0;
		margin: 0;
		accent-color: var(--accent);
	}
	.look {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.4rem;
		overflow-y: auto;
	}
	.look::before {
		content: '';
		margin-top: auto; /* few messages sit at the bottom, as in a chat */
	}
	.msg {
		flex: none;
		padding: 4px;
		border-radius: 16px 16px 5px 16px;
		background: var(--mine);
		color: var(--mine-ink, var(--text));
	}
	.msg p {
		position: static;
		display: block;
		max-width: min(18rem, 70vw);
		padding: 0.35rem 0.5rem 0.25rem;
		text-align: start;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	/* A photo on its own: the size it has in the chat (Attachment.svelte). */
	.one {
		position: relative;
		width: min(18rem, calc(20rem * var(--ratio)), 70vw);
		max-height: 20rem;
		overflow: hidden;
		border-radius: calc(var(--radius-lg) - 4px);
	}
	.err {
		flex: none;
		margin: 0.35rem 1rem 0;
		color: var(--danger);
		font-size: 0.9rem;
		text-align: center;
	}
	.look img,
	.look video {
		object-fit: cover;
	}
	.bad {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		background: var(--panel-2);
		color: var(--danger);
	}
	/* Hardly any room above the keyboard: the caption and Send come first. */
	.tight .strip,
	.tight .tools {
		display: none;
	}
	/* The same when the page itself has shrunk, as on Android. */
	@media (max-height: 329px) {
		.strip,
		.tools {
			display: none;
		}
	}
	.bar {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.75rem 1rem 1rem;
	}
	.bar button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		min-width: 7rem;
		min-height: 2.9rem;
		padding: 0 1.1rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--text);
		cursor: pointer;
	}
	.bar .primary {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	.n {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
</style>
