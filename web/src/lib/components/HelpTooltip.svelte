<script lang="ts">
	import { CircleHelp } from '@lucide/svelte';
	let isOpen = $state(false);
	let rootElement: HTMLDivElement | undefined = $state();
	let triggerElement: HTMLButtonElement | undefined = $state();
	const panelId = 'editor-help-panel';

	const shortcuts = [
		{ label: '保存', keys: 'Cmd/Ctrl + S' },
		{ label: 'テーブル移動', keys: 'ヘッダーを左クリック + ドラッグ' },
		{ label: 'カラム接続', keys: 'カラム行を左クリック + 別カラムへドラッグ' },
		{ label: 'キャンバス移動', keys: '中クリック or Shift + 左クリック + ドラッグ' },
		{ label: 'ズーム', keys: 'Ctrl/Cmd + スクロール' }
	];

	$effect(() => {
		if (!isOpen) return;
		const closeOnOutsidePointer = (event: PointerEvent) => {
			if (rootElement && !rootElement.contains(event.target as Node)) isOpen = false;
		};
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			isOpen = false;
			triggerElement?.focus();
		};
		window.addEventListener('pointerdown', closeOnOutsidePointer, true);
		window.addEventListener('keydown', closeOnEscape);
		return () => {
			window.removeEventListener('pointerdown', closeOnOutsidePointer, true);
			window.removeEventListener('keydown', closeOnEscape);
		};
	});
</script>

<div class="relative" bind:this={rootElement}>
	<button
		bind:this={triggerElement}
		type="button"
		class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-expanded:bg-accent aria-expanded:text-accent-foreground"
		aria-label="ヘルプ"
		title="ヘルプ"
		aria-expanded={isOpen}
		aria-controls={isOpen ? panelId : undefined}
		onclick={() => (isOpen = !isOpen)}
	>
		<CircleHelp class="size-4" />
	</button>

	{#if isOpen}
		<div
			id={panelId}
			role="region"
			aria-label="操作ガイド"
			class="absolute top-full right-0 z-50 mt-2 w-80 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
		>
			<h3 class="px-3 pt-2.5 pb-2 text-xs font-medium text-muted-foreground">操作ガイド</h3>
			<dl class="text-sm">
				{#each shortcuts as shortcut (shortcut.label)}
					<div class="flex items-baseline justify-between gap-4 rounded-md px-3 py-2">
						<dt class="shrink-0 font-medium">{shortcut.label}</dt>
						<dd class="text-right text-xs text-muted-foreground">{shortcut.keys}</dd>
					</div>
				{/each}
			</dl>
		</div>
	{/if}
</div>
