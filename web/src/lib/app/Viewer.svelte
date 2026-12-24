<script lang="ts">
	import Icon from './Icon.svelte';
	// Full-screen picture viewer: wheel and pinch zoom at the pointer, drag to pan, double-tap or
	// double-click to zoom in and back to fit, + - 0 keys, Save. The numbers are in zoom.ts.
	import { onMount } from 'svelte';
	import { extFor } from '../attach';
	import { t } from '../i18n.svelte';
	import { clampView, FIT, isDoubleTap, pan, pinch, TAP_SLOP, toggle, wheelFactor, zoomAt, type Point, type Size, type Tap, type View } from './zoom';

	let { url, mime, onclose }: { url: string; mime: string; onclose: () => void } = $props();

	let view = $state<View>(FIT);
	const touch = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
	let closeBtn = $state<HTMLButtonElement | null>(null);
	let stage = $state<HTMLElement | null>(null);
	let img = $state<HTMLImageElement | null>(null);
	/** Fingers (or the mouse button) that are down, in stage points. */
	const pointers = new Map<number, Point>();
	let start: Point = { x: 0, y: 0 };
	let moved = false;
	let onPhoto = false;
	let lastTap: Tap | null = null;

	// Another picture starts at fit.
	$effect(() => {
		void url;
		view = FIT;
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
	const zoomBy = (k: number, at: Point = { x: 0, y: 0 }) => (view = zoomAt(view, view.scale * k, at, ...sizes()));

	/** On the whole viewer, so that a trackpad pinch over the bar does not zoom the page behind. */
	function onWheel(e: WheelEvent): void {
		e.preventDefault();
		const mode = e.deltaMode; // read before deltaY: Firefox then gives deltaY in that unit
		zoomBy(wheelFactor(e.deltaY, mode, e.ctrlKey), point(e));
	}

	function down(e: PointerEvent): void {
		if (e.button !== 0) return;
		// The first finger: whatever is still listed was lifted without us hearing of it (app in the background).
		if (e.isPrimary) pointers.clear();
		if (pointers.size === 2) return;
		// Read before the capture: afterwards every event, also the click, has the stage as its target.
		if (!pointers.size) onPhoto = e.target === img;
		stage!.setPointerCapture(e.pointerId);
		const p = point(e);
		moved = pointers.size > 0;
		if (!moved) start = p;
		pointers.set(e.pointerId, p);
	}

	function move(e: PointerEvent): void {
		const last = pointers.get(e.pointerId);
		if (!last) return;
		const p = point(e);
		const before = [...pointers.values()];
		pointers.set(e.pointerId, p);
		if (Math.hypot(p.x - start.x, p.y - start.y) > TAP_SLOP) moved = true;
		if (before.length === 2) view = pinch(view, before, [...pointers.values()], ...sizes());
		else view = pan(view, p.x - last.x, p.y - last.y, ...sizes());
	}

	function up(e: PointerEvent): void {
		if (!pointers.delete(e.pointerId) || pointers.size) return;
		if (moved || e.type !== 'pointerup' || !onPhoto) return void (lastTap = null);
		// Counted here and not by `dblclick`, which a web view does not send for every double-tap.
		const tap = { ...point(e), at: e.timeStamp };
		const twice = isDoubleTap(lastTap, tap);
		lastTap = twice ? null : tap;
		if (twice) view = toggle(view, tap, ...sizes());
	}

	function save(): void {
		const a = document.createElement('a');
		a.href = url;
		a.download = `miga-photo.${extFor(mime)}`;
		document.body.appendChild(a);
		a.click();
		a.remove();
	}

	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose();
		} else if (e.ctrlKey || e.metaKey || e.altKey) return;
		else if (e.key === '+' || e.key === '=') zoomBy(1.25);
		else if (e.key === '-') zoomBy(1 / 1.25);
		else if (e.key === '0') view = FIT;
	}

	onMount(() => {
		closeBtn?.focus();
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	});
</script>

<svelte:window onresize={() => (view = clampView(view, ...sizes()))} />

<div class="viewer" role="dialog" aria-modal="true" aria-label={t('att_img_alt')} onwheel={onWheel}>
	<div class="bar">
		<button type="button" class="save" onclick={save} aria-label={t('att_save')} title={t('att_save')}><Icon name="download" /></button>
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
		<img bind:this={img} src={url} alt={t('att_img_alt')} draggable="false" style:transform="translate({view.x}px, {view.y}px) scale({view.scale})" />
	</div>
	<p class="hint">{touch ? t('att_zoom_hint_touch') : t('att_zoom_hint')}</p>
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
	.bar button:hover {
		background: rgba(255, 255, 255, 0.2);
	}
	.stage {
		flex: 1;
		display: grid;
		/* A row of fixed height. In an automatic one `max-height: 100%` of the picture means nothing: it was cut off. */
		grid-template: minmax(0, 1fr) / minmax(0, 1fr);
		place-items: center;
		min-height: 0;
		overflow: hidden;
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
</style>
