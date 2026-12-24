<script lang="ts">
	// What was picked, pasted or dropped, before anything is sent: large and whole, with Cancel and Send.
	// The files stay on this device until Send. Several files get a strip to move between them and to take one out.
	import { onDestroy, onMount } from 'svelte';
	import { prepare } from '../media';
	import { t } from '../i18n.svelte';
	import Icon from './Icon.svelte';

	let { files, caption, onsend, oncancel }: { files: File[]; caption: string; onsend: (files: File[]) => void; oncancel: () => void } = $props();

	type Item = { file: File; url: string; video: boolean; bad: boolean; tried: boolean };
	// svelte-ignore state_referenced_locally
	let items = $state.raw<Item[]>(files.map((file) => ({ file, url: URL.createObjectURL(file), video: file.type.startsWith('video/'), bad: false, tried: false })));
	let at = $state(0);
	let dialog = $state<HTMLDialogElement | null>(null);
	let sendBtn = $state<HTMLButtonElement | null>(null);
	let strip = $state<HTMLElement | null>(null);
	let gone = false;
	const cur = $derived(items[Math.min(at, items.length - 1)]);

	onMount(() => {
		dialog?.showModal();
		sendBtn?.focus();
	});
	onDestroy(() => {
		gone = true;
		for (const i of items) URL.revokeObjectURL(i.url);
	});
	$effect(() => {
		strip?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	/** The web view cannot show it (HEIC): the decoder used for sending gets a try, on this device. */
	async function convert(item: Item): Promise<void> {
		if (item.tried) return;
		item.tried = true;
		const p = await prepare(item.file).catch(() => null);
		if (gone || !items.includes(item)) return;
		if (p) URL.revokeObjectURL(item.url);
		items = items.map((i) => (i !== item ? i : p ? { ...i, url: URL.createObjectURL(new Blob([p.bytes as BlobPart], { type: p.mime })), video: p.mime.startsWith('video/') } : { ...i, bad: true }));
	}

	function go(i: number): void {
		at = Math.max(0, Math.min(items.length - 1, i));
	}

	function remove(i: number): void {
		URL.revokeObjectURL(items[i].url);
		items = items.filter((_, n) => n !== i);
		if (!items.length) return oncancel();
		go(i < at ? at - 1 : at);
	}

	function onkeydown(e: KeyboardEvent): void {
		// The page under the preview must not react as well (Esc there drops the quote).
		e.stopPropagation();
		if (e.key === 'Escape') {
			e.preventDefault();
			oncancel();
		} else if (e.target instanceof HTMLVideoElement) return;
		else if (e.key === 'ArrowLeft') go(at - 1);
		else if (e.key === 'ArrowRight') go(at + 1);
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	class="pp"
	aria-label={t('att_photo')}
	data-photo-preview
	{onkeydown}
	oncancel={(e) => (e.preventDefault(), oncancel())}
	ondragover={(e) => e.preventDefault()}
	ondrop={(e) => e.preventDefault()}
>
	<div class="stage">
		{#if cur.bad}
			<p role="alert">{t('att_decode')}</p>
		{:else if cur.video}
			{#key cur.url}
				<!-- svelte-ignore a11y_media_has_caption -->
				<video src={cur.url} controls playsinline preload="metadata"></video>
			{/key}
		{:else}
			<img src={cur.url} alt={t('att_img_alt')} draggable="false" onerror={() => convert(cur)} />
		{/if}
	</div>
	{#if items.length > 1}
		<div class="strip" bind:this={strip}>
			{#each items as item, i (item.file)}
				<div class="cell" class:on={item === cur}>
					<button type="button" class="pick" aria-label="{t('att_photo')} {i + 1} / {items.length}" aria-pressed={item === cur} onclick={() => go(i)}>
						{#if item.bad}<Icon name="alert" />{:else if item.video}<video src={item.url} muted playsinline preload="metadata"></video>{:else}<img src={item.url} alt="" draggable="false" onerror={() => convert(item)} />{/if}
					</button>
					<button type="button" class="drop" aria-label="{t('att_remove')} {i + 1}" title={t('att_remove')} onclick={() => remove(i)}><Icon name="close" size={14} /></button>
				</div>
			{/each}
		</div>
	{/if}
	{#if caption}<p class="cap">{caption}</p>{/if}
	<div class="bar">
		<button type="button" onclick={oncancel}>{t('cancel')}</button>
		{#if items.length > 1}<span class="n">{items.indexOf(cur) + 1} / {items.length}</span>{/if}
		<button type="button" class="primary" bind:this={sendBtn} onclick={() => onsend(items.map((i) => i.file))}><Icon name="send" size={18} />{t('send')}</button>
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
	}
	.cell {
		position: relative;
		flex: none;
		width: 4rem;
		height: 4rem;
	}
	.pick {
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
		max-height: 4.5em;
		margin: 0;
		padding: 0.25rem 1rem;
		overflow-y: auto;
		text-align: center;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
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
