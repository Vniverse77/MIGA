<script lang="ts">
	import Article from '../../../../lib/site/Article.svelte';
	import Messenger from '../../../../lib/app/Messenger.svelte';
</script>

{#if __MIGA_TARGET__ === 'web'}
	<Article id="miga-nedir" />
{:else}
	<Messenger />
{/if}
