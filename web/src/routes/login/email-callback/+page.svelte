<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import {
		Card,
		CardContent,
		CardDescription,
		CardHeader,
		CardTitle
	} from '$lib/components/ui/card';
	import { Alert, AlertDescription } from '$lib/components/ui/alert';
	import { authClient } from '$lib/auth-client';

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

<div class="flex min-h-screen items-center justify-center bg-gray-50 p-4">
	<div class="w-full max-w-md">
		<Card>
			<CardHeader>
				<CardTitle
					>{data.linked ? 'ログイン方法を連携しました' : 'メールアドレスを確認しました'}</CardTitle
				>
				<CardDescription>
					{data.linked
						? '今後は連携した方法でもログインできます。'
						: '登録メールアドレスの所有を確認しました。'}
				</CardDescription>
			</CardHeader>
			<CardContent class="space-y-4">
				{#if errorMessage}
					<Alert variant="destructive"><AlertDescription>{errorMessage}</AlertDescription></Alert>
				{/if}
				{#if !data.linked && (googleReady || microsoftReady)}
					<p class="text-sm text-gray-600">
						GoogleまたはMicrosoftを追加する場合は、ここから明示的に連携してください。
					</p>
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
				{/if}
				<a
					class="block text-center text-sm font-medium text-blue-700 underline"
					href={data.returnTo}
				>
					{data.linked ? '続行' : 'アプリへ続行'}
				</a>
			</CardContent>
		</Card>
	</div>
</div>
