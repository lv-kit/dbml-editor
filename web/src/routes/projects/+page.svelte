<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '#lib/components/ui/button/index.js';
	import {
		Card,
		CardContent,
		CardDescription,
		CardHeader,
		CardTitle
	} from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { FileCode2, FolderOpen, Plus } from '@lucide/svelte';

	let { data, form } = $props();

	let showForm = $state(false);
	let projectName = $state('');
</script>

<main class="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
	<PageHeader title="プロジェクト一覧" description="{data.user.name}さんのプロジェクト">
		{#snippet actions()}
			<Button onclick={() => (showForm = true)}>
				<Plus aria-hidden="true" />新規プロジェクト
			</Button>
		{/snippet}
	</PageHeader>

	<div class="mt-8 space-y-6">
		{#if showForm}
			<Card>
				<CardHeader class="pb-4">
					<CardTitle class="text-base">新規プロジェクト</CardTitle>
					<CardDescription>プロジェクト名を入力して作成します。</CardDescription>
				</CardHeader>
				<CardContent class="pt-0">
					{#if form?.error}
						<Alert variant="destructive" class="mb-4">
							<AlertDescription>{form.error}</AlertDescription>
						</Alert>
					{/if}
					<form
						method="POST"
						action="?/create"
						use:enhance
						class="flex flex-col gap-3 sm:flex-row sm:items-end"
					>
						<div class="flex-1 space-y-1.5">
							<Label for="project-name">プロジェクト名</Label>
							<Input
								id="project-name"
								name="name"
								type="text"
								value={projectName}
								oninput={(e) => (projectName = (e.target as HTMLInputElement).value)}
								required
								placeholder="例: マイプロジェクト"
							/>
						</div>
						<div class="flex gap-2">
							<Button type="submit">作成</Button>
							<Button type="button" variant="outline" onclick={() => (showForm = false)}>
								キャンセル
							</Button>
						</div>
					</form>
				</CardContent>
			</Card>
		{/if}

		{#if data.projects.length === 0}
			<div
				class="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-16 text-center"
			>
				<span
					class="inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
				>
					<FolderOpen class="size-5" aria-hidden="true" />
				</span>
				<h2 class="mt-4 text-sm font-semibold">プロジェクトがまだありません</h2>
				<p class="mt-1 text-sm text-muted-foreground">
					DBMLでスキーマを設計するプロジェクトを作成しましょう。
				</p>
				<Button class="mt-5" onclick={() => (showForm = true)}>
					<Plus aria-hidden="true" />最初のプロジェクトを作成
				</Button>
			</div>
		{:else}
			<ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				{#each data.projects as proj (proj.id)}
					<li>
						<a
							href="/projects/{proj.id}"
							class="flex h-full items-start gap-3 rounded-xl border border-border bg-card p-4 shadow-xs transition hover:border-primary/40 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
						>
							<span
								class="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground"
							>
								<FileCode2 class="size-4" aria-hidden="true" />
							</span>
							<span class="min-w-0 flex-1">
								<span class="block truncate font-medium">{proj.name}</span>
								<span class="mt-1 block text-xs text-muted-foreground">
									作成日: {new Date(proj.createdAt).toLocaleDateString('ja-JP')}
								</span>
							</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</main>
