<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { slugFromName } from '#lib/slug.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Card, CardContent } from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';
	import PageHeader from '#lib/components/PageHeader.svelte';

	let { form } = $props();

	// Values echoed back by a failed submission without JavaScript seed the fields on reload.
	// With use:enhance the fields already hold what was submitted, so later results do not reset them.
	const initialName = untrack(() => (typeof form?.name === 'string' ? form.name : ''));
	const initialSlug = untrack(() => (typeof form?.slug === 'string' ? form.slug : ''));
	let nameInput = $state(initialName);
	let slugOverride = $state(initialSlug);
	let isSlugEdited = $state(initialSlug !== '');

	let slug = $derived(isSlugEdited ? slugOverride : slugFromName(nameInput));

	function onNameInput(event: Event & { currentTarget: HTMLInputElement }) {
		nameInput = event.currentTarget.value;
	}

	function onSlugInput(event: Event & { currentTarget: HTMLInputElement }) {
		isSlugEdited = true;
		slugOverride = event.currentTarget.value;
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
