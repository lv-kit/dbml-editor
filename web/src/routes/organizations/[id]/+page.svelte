<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import {
		Card,
		CardContent,
		CardDescription,
		CardHeader,
		CardTitle
	} from '#lib/components/ui/card/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';

	let { data, form } = $props();

	let deleteConfirmation = $state('');
	const canDelete = $derived(deleteConfirmation === data.organization.name);
</script>

<main class="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
	<PageHeader
		title={data.organization.name}
		breadcrumbs={[{ href: '/organizations', label: '組織一覧' }]}
	/>

	<div class="mt-8 space-y-6">
		{#if form?.error}
			<Alert variant="destructive">
				<AlertDescription>{form.error}</AlertDescription>
			</Alert>
		{/if}
		{#if form?.success}
			<Alert variant="success">
				<AlertDescription>管理者を追加しました</AlertDescription>
			</Alert>
		{/if}

		<Card>
			<CardHeader>
				<CardTitle class="text-base">メンバー</CardTitle>
			</CardHeader>
			<CardContent class="pt-0">
				{#if data.members.length === 0}
					<p class="text-sm text-muted-foreground">メンバーがいません</p>
				{:else}
					<ul class="space-y-2">
						{#each data.members as member (member.id)}
							<li class="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-4 py-3">
								<div class="min-w-0">
									<p class="truncate text-sm font-medium">{member.name}</p>
									<p class="truncate text-sm text-muted-foreground">{member.email}</p>
								</div>
								<Badge
									variant={member.role === 'owner'
										? 'default'
										: member.role === 'admin'
											? 'secondary'
											: 'outline'}
								>
									{member.role === 'owner'
										? 'オーナー'
										: member.role === 'admin'
											? '管理者'
											: 'メンバー'}
								</Badge>
							</li>
						{/each}
					</ul>
				{/if}
			</CardContent>
		</Card>

		{#if data.currentUser?.role === 'owner' || data.currentUser?.role === 'admin'}
			<Card>
				<CardHeader>
					<CardTitle class="text-base">管理者を追加</CardTitle>
				</CardHeader>
				<CardContent class="pt-0">
					<form method="POST" action="?/addAdmin" class="flex flex-col gap-2 sm:flex-row">
						<Label for="admin-email" class="sr-only">メールアドレス</Label>
						<Input
							id="admin-email"
							type="email"
							name="email"
							placeholder="メールアドレス"
							required
							class="flex-1"
						/>
						<Button type="submit">追加</Button>
					</form>
				</CardContent>
			</Card>
		{/if}

		{#if data.currentUser?.role === 'owner'}
			<Card class="border-destructive/30">
				<CardHeader>
					<CardTitle class="text-base text-destructive">組織の削除</CardTitle>
					<CardDescription>
						この操作は元に戻せません。組織に紐づくすべてのプロジェクトも削除されます。
					</CardDescription>
				</CardHeader>
				<CardContent class="pt-0">
					<form method="POST" action="?/delete" class="flex flex-col gap-3">
						<div class="space-y-2">
							<Label for="delete-confirmation">
								確認のため組織名「{data.organization.name}」を入力してください
							</Label>
							<Input
								id="delete-confirmation"
								value={deleteConfirmation}
								oninput={(event) => (deleteConfirmation = event.currentTarget.value)}
								autocomplete="off"
								spellcheck={false}
							/>
						</div>
						<Button type="submit" variant="destructive" class="self-start" disabled={!canDelete}>
							組織を削除
						</Button>
					</form>
				</CardContent>
			</Card>
		{/if}
	</div>
</main>
