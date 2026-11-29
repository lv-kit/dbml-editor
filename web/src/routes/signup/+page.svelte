<script lang="ts">
	import { goto } from '$app/navigation';
	import { authClient } from '$lib/auth-client';
	import { handlePseudoButtonKeydown, handlePseudoButtonKeyup } from '$lib/keyboard';
	import { Alert, AlertDescription } from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import { Card, CardContent } from '$lib/components/ui/card';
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

<div class="flex min-h-screen flex-col items-center justify-center bg-gray-50">
	<h1 class="mb-2 text-3xl font-bold text-gray-800">DBML Editor</h1>
	<p class="mb-10 text-gray-500">ご利用形態を選択してください</p>
	{#if !data.emailVerified}
		<Alert variant="warning" class="max-w-md p-4 text-center">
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
		<Alert variant="warning" class="mb-8 max-w-md p-4 text-center">
			<AlertDescription>
				このメールアドレスは組織メンバーとして登録されています。既存メンバーを引き継ぐには、
				<a class="font-semibold underline" href="/login?returnTo=/signup"
					>登録メール宛てのログインリンク</a
				>
				を使ってください。
			</AlertDescription>
		</Alert>
	{:else}
		<div class="flex gap-6">
			<div
				role="button"
				tabindex="0"
				onclick={selectPersonal}
				onkeydown={(e) => handlePseudoButtonKeydown(e, selectPersonal)}
				onkeyup={(e) => handlePseudoButtonKeyup(e, selectPersonal)}
				class="w-64 cursor-pointer rounded-xl text-left focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:outline-none"
			>
				<Card class="h-full border-2 transition hover:border-blue-500 hover:shadow-md">
					<CardContent class="flex flex-col items-center p-8">
						<span class="mb-3 text-4xl">👤</span>
						<span class="mb-2 text-lg font-semibold text-gray-800">個人利用</span>
						<span class="text-center text-sm text-gray-500">
							個人でDBMLエディタを<br />ご利用いただけます
						</span>
					</CardContent>
				</Card>
			</div>

			<div
				role="button"
				tabindex="0"
				onclick={selectCorporate}
				onkeydown={(e) => handlePseudoButtonKeydown(e, selectCorporate)}
				onkeyup={(e) => handlePseudoButtonKeyup(e, selectCorporate)}
				class="w-64 cursor-pointer rounded-xl text-left focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:outline-none"
			>
				<Card class="h-full border-2 transition hover:border-blue-500 hover:shadow-md">
					<CardContent class="flex flex-col items-center p-8">
						<span class="mb-3 text-4xl">🏢</span>
						<span class="mb-2 text-lg font-semibold text-gray-800">法人利用</span>
						<span class="text-center text-sm text-gray-500">
							組織でDBMLエディタを<br />ご利用いただけます
						</span>
					</CardContent>
				</Card>
			</div>
		</div>
	{/if}
</div>
