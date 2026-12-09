<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatJapanDate, memberRoleLabel } from '#lib/members.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from '#lib/components/ui/table/index.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { MailPlus } from '@lucide/svelte';

	let { data, form } = $props();
</script>

<main class="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
	<PageHeader
		title="{data.org.name} - 招待"
		description="登録済みで組織に所属していないユーザーを招待します。招待は7日間有効です。"
		breadcrumbs={[
			{ href: '/organizations', label: '組織一覧' },
			{ href: `/organizations/${data.org.slug}/members`, label: 'メンバー管理' }
		]}
	/>

	<div class="mt-8 space-y-6">
		{#if form?.error}
			<Alert variant="destructive">
				<AlertDescription>{form.error}</AlertDescription>
			</Alert>
		{:else if form?.result === 'created'}
			<Alert variant="success">
				<AlertDescription>
					{form.emailSent
						? '招待を送信しました'
						: '招待を作成しましたが、通知メールを送信できませんでした。招待先の方に /invitations を開くよう伝えてください'}
				</AlertDescription>
			</Alert>
		{:else if form?.result === 'revoked'}
			<Alert variant="success">
				<AlertDescription>招待を取り消しました</AlertDescription>
			</Alert>
		{/if}

		<Card>
			<CardHeader>
				<CardTitle class="text-base">招待を送る</CardTitle>
			</CardHeader>
			<CardContent class="pt-0">
				<form method="POST" action="?/create" use:enhance class="space-y-4">
					<div class="grid gap-4 sm:grid-cols-2">
						<div class="space-y-1.5">
							<Label for="invitation-email">
								メールアドレス <span class="text-destructive">*</span>
							</Label>
							<Input
								id="invitation-email"
								name="email"
								type="email"
								required
								placeholder="例: tanaka@example.com"
							/>
						</div>
						<div class="space-y-1.5">
							<Label for="invitation-role">権限</Label>
							<select
								id="invitation-role"
								name="role"
								class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
							>
								<option value="member">メンバー</option>
								{#if data.canInviteAdmin}
									<option value="admin">管理者</option>
								{/if}
							</select>
						</div>
					</div>
					<div class="flex justify-end border-t border-border pt-4">
						<Button type="submit"><MailPlus aria-hidden="true" />招待する</Button>
					</div>
				</form>
			</CardContent>
		</Card>

		{#if data.invitations.length === 0}
			<p class="text-sm text-muted-foreground">保留中の招待はありません</p>
		{:else}
			<Card class="overflow-hidden">
				<Table data-testid="invitations-table">
					<TableHeader>
						<TableRow>
							<TableHead class="px-5">メールアドレス</TableHead>
							<TableHead class="px-5">権限</TableHead>
							<TableHead class="px-5">招待者</TableHead>
							<TableHead class="px-5">有効期限</TableHead>
							<TableHead class="px-5 text-right">操作</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{#each data.invitations as invitation (invitation.id)}
							<TableRow>
								<TableCell class="px-5 py-3">{invitation.email}</TableCell>
								<TableCell class="px-5 py-3">
									{memberRoleLabel(invitation.role)}
									{#if !invitation.acceptable}
										<Badge variant="outline" class="ml-1">招待者の権限がないため承諾不可</Badge>
									{/if}
								</TableCell>
								<TableCell class="px-5 py-3 text-muted-foreground">
									{invitation.invitedByName}
								</TableCell>
								<TableCell class="px-5 py-3 text-muted-foreground">
									{formatJapanDate(invitation.expiresAt)}
								</TableCell>
								<TableCell class="px-5 py-3 text-right">
									<form method="POST" action="?/revoke" use:enhance class="inline">
										<input type="hidden" name="invitationId" value={invitation.id} />
										<Button
											type="submit"
											variant="outline"
											size="sm"
											aria-label="{invitation.email}への招待を取り消す"
										>
											取り消す
										</Button>
									</form>
								</TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			</Card>
		{/if}
	</div>
</main>
