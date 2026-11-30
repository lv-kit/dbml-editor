<script lang="ts">
	interface Props {
		state: 'saved' | 'unsaved' | 'saving';
		hasError?: boolean;
		labels?: { saved: string; unsaved: string; saving: string };
		errorLabel: string;
	}

	let {
		state,
		hasError = false,
		labels = { saved: '保存済み', unsaved: '未保存', saving: '保存中…' },
		errorLabel
	}: Props = $props();

	const dotClass = {
		saved: 'bg-success',
		unsaved: 'bg-warning',
		saving: 'bg-muted-foreground animate-pulse'
	} as const;
</script>

<div class="flex shrink-0 items-center gap-2 text-xs" aria-live="polite">
	<span
		class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-muted-foreground"
		data-testid="save-status"
		data-state={state}
	>
		<span class="size-1.5 rounded-full {dotClass[state]}" aria-hidden="true"></span>
		<span class="max-sm:sr-only {state === 'unsaved' ? 'text-foreground' : ''}"
			>{labels[state]}</span
		>
	</span>
	{#if hasError}
		<span
			class="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 font-medium text-destructive"
		>
			{errorLabel}
		</span>
	{/if}
</div>
