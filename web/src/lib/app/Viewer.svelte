<script lang="ts">
	import Icon from './Icon.svelte';
	// Full-screen picture viewer: wheel and pinch zoom at the pointer, drag to pan, double-tap or
	// double-click to zoom in and back to fit, + - 0 keys, Save. The numbers are in zoom.ts.
	// An album opens with all its photos and videos: swipe, arrow keys, buttons or the strip go to another one. Zoomed in, a
	// drag only pans.
	import { onDestroy, onMount } from 'svelte';
	import { extFor, type Att } from '../attach';
	import { t } from '../i18n.svelte';
	import { AttachError, fetchMedia, loadMedia } from '../media';
	import { platform } from '../platform';
	import { lockAxis, shouldCommit, velocity } from './gestures';
	import PlayMark from './PlayMark.svelte';
	import { clampView, FIT, isDoubleTap, pan, pinch, TAP_SLOP, toggle, wheelFactor, zoomAt, type Point, type Size, type Tap, type View } from './zoom';

	/** `url` shows the first item at once and stays with its owner; the others are loaded here. */
	let { items, start: first = 0, url: given, onclose }: { items: Att[]; start?: number; url: string; onclose: () => void } = $props();

	// svelte-ignore state_referenced_locally
	let at = $state(first);
	// svelte-ignore state_referenced_locally
	let urls = $state<Record<number, string>>({ [first]: given });
	let failed = $state<Record<number, string>>({});
	const isVideo = (a: Att) => a.mime.startsWith('video/');
	const url = $derived(urls[at] ?? '');
	const video = $derived(isVideo(items[at]));
	/** The opened video starts by itself; one reached later waits for a tap. */
	let opened = $state(true);
	const own: string[] = [];
	let gone = false;
	let saving = $state(false);
	let saveStatus = $state<{ text: string; err: boolean } | null>(null);
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	function showSaveStatus(text: string, err: boolean): void {
		clearTimeout(saveTimer);
		saveStatus = { text, err };
		saveTimer = setTimeout(() => {
			saveStatus = null;
			saveTimer = undefined;
		}, err ? 8000 : 4000);
	}
	function clearSaveStatus(): void {
		clearTimeout(saveTimer);
		saveTimer = undefined;
		saveStatus = null;
	}
	onDestroy(() => {
		gone = true;
		clearTimeout(saveTimer);
		for (const u of own) URL.revokeObjectURL(u);
	});
	function keep(i: number, blob: Blob): void {
		if (gone || urls[i]) return;
		own.push((urls[i] = URL.createObjectURL(blob)));
	}
	async function load(i: number): Promise<void> {
		if (urls[i]) return;
		delete failed[i];
		try {
			keep(i, await fetchMedia(items[i]));
		} catch (e) {
			failed[i] = e instanceof AttachError ? e.code : 'network';
		}
	}
	function go(i: number): void {
		if (i < 0 || i >= items.length || i === at) return;
		at = i;
		opened = false;
		lastTap = null;
		void load(i);
	}

	let view = $state<View>(FIT);
	const touch = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
	let closeBtn = $state<HTMLButtonElement | null>(null);
	let stage = $state<HTMLElement | null>(null);
	/** The picture on show; null for a video and while it loads. */
	let imgs = $state<(HTMLImageElement | null)[]>([]);
	const img = $derived(imgs[at] ?? null);
	let strip = $state<HTMLElement | null>(null);
	/** Fingers (or the mouse button) that are down, in stage points. */
	const pointers = new Map<number, Point>();
	let start: Point = { x: 0, y: 0 };
	let moved = false;
	let onPhoto = false;
	let lastTap: Tap | null = null;
	/** A swipe to another item: how far it is dragged (px). Only from fit, and only with one finger from start to end. */
	let slide = $state(0);
	let swiping = $state(false);
	let single = false;
	let trail: { x: number; t: number }[] = [];

	// Another picture starts at fit.
	$effect(() => {
		void at;
		view = FIT;
		clearSaveStatus();
	});
	$effect(() => {
		strip?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'center' });
	});

	/** Size of the picture at fit and of the stage: laid out, without the transform, and not rounded (zoom multiplies it). */
	const sizes = () => [img, stage].map((el) => {
		const c = el ? getComputedStyle(el) : null;
		return { w: parseFloat(c?.width ?? '') || 0, h: parseFloat(c?.height ?? '') || 0 };
	}) as [Size, Size];
	function point(e: MouseEvent): Point {
		const r = stage!.getBoundingClientRect();
		return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
	}
	const zoomBy = (k: number, p: Point = { x: 0, y: 0 }) => img && (view = zoomAt(view, view.scale * k, p, ...sizes()));

	/** On the whole viewer, so that a trackpad pinch over the bar does not zoom the page behind. */
	function onWheel(e: WheelEvent): void {
		e.preventDefault();
		e.stopPropagation();
		const mode = e.deltaMode; // read before deltaY: Firefox then gives deltaY in that unit
		zoomBy(wheelFactor(e.deltaY, mode, e.ctrlKey), point(e));
	}

	function down(e: PointerEvent): void {
		if (e.button !== 0) return;
		// The first finger: whatever is still listed was lifted without us hearing of it (app in the background).
		if (e.isPrimary) pointers.clear();
		if (pointers.size === 2) return;
		// Read before the capture: afterwards every event, also the click, has the stage as its target.
		const player = e.target instanceof HTMLVideoElement ? e.target : null;
		// The player's own controls stay usable: its lower edge does not swipe, and a tap is left to it (no capture yet).
		if (player && e.clientY > player.getBoundingClientRect().bottom - 72) return void (onPhoto = true);
		if (!pointers.size) onPhoto = !!player || e.target === img;
		if (!player) stage!.setPointerCapture(e.pointerId);
		const p = point(e);
		moved = pointers.size > 0;
		single = !moved && view.scale === 1 && items.length > 1;
		if (!moved) start = p;
		else [slide, swiping] = [0, false];
		trail = [{ x: p.x, t: e.timeStamp }];
		pointers.set(e.pointerId, p);
	}

	function move(e: PointerEvent): void {
		const last = pointers.get(e.pointerId);
		if (!last) return;
		const p = point(e);
		const before = [...pointers.values()];
		pointers.set(e.pointerId, p);
		if (Math.hypot(p.x - start.x, p.y - start.y) > TAP_SLOP) moved = true;
		if (single) {
			if (!swiping) {
				const axis = lockAxis(p.x - start.x, p.y - start.y);
				if (axis === 'v') single = false;
				if (axis !== 'h') return;
				swiping = true;
				stage!.setPointerCapture(e.pointerId);
			}
			trail.push({ x: p.x, t: e.timeStamp });
			const d = p.x - start.x;
			// Nothing further on that side: it gives a little and comes back.
			slide = (d > 0 ? at === 0 : at === items.length - 1) ? d / 4 : d;
			return;
		}
		if (!img) return;
		if (before.length === 2) view = pinch(view, before, [...pointers.values()], ...sizes());
		else view = pan(view, p.x - last.x, p.y - last.y, ...sizes());
	}

	function up(e: PointerEvent): void {
		if (!pointers.delete(e.pointerId) || pointers.size) return;
		if (swiping) {
			const way = slide < 0 ? 1 : -1;
			trail.push({ x: point(e).x, t: e.timeStamp });
			const far = e.type === 'pointerup' && shouldCommit(Math.abs(slide), stage!.clientWidth, velocity(trail) * -way);
			[slide, swiping] = [0, false];
			if (far) go(at + way);
			return;
		}
		if (moved || e.type !== 'pointerup' || !onPhoto || !img) return void (lastTap = null);
		// Counted here and not by `dblclick`, which a web view does not send for every double-tap.
		const tap = { ...point(e), at: e.timeStamp };
		const twice = isDoubleTap(lastTap, tap);
		lastTap = twice ? null : tap;
		if (twice) view = toggle(view, tap, ...sizes());
	}

	async function save(): Promise<void> {
		if (saving) return;
		const item = items[at];
		const u = urls[at];
		if (!item || !u) return;
		saving = true;
		clearSaveStatus();
		try {
			const stored: Blob | null = await loadMedia(item.blob).catch(() => null);
			const blob: Blob = stored ?? (await fetch(u).then((r) => r.blob()));
			const bytes = new Uint8Array(await blob.arrayBuffer());
			if (gone) return;
			const name = `miga-${isVideo(item) ? 'video' : 'photo'}.${extFor(item.mime)}`;
			const result = await platform.saveFile(name, bytes, item.mime);
			if (!gone && result === 'saved') showSaveStatus(t('att_saved'), false);
		} catch {
			if (!gone) showSaveStatus(t('att_save_failed'), true);
		} finally {
			saving = false;
		}
	}

	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose();
		} else if (e.altKey) return;
		else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
			e.preventDefault();
			e.stopPropagation();
			zoomBy(1.25);
		} else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
			e.preventDefault();
			e.stopPropagation();
			zoomBy(1 / 1.25);
		} else if (e.key === '0' || e.code === 'Numpad0') {
			e.preventDefault();
			e.stopPropagation();
			view = FIT;
		} else if (e.ctrlKey || e.metaKey) return;
		else if (items.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
			e.preventDefault();
			go(at + (e.key === 'ArrowLeft' ? -1 : 1));
		}
	}

	onMount(() => {
		closeBtn?.focus();
		// The strip and the neighbours show what is on this device already; the rest is fetched when it is reached.
		if (items.length > 1) for (const [i, a] of items.entries()) if (!urls[i]) void loadMedia(a.blob).then((b) => b && keep(i, b)).catch(() => {});
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	});
</script>

