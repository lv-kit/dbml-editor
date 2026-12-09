<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Card, CardContent } from '#lib/components/ui/card/index.js';
	import { Alert, AlertDescription } from '#lib/components/ui/alert/index.js';
	import { authClient } from '#lib/auth-client.js';
	import AuthShell from '#lib/components/AuthShell.svelte';
	import { CircleCheck } from '@lucide/svelte';

	let { data } = $props();
	let errorMessage = $state('');
	let loading = $state(false);

	const googleReady = $derived(
		data.providers.some((provider) => provider.id === 'google' && provider.ready)
	);
	const microsoftReady = $derived(
		data.providers.some((provider) => provider.id === 'microsoft' && provider.ready)
	);

	async function linkProvider(provider: 'google' | 'microsoft') {
		loading = true;
		errorMessage = '';
		try {
			const callbackURL = new URL('/login/email-callback', window.location.origin);
			callbackURL.searchParams.set('returnTo', data.returnTo);
			callbackURL.searchParams.set('linked', '1');
			const result = await authClient.linkSocial({
				provider,
				callbackURL: callbackURL.toString(),
				errorCallbackURL: '/login?error=link'
			});
			if (result.error) throw new Error('link_failed');
		} catch {
			errorMessage = 'ログイン方法を連携できませんでした。時間をおいて再度お試しください。';
			loading = false;
		}
	}
</script>

<svelte:head>
	<title>メール確認完了 | DBML Editor</title>
</svelte:head>

<AuthShell
	title={data.linked ? 'ログイン方法を連携しました' : 'メールアドレスを確認しました'}
	description={data.linked
		? '今後は連携した方法でもログインできます。'
		: '登録メールアドレスの所有を確認しました。'}
>
	<Card>
		<CardContent class="space-y-4 p-6">
			<div class="flex justify-center">
				<span
					class="inline-flex size-10 items-center justify-center rounded-full bg-success/10 text-success"
				>
					<CircleCheck class="size-5" aria-hidden="true" />
				</span>
			</div>
			{#if errorMessage}
				<Alert variant="destructive"><AlertDescription>{errorMessage}</AlertDescription></Alert>
			{/if}
			{#if !data.linked && (googleReady || microsoftReady)}
				<p class="text-sm text-muted-foreground">
					GoogleまたはMicrosoftを追加する場合は、ここから明示的に連携してください。
				</p>
				<div class="space-y-2">
					{#if googleReady}
						<Button
							class="w-full"
							variant="outline"
							disabled={loading}
							onclick={() => linkProvider('google')}
						>
							Googleを連携
						</Button>
					{/if}
					{#if microsoftReady}
						<Button
							class="w-full"
							variant="outline"
							disabled={loading}
							onclick={() => linkProvider('microsoft')}
						>
							Microsoftを連携
						</Button>
					{/if}
				</div>
			{/if}
			<Button href={data.returnTo} class="w-full">
				{data.linked ? '続行' : 'アプリへ続行'}
			</Button>
		</CardContent>
	</Card>
</AuthShell>
