<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button';
	import { Card, CardContent } from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Alert, AlertDescription } from '$lib/components/ui/alert';
	import PageHeader from '$lib/components/PageHeader.svelte';

	let { form } = $props();

	let slugOverride = $state('');
	let isSlugEdited = $state(false);

	let nameInput = $state('');

	$effect(() => {
		if (form?.name) nameInput = form.name as string;
		if (form?.slug) {
			slugOverride = form.slug as string;
			isSlugEdited = true;
		}
	});

	let slug = $derived(
		isSlugEdited
			? slugOverride
			: nameInput
					.toLowerCase()
					.replace(/\s+/g, '-')
					.replace(/[^a-z0-9-]/g, '')
					.replace(/-+/g, '-')
					.replace(/^-|-$/g, '')
	);

	function onNameInput(e: Event) {
		nameInput = (e.target as HTMLInputElement).value;
	}

	function onSlugInput(e: Event) {
		isSlugEdited = true;
		slugOverride = (e.target as HTMLInputElement).value;
	}
</script>

<main class="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
	<PageHeader
		title="組織を作成"
		description="組織を作成して、メンバーとプロジェクトを共有します。"
		breadcrumbs={[{ href: '/organizations', label: '組織一覧' }]}
	/>

	<Card class="mt-8">
		<CardContent class="p-6">
			{#if form?.error}
				<Alert variant="destructive" class="mb-4">
					<AlertDescription>{form.error}</AlertDescription>
				</Alert>
			{/if}

			<form method="POST" use:enhance class="space-y-4">
				<div class="space-y-1.5">
					<Label for="name">組織名 <span class="text-destructive">*</span></Label>
					<Input
						id="name"
						name="name"
						type="text"
						value={nameInput}
						oninput={onNameInput}
						required
						placeholder="例: Acme Corporation"
					/>
				</div>

				<div class="space-y-1.5">
					<Label for="slug">スラッグ <span class="text-destructive">*</span></Label>
					<Input
						id="slug"
						name="slug"
						type="text"
						value={slug}
						oninput={onSlugInput}
						required
						placeholder="例: acme-corporation"
						class="font-mono"
						aria-describedby="slug-help"
					/>
					<p id="slug-help" class="text-xs text-muted-foreground">
						半角英数字とハイフンのみ使用できます
					</p>
				</div>

				<div class="flex justify-end gap-2 border-t border-border pt-4">
					<Button href="/organizations" variant="outline">キャンセル</Button>
					<Button type="submit">作成</Button>
				</div>
			</form>
		</CardContent>
	</Card>
</main>