<svelte:window onresize={() => (view = clampView(view, ...sizes()))} />

<div class="viewer" data-viewer role="dialog" aria-modal="true" aria-label={t('att_img_alt')} onwheel={onWheel}>
	<div class="bar">
		{#if items.length > 1}<span class="count" data-count aria-live="polite">{at + 1} / {items.length}</span>{/if}
		<button type="button" class="save" disabled={!url || saving} onclick={() => void save()} aria-label={t('att_save')} title={t('att_save')}><Icon name="download" /></button>
		<button type="button" class="close" bind:this={closeBtn} onclick={onclose} aria-label={t('att_close')} title={t('att_close')}><Icon name="close" /></button>
	</div>
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div
		class="stage"
		class:zoomed={view.scale > 1}
		bind:this={stage}
		onpointerdown={down}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={up}
		onclick={() => {
			if (!onPhoto && !moved) onclose();
		}}
	>
		{#each items as item, i}
			{#if Math.abs(i - at) <= 1}
				<div class="slide" class:swiping data-slide={i === at ? 'on' : 'near'} aria-hidden={i !== at} style:transform="translateX(calc({(i - at) * 100}% + {slide}px))">
					{#if urls[i] && !isVideo(item)}
						<img bind:this={imgs[i]} src={urls[i]} alt={t('att_img_alt')} draggable="false" style:transform={i === at ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})` : null} />
					{:else if urls[i] && i === at}
						<!-- svelte-ignore a11y_media_has_caption -->
						<video src={urls[i]} controls playsinline autoplay={opened} preload="metadata"></video>
					{:else}
						{#if item.thumb}<img class="soft" src={item.thumb} alt="" draggable="false" style:aspect-ratio={item.w / item.h} />{/if}
						{#if failed[i]}
							<div class="state" role="alert">
								<p>{t(failed[i] === 'gone' ? 'att_gone' : failed[i] === 'corrupt' ? 'att_corrupt' : 'att_network')}</p>
								{#if failed[i] !== 'gone' && failed[i] !== 'corrupt'}<button type="button" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => (e.stopPropagation(), void load(i))}>{t('att_retry')}</button>{/if}
							</div>
						{:else if i === at}<p class="state">{t('att_loading')}</p>{/if}
					{/if}
				</div>
			{/if}
		{/each}
	</div>
	{#if items.length > 1}
		<button type="button" class="nav prev" data-prev disabled={at === 0} onclick={() => go(at - 1)} aria-label={t('att_prev')} title={t('att_prev')}><Icon name="chevron-right" size={26} /></button>
		<button type="button" class="nav next" data-next disabled={at === items.length - 1} onclick={() => go(at + 1)} aria-label={t('att_next')} title={t('att_next')}><Icon name="chevron-right" size={26} /></button>
		<div class="strip" data-strip bind:this={strip}>
			{#each items as item, i}
				<button type="button" class:on={i === at} aria-current={i === at} aria-label="{t(isVideo(item) ? 'att_open_video' : 'att_photo')} {i + 1} / {items.length}" onclick={() => go(i)}>
					{#if urls[i] && !isVideo(item)}<img src={urls[i]} alt="" draggable="false" />{:else if item.thumb}<img src={item.thumb} alt="" draggable="false" />{/if}
					{#if isVideo(item)}<PlayMark size={22} />{/if}
				</button>
			{/each}
		</div>
	{:else if !video}
		<p class="hint">{touch ? t('att_zoom_hint_touch') : t('att_zoom_hint')}</p>
	{/if}
	{#if saveStatus}
		<div class="save-toast-wrap" role={saveStatus.err ? 'alert' : 'status'} aria-live={saveStatus.err ? 'assertive' : 'polite'}>
			<button type="button" class="save-toast" class:err={saveStatus.err} data-save-status={saveStatus.err ? 'error' : 'saved'} title={t('close')} aria-label="{saveStatus.text}. {t('close')}" onclick={clearSaveStatus}>{saveStatus.text}</button>
		</div>
	{/if}
</div>

<style>
	.viewer {
		position: fixed;
		inset: 0;
		z-index: 60;
		display: flex;
		flex-direction: column;
		background: #08080a;
		color: #f2f2f2;
		touch-action: none; /* also on the bar: two fingers must not zoom the page */
	}
	.bar {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
		padding: 0.7rem 1rem;
	}
	.bar button {
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		min-height: 0;
		padding: 0;
		border: 1px solid rgba(255, 255, 255, 0.35);
		border-radius: var(--radius);
		background: rgba(255, 255, 255, 0.1);
		color: #f2f2f2;
		font: inherit;
		cursor: pointer;
	}
	.count {
		margin-right: auto;
		align-self: center;
		font-variant-numeric: tabular-nums;
	}
	.bar button:hover {
		background: rgba(255, 255, 255, 0.2);
	}
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
	}
	.slide {
		position: absolute;
		inset: 0;
		display: grid;
		/* A row of fixed height. In an automatic one `max-height: 100%` of the picture means nothing: it was cut off. */
		grid-template: minmax(0, 1fr) / minmax(0, 1fr);
		place-items: center;
		transition: transform 0.2s ease-out;
	}
	.slide.swiping {
		transition: none;
	}
	.slide > * {
		grid-area: 1 / 1;
	}
	.slide video {
		max-width: 100%;
		max-height: 100%;
	}
	.slide .soft {
		width: 100%;
		height: 100%;
		filter: blur(12px);
		opacity: 0.6;
	}
	.state {
		z-index: 1;
		margin: 0;
		padding: 0.6rem 1rem;
		text-align: center;
	}
	.nav {
		position: absolute;
		top: 50%;
		display: none;
		place-items: center;
		width: 2.9rem;
		height: 2.9rem;
		min-height: 0;
		padding: 0;
		border: 1px solid rgba(255, 255, 255, 0.35);
		border-radius: 999px;
		background: rgba(17, 17, 18, 0.72);
		color: #f2f2f2;
		cursor: pointer;
	}
	.nav.prev {
		left: 1rem;
		rotate: 180deg;
	}
	.nav.next {
		right: 1rem;
	}
	.nav:disabled {
		visibility: hidden;
	}
	@media (hover: hover) {
		.nav {
			display: grid;
		}
	}
	.strip {
		display: flex;
		flex: none;
		gap: 0.35rem;
		max-width: 100%;
		margin: 0 auto;
		padding: 0.6rem 0.75rem calc(0.6rem + env(safe-area-inset-bottom));
		overflow-x: auto;
		touch-action: pan-x;
	}
	.strip button {
		position: relative;
		flex: none;
		width: 2.9rem;
		height: 2.9rem;
		min-height: 0;
		padding: 0;
		overflow: hidden;
		border: 2px solid transparent;
		border-radius: var(--radius);
		background: rgba(255, 255, 255, 0.12);
		opacity: 0.6;
		cursor: pointer;
	}
	.strip button.on {
		border-color: #f2f2f2;
		opacity: 1;
	}
	.strip img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.stage.zoomed {
		cursor: grab;
	}
	.stage.zoomed:active {
		cursor: grabbing;
	}
	.stage img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
		user-select: none;
		transition: transform 0.05s linear;
	}
	.hint {
		margin: 0;
		padding: 0.5rem;
		color: rgba(255, 255, 255, 0.55);
		font-size: 0.8em;
		text-align: center;
	}
	.save-toast-wrap {
		position: absolute;
		left: 50%;
		bottom: calc(1.25rem + env(safe-area-inset-bottom));
		z-index: 3;
		transform: translateX(-50%);
		max-width: calc(100% - 2rem);
		pointer-events: none;
	}
	.save-toast {
		pointer-events: auto;
		padding: 0.5rem 0.9rem;
		border: 1px solid rgba(255, 255, 255, 0.28);
		border-radius: var(--radius);
		background: rgba(20, 20, 24, 0.92);
		color: #f2f2f2;
		font: inherit;
		font-size: 0.88rem;
		cursor: pointer;
	}
	.save-toast.err {
		border-color: rgba(240, 82, 82, 0.7);
		color: #ffb4b4;
	}
</style>
