<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Card } from '#lib/components/ui/card/index.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { Building2, Plus, Users } from '@lucide/svelte';

	let { data } = $props();
</script>

<main class="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
	<PageHeader title="組織一覧" description="所属している組織とメンバーを管理します。">
		{#snippet actions()}
			<Button href="/organizations/new"><Plus aria-hidden="true" />組織を作成</Button>
		{/snippet}
	</PageHeader>

	<div class="mt-8 space-y-6">
		{#if data.pendingInvitationCount > 0}
			<Alert>
				<AlertDescription>
					組織への招待が届いています（{data.pendingInvitationCount}件）。
					<a href="/invitations" class="font-medium underline underline-offset-4">招待を確認する</a>
				</AlertDescription>
			</Alert>
		{/if}
		{#if data.organizations.length === 0}
			<div
				class="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-16 text-center"
			>
				<span
					class="inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
				>
					<Building2 class="size-5" aria-hidden="true" />
				</span>
				<h2 class="mt-4 text-sm font-semibold">組織がまだありません</h2>
				<p class="mt-1 text-sm text-muted-foreground">
					組織を作成すると、メンバーとプロジェクトを共有できます。
				</p>
				<Button class="mt-5" href="/organizations/new">
					<Plus aria-hidden="true" />最初の組織を作成
				</Button>
			</div>
		{:else}
			<Card class="overflow-hidden">
				<ul class="divide-y divide-border">
					{#each data.organizations as org (org.id)}
						<li class="flex items-center gap-3 px-4 py-3 sm:px-5">
							<span
								class="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground"
							>
								<Building2 class="size-4" aria-hidden="true" />
							</span>
							<div class="min-w-0 flex-1">
								<p class="truncate font-medium">{org.name}</p>
								<p class="truncate font-mono text-xs text-muted-foreground">{org.slug}</p>
							</div>
							<Button href="/organizations/{org.slug}/members" variant="outline" size="sm">
								<Users aria-hidden="true" />メンバー管理
							</Button>
						</li>
					{/each}
				</ul>
			</Card>
		{/if}
	</div>
</main>
