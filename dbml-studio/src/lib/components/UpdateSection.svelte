<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import { messages, type Locale } from '$lib/i18n';
	import { checkForUpdate, formatUpdateMessage, type AvailableUpdate } from '$lib/updater';

	interface Props {
		locale: Locale;
		confirmInstall: () => Promise<boolean>;
		oninstallingchange: (installing: boolean) => void;
	}

	type Phase = 'idle' | 'checking' | 'upToDate' | 'available' | 'installing';

	let { locale, confirmInstall, oninstallingchange }: Props = $props();
	let text = $derived(messages[locale]);
	let phase: Phase = $state('idle');
	let pendingUpdate: AvailableUpdate | null = $state(null);
	let failure: string | null = $state(null);
	let progressPercent: number | null = $state(null);

	$effect(() => {
		oninstallingchange(phase === 'installing');
	});

	function describeError(reason: unknown): string {
		return reason instanceof Error ? reason.message : text.unknownError;
	}

	async function check() {
		phase = 'checking';
		failure = null;
		try {
			pendingUpdate = await checkForUpdate();
			phase = pendingUpdate ? 'available' : 'upToDate';
		} catch (reason) {
			phase = 'idle';
			failure = `${text.updateCheckFailed}: ${describeError(reason)}`;
		}
	}

	async function install() {
		if (!pendingUpdate) return;
		// 再起動は未保存の変更を破棄するため、インストール前に確認する。
		if (!(await confirmInstall())) return;
		phase = 'installing';
		failure = null;
		progressPercent = null;
		try {
			await pendingUpdate.install(({ downloadedBytes, totalBytes }) => {
				progressPercent = totalBytes ? Math.round((downloadedBytes / totalBytes) * 100) : null;
			});
		} catch (reason) {
			phase = 'available';
			failure = `${text.updateInstallFailed}: ${describeError(reason)}`;
		}
	}
</script>

<div class="flex min-h-28 items-center justify-between gap-6 py-5">
	<div class="min-w-0 space-y-1">
		<span class="text-sm font-medium">{text.updates}</span>
		<p class="text-sm text-muted-foreground" aria-live="polite">
			{#if phase === 'checking'}
				{text.checkingForUpdates}
			{:else if phase === 'upToDate'}
				{text.upToDate}
			{:else if phase === 'available' && pendingUpdate}
				{formatUpdateMessage(text.updateAvailable, pendingUpdate.version)}
			{:else if phase === 'installing'}
				{text.installingUpdate}{progressPercent === null ? '' : ` ${progressPercent}%`}
			{/if}
		</p>
		{#if failure}
			<p role="alert" class="text-sm text-destructive">{failure}</p>
		{/if}
	</div>
	{#if phase === 'available' || (phase === 'installing' && pendingUpdate)}
		<Button onclick={install} disabled={phase === 'installing'}>{text.installUpdate}</Button>
	{:else}
		<Button variant="outline" onclick={check} disabled={phase === 'checking'}>
			{text.checkForUpdates}
		</Button>
	{/if}
</div>
