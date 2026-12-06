<script lang="ts">
	let { code, label }: { code: string; label: string } = $props();
</script>

<!-- A horizontally scrollable block must be focusable so keyboard users can scroll it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<pre
	class="overflow-x-auto rounded-lg border border-border bg-card p-4 font-mono text-[13px] leading-6 text-card-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
	tabindex="0"
	aria-label={label}><code class="!bg-transparent !p-0">{code}</code></pre>
