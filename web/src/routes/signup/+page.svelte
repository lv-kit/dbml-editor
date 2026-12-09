<script lang="ts">
	import { goto } from '$app/navigation';
	import { authClient } from '#lib/auth-client.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import AuthShell from '#lib/components/AuthShell.svelte';
	import { Building2, ChevronRight, User } from '@lucide/svelte';
	let { data } = $props();
	let sending = $state(false);
	let emailSent = $state(false);
	let sendError = $state('');

	function selectPersonal() {
		goto('/signup/account?userType=personal');
	}

	function selectCorporate() {
		goto('/signup/organization');
	}

	async function sendVerificationLink() {
		if (!data.userEmail || sending) return;
		sending = true;
		sendError = '';
		try {
			const callbackURL = new URL('/login/email-callback', window.location.origin);
			callbackURL.searchParams.set('returnTo', '/signup');
			const result = await authClient.signIn.magicLink({
				email: data.userEmail,
				callbackURL: callbackURL.toString(),
				errorCallbackURL: '/login?error=magic-link'
			});
			if (result.error) throw new Error('send_failed');
			emailSent = true;
		} catch {
			sendError = '確認リンクを送信できませんでした。時間をおいて再度お試しください。';
		} finally {
			sending = false;
		}
	}
</script>

<AuthShell
	title="ご利用形態を選択"
	description="利用形態に合わせてアカウントを作成します。あとから組織へ招待されて参加することもできます。"
	wide={Boolean(data.emailVerified && !data.requiresMagicLink)}
>
	{#if !data.emailVerified}
		<Alert variant="warning" class="p-4 text-center">
			<AlertDescription>
				<p>
					{data.error ?? '業務アカウントを作成する前に、登録メールアドレスを確認してください。'}
				</p>
				{#if emailSent}
					<p class="mt-3">確認リンクを送信しました。メールを確認してください。</p>
				{:else if data.emailProviderReady}
					<Button class="mt-4" type="button" disabled={sending} onclick={sendVerificationLink}>
						{sending ? '送信中...' : '確認リンクをメールで送信'}
					</Button>
				{:else}
					<p class="mt-3">
						メール送信が設定されていないため、新規登録を完了できません。管理者に連絡してください。
					</p>
				{/if}
				{#if sendError}<p class="mt-3 text-destructive">{sendError}</p>{/if}
			</AlertDescription>
		</Alert>
	{:else if data.requiresMagicLink}
		<Alert variant="warning" class="p-4 text-center">
			<AlertDescription>
				このメールアドレスは組織メンバーとして登録されています。既存メンバーを引き継ぐには、
				<a
					class="rounded-sm font-semibold underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
					href="/login?returnTo=/signup"
				>
					登録メール宛てのログインリンク
				</a>
				を使ってください。
			</AlertDescription>
		</Alert>
	{:else}
		<div class="grid gap-3 sm:grid-cols-2">
			<button
				type="button"
				onclick={selectPersonal}
				class="group flex flex-col rounded-xl border border-border bg-card p-5 text-left shadow-xs transition hover:border-primary/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
			>
				<span
					class="mb-4 inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
				>
					<User class="size-5" aria-hidden="true" />
				</span>
				<span class="flex items-center justify-between gap-2 font-medium">
					個人利用
					<ChevronRight
						class="size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground"
						aria-hidden="true"
					/>
				</span>
				<span class="mt-1 text-sm text-muted-foreground">
					個人でDBMLエディタをご利用いただけます
				</span>
			</button>

			<button
				type="button"
				onclick={selectCorporate}
				class="group flex flex-col rounded-xl border border-border bg-card p-5 text-left shadow-xs transition hover:border-primary/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
			>
				<span
					class="mb-4 inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
				>
					<Building2 class="size-5" aria-hidden="true" />
				</span>
				<span class="flex items-center justify-between gap-2 font-medium">
					法人利用
					<ChevronRight
						class="size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground"
						aria-hidden="true"
					/>
				</span>
				<span class="mt-1 text-sm text-muted-foreground">
					組織でDBMLエディタをご利用いただけます
				</span>
			</button>
		</div>
	{/if}
</AuthShell>
