<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatJapanDate, memberRoleLabel } from '#lib/members.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Card } from '#lib/components/ui/card/index.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { Building2, Mail } from '@lucide/svelte';

	let { data, form } = $props();
</script>

<main class="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
	<PageHeader title="組織への招待" description="あなた宛ての組織への招待を確認します。" />

	<div class="mt-8 space-y-6">
		{#if form?.error}
			<Alert variant="destructive">
				<AlertDescription>{form.error}</AlertDescription>
			</Alert>
		{:else if form?.success}
			<Alert variant="success">
				<AlertDescription>招待を辞退しました</AlertDescription>
			</Alert>
		{/if}

		{#if data.affiliated && data.invitations.length > 0}
			<Alert>
				<AlertDescription>
					既に組織に所属しているため、招待を承諾できません。辞退のみできます。
				</AlertDescription>
			</Alert>
		{/if}

		{#if data.invitations.length === 0}
			<div
				class="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-16 text-center"
			>
				<span
					class="inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
				>
					<Mail class="size-5" aria-hidden="true" />
				</span>
				<p class="mt-4 text-sm text-muted-foreground">届いている招待はありません</p>
			</div>
		{:else}
			<Card class="overflow-hidden">
				<ul class="divide-y divide-border">
					{#each data.invitations as invitation (invitation.id)}
						<li class="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
							<span
								class="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground"
							>
								<Building2 class="size-4" aria-hidden="true" />
							</span>
							<div class="min-w-0 flex-1">
								<p class="truncate font-medium">{invitation.organizationName}</p>
								<p class="text-xs text-muted-foreground">
									{invitation.invitedByName} さんから{memberRoleLabel(invitation.role)}として招待 ・
									有効期限
									{formatJapanDate(invitation.expiresAt)}
								</p>
							</div>
							<div class="flex gap-2">
								<form method="POST" action="?/decline" use:enhance>
									<input type="hidden" name="invitationId" value={invitation.id} />
									<Button
										type="submit"
										variant="outline"
										size="sm"
										aria-label="{invitation.organizationName}への招待を辞退する"
									>
										辞退
									</Button>
								</form>
								{#if !data.affiliated}
									<form method="POST" action="?/accept" use:enhance>
										<input type="hidden" name="invitationId" value={invitation.id} />
										<Button
											type="submit"
											size="sm"
											aria-label="{invitation.organizationName}への招待を承諾する"
										>
											承諾
										</Button>
									</form>
								{/if}
							</div>
						</li>
					{/each}
				</ul>
			</Card>
		{/if}
	</div>
</main>
