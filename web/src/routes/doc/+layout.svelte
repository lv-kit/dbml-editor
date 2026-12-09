<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import AppLogo from '#lib/components/AppLogo.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { DOC_PAGES } from '#lib/doc-navigation.js';

	let { children, data }: { children: Snippet; data: { session?: { uid?: string } | null } } =
		$props();

	let isSignedIn = $derived(Boolean(data.session?.uid));
	let pathname = $derived(page.url.pathname.replace(/(.)\/$/, '$1'));
</script>

<div class="min-h-screen bg-background text-foreground">
	<header class="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
		<div class="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
			<a
				href="/"
				class="flex items-center gap-2 rounded-md text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
			>
				<AppLogo />
				DBML Editor
			</a>
			<div class="flex items-center gap-2">
				<ThemeToggle />
				{#if isSignedIn}
					<Button href="/projects" size="sm">プロジェクトへ</Button>
				{:else}
					<Button href="/login" size="sm">ログイン</Button>
				{/if}
			</div>
		</div>
	</header>

	<div
		class="mx-auto max-w-6xl gap-10 px-4 py-8 sm:px-6 md:grid md:grid-cols-[13rem_minmax(0,1fr)]"
	>
		<nav class="mb-8 md:sticky md:top-20 md:mb-0 md:self-start" aria-label="ドキュメントの目次">
			<ul
				class="-mx-1 flex gap-1 overflow-x-auto px-1 pb-2 md:flex-col md:overflow-visible md:pb-0"
			>
				{#each DOC_PAGES as doc (doc.href)}
					{@const isCurrent = pathname === doc.href}
					<li class="shrink-0">
						<a
							href={doc.href}
							aria-current={isCurrent ? 'page' : undefined}
							class="block rounded-md px-3 py-2 text-sm leading-6 whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:whitespace-normal {isCurrent
								? 'bg-accent font-medium text-accent-foreground'
								: 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'}"
						>
							{doc.href === '/doc' ? '概要' : doc.title}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
		<main>{@render children()}</main>
	</div>
</div>
