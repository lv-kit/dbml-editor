<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button';
	import { Card, CardContent } from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Alert, AlertDescription } from '$lib/components/ui/alert';
	import AuthShell from '$lib/components/AuthShell.svelte';
	import { ArrowLeft, Check } from '@lucide/svelte';

	let { data, form } = $props();

	let nameInput = $state(data.sessionName || '');

	$effect(() => {
		if (form?.name) nameInput = form.name as string;
	});

	let isCorporate = $derived(data.userType === 'corporate');
</script>

<AuthShell title="アカウント情報の入力" description="アカウント情報を入力してください">
	{#if isCorporate}
		<ol aria-label="登録ステップ" class="mb-6 flex items-center justify-center gap-2 text-xs">
			<li class="flex items-center gap-2">
				<span
					class="inline-flex size-6 items-center justify-center rounded-full bg-success text-xs font-medium text-background"
					><Check class="size-3.5" aria-hidden="true" /></span
				>
				<span class="text-muted-foreground"
					>法人情報
					<span class="sr-only">（完了）</span>
				</span>
				<span aria-hidden="true" class="h-px w-8 bg-border"></span>
			</li>
			<li class="flex items-center gap-2" aria-current="step">
				<span
					class="inline-flex size-6 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground"
					>2</span
				>
				<span class="font-medium text-foreground"
					>アカウント情報
					<span class="sr-only">（現在のステップ）</span>
				</span>
			</li>
		</ol>
	{/if}

	{#if isCorporate}
		<a
			href="/signup/organization"
			class="mb-4 inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
		>
			<ArrowLeft class="size-3.5" aria-hidden="true" />法人情報の入力に戻る
		</a>
	{:else}
		<a
			href="/signup"
			class="mb-4 inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
		>
			<ArrowLeft class="size-3.5" aria-hidden="true" />利用形態の選択に戻る
		</a>
	{/if}

	<Card>
		<CardContent class="p-6">
			{#if form?.error}
				<Alert variant="destructive" class="mb-4">
					<AlertDescription>{form.error}</AlertDescription>
				</Alert>
			{/if}

			<form method="POST" use:enhance class="space-y-4">
				<input type="hidden" name="userType" value={data.userType} />
				{#if data.organizationId}
					<input type="hidden" name="organizationId" value={data.organizationId} />
				{/if}

				<div class="space-y-1.5">
					<Label for="email">メールアドレス</Label>
					<Input
						id="email"
						type="email"
						value={data.sessionEmail}
						disabled
						class="bg-muted"
						aria-describedby="email-help"
					/>
					<p id="email-help" class="text-xs text-muted-foreground">
						認証されたメールアドレスが使用されます
					</p>
				</div>

				<div class="space-y-1.5">
					<Label for="name">名前 <span class="text-destructive">*</span></Label>
					<Input
						id="name"
						name="name"
						type="text"
						value={nameInput}
						oninput={(e) => (nameInput = (e.target as HTMLInputElement).value)}
						required
						placeholder="例: 田中太郎"
					/>
				</div>

				<Button type="submit" class="mt-2 w-full">アカウントを作成</Button>
			</form>
		</CardContent>
	</Card>
</AuthShell>
