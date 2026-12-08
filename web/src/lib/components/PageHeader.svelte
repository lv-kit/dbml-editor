<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ChevronRight } from '@lucide/svelte';

	interface Breadcrumb {
		href: string;
		label: string;
	}

	interface Props {
		title: string;
		description?: string;
		breadcrumbs?: Breadcrumb[];
		actions?: Snippet;
	}

	let { title, description, breadcrumbs = [], actions }: Props = $props();
</script>

<div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
	<div class="min-w-0">
		{#if breadcrumbs.length > 0}
			<nav aria-label="パンくずリスト" class="mb-2">
				<ol class="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
					{#each breadcrumbs as crumb (crumb.href)}
						<li class="flex items-center gap-1">
							<a
								href={crumb.href}
								class="rounded transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
							>
								{crumb.label}
							</a>
							<ChevronRight class="size-3.5" aria-hidden="true" />
						</li>
					{/each}
				</ol>
			</nav>
		{/if}
		<h1 class="truncate text-2xl font-semibold tracking-tight">{title}</h1>
		{#if description}
			<p class="mt-1 text-sm text-muted-foreground">{description}</p>
		{/if}
	</div>
	{#if actions}
		<div class="flex shrink-0 items-center gap-2">{@render actions()}</div>
	{/if}
</div>
