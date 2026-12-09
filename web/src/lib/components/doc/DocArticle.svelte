<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { ArrowLeft, ArrowRight } from '@lucide/svelte';
	import { adjacentDocPages, findDocPage } from '#lib/doc-navigation.js';

	let { children }: { children: Snippet } = $props();

	let current = $derived(findDocPage(page.url.pathname));
	let adjacent = $derived(adjacentDocPages(page.url.pathname));
</script>

<svelte:head>
	{#if current}
		<title>{current.title} | DBML Editor</title>
		<meta name="description" content={current.description} />
	{/if}
</svelte:head>

<article class="min-w-0">
	{#if current}
		<header class="mb-8 border-b border-border pb-6">
			<h1 class="text-3xl leading-[1.4] font-semibold tracking-tight">{current.title}</h1>
			<p class="mt-2 text-base leading-7 text-muted-foreground">{current.description}</p>
		</header>
	{/if}

	<div
		class="space-y-4 text-base leading-7 [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_a:focus-visible]:rounded-sm [&_a:focus-visible]:ring-2 [&_a:focus-visible]:ring-ring [&_a:focus-visible]:outline-none [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.875em] [&_h2]:mt-12 [&_h2]:border-t [&_h2]:border-border [&_h2]:pt-8 [&_h2]:text-xl [&_h2]:leading-[1.4] [&_h2]:font-semibold [&_h2]:tracking-tight [&_h3]:mt-8 [&_h3]:text-base [&_h3]:leading-[1.4] [&_h3]:font-semibold [&_kbd]:inline-block [&_kbd]:rounded [&_kbd]:border [&_kbd]:border-border [&_kbd]:bg-muted [&_kbd]:px-1.5 [&_kbd]:font-mono [&_kbd]:text-[0.8125em] [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6"
	>
		{@render children()}
	</div>

	{#if adjacent.previous || adjacent.next}
		<nav
			class="mt-14 grid gap-3 border-t border-border pt-6 sm:grid-cols-2"
			aria-label="前後のページ"
		>
			{#if adjacent.previous}
				<a
					href={adjacent.previous.href}
					class="flex items-center gap-3 rounded-lg border border-border p-4 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
				>
					<ArrowLeft class="size-4 shrink-0 text-muted-foreground" />
					<span class="min-w-0">
						<span class="block text-xs text-muted-foreground">前へ</span>
						<span class="block truncate text-sm font-medium">{adjacent.previous.title}</span>
					</span>
				</a>
			{:else}
				<span></span>
			{/if}
			{#if adjacent.next}
				<a
					href={adjacent.next.href}
					class="flex items-center justify-between gap-3 rounded-lg border border-border p-4 text-right transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:col-start-2"
				>
					<span class="min-w-0">
						<span class="block text-xs text-muted-foreground">次へ</span>
						<span class="block truncate text-sm font-medium">{adjacent.next.title}</span>
					</span>
					<ArrowRight class="size-4 shrink-0 text-muted-foreground" />
				</a>
			{/if}
		</nav>
	{/if}
</article>
