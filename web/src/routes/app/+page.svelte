<script lang="ts">
	import Messenger from '../../lib/app/Messenger.svelte';
	import OpenInApp from '../../lib/app/OpenInApp.svelte';
	import { offersApp } from '../../lib/applink';
	import { platform } from '../../lib/platform';
	import { loadIdentity } from '../../lib/storage';

	// A contact link in an Android browser offers the app first; everybody else gets the messenger as always.
	const offer = () =>
		offersApp({
			target: platform.target,
			origin: location.origin,
			userAgent: navigator.userAgent,
			inApp: 'MigaNative' in window,
			hasAccount: !!loadIdentity(),
			hash: location.hash
		});
	let to = $state.raw(offer());
</script>

<!-- Another contact link opened in this same tab replaces the first one, as long as the choice was not made. -->
<svelte:window onhashchange={() => to && (to = offer())} />

{#if to}
	<OpenInApp {to} oncontinue={() => (to = null)} />
{:else}
	<Messenger />
{/if}
