<script lang="ts">
	let { class: className = 'size-7' }: { class?: string } = $props();
</script>

<span
	class="inline-flex shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground {className}"
	aria-hidden="true"
>
	<svg viewBox="0 0 24 24" class="size-[60%]" fill="none" stroke="currentColor" stroke-width="2">
		<rect x="3" y="4" width="8" height="7" rx="1.5" />
		<rect x="13" y="13" width="8" height="7" rx="1.5" />
		<path d="M11 7.5h3a2 2 0 0 1 2 2V13" stroke-linecap="round" />
	</svg>
</span>
