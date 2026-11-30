<script lang="ts">
	import ProjectEditor from './ProjectEditor.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

{#key data.project.id}
	<ProjectEditor project={data.project} />
{/key}
