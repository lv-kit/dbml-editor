<script lang="ts">
	import type { Snippet } from 'svelte';
	import AppLogo from './AppLogo.svelte';
	import ThemeToggle from './ThemeToggle.svelte';

	interface Props {
		title: string;
		description?: string;
		/** Wider layout for screens that show side-by-side choices. */
		wide?: boolean;
		children: Snippet;
		footer?: Snippet;
	}

	let { title, description, wide = false, children, footer }: Props = $props();
</script>

<div class="flex min-h-screen flex-col bg-background">
	<header class="flex h-14 items-center justify-between px-4 sm:px-6">
		<span class="flex items-center gap-2 text-sm font-semibold">
			<AppLogo />
			DBML Editor
		</span>
		<ThemeToggle />
	</header>
	<main class="flex flex-1 items-center justify-center px-4 pt-4 pb-16">
		<div class="w-full {wide ? 'max-w-2xl' : 'max-w-sm'}">
			<div class="mb-8 text-center">
				<h1 class="text-2xl font-semibold tracking-tight">{title}</h1>
				{#if description}
					<p class="mt-2 text-sm text-muted-foreground">{description}</p>
				{/if}
			</div>
			{@render children()}
			{#if footer}
				<div class="mt-6 text-center text-xs text-muted-foreground">{@render footer()}</div>
			{/if}
		</div>
	</main>
</div>
