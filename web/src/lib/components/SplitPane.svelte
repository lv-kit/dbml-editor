<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		DEFAULT_SPLIT_RATIO,
		MAX_SPLIT_RATIO,
		MIN_SPLIT_RATIO,
		SPLIT_RATIO_KEYBOARD_STEP,
		splitRatioFromPointer,
		stepSplitRatio
	} from '#lib/editor-layout.js';

	interface Props {
		ratio: number;
		onratiochange: (ratio: number) => void;
		separatorLabel: string;
		/** Which pane is shown on narrow screens, where only one pane fits. */
		mobilePane: 'start' | 'end';
		start: Snippet;
		end: Snippet;
	}

	let { ratio, onratiochange, separatorLabel, mobilePane, start, end }: Props = $props();

	let containerElement: HTMLDivElement | undefined = $state();
	let isDragging = $state(false);

	function updateFromPointer(event: PointerEvent) {
		if (!containerElement) return;
		const bounds = containerElement.getBoundingClientRect();
		onratiochange(splitRatioFromPointer(event.clientX, { left: bounds.left, width: bounds.width }));
	}

	function startDrag(event: PointerEvent) {
		if (event.button !== 0) return;
		event.preventDefault();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		isDragging = true;
	}

	function drag(event: PointerEvent) {
		if (isDragging) updateFromPointer(event);
	}

	function stopDrag(event: PointerEvent) {
		if (!isDragging) return;
		isDragging = false;
		const separator = event.currentTarget as HTMLElement;
		if (separator.hasPointerCapture(event.pointerId)) {
			separator.releasePointerCapture(event.pointerId);
		}
	}

	function moveWithKeyboard(event: KeyboardEvent) {
		const nextRatio =
			event.key === 'ArrowLeft'
				? stepSplitRatio(ratio, -SPLIT_RATIO_KEYBOARD_STEP)
				: event.key === 'ArrowRight'
					? stepSplitRatio(ratio, SPLIT_RATIO_KEYBOARD_STEP)
					: event.key === 'Home'
						? MIN_SPLIT_RATIO
						: event.key === 'End'
							? MAX_SPLIT_RATIO
							: null;
		if (nextRatio === null) return;
		event.preventDefault();
		onratiochange(nextRatio);
	}
</script>

<div
	bind:this={containerElement}
	class="flex min-h-0 flex-1 overflow-hidden {isDragging ? 'cursor-col-resize select-none' : ''}"
	style="--split-ratio: {ratio * 100}%"
>
	<section
		class="h-full w-full min-w-0 md:block md:w-(--split-ratio) md:flex-none {mobilePane === 'start'
			? ''
			: 'hidden'}"
	>
		{@render start()}
	</section>

	<!-- A focusable separator is the ARIA window-splitter pattern; Svelte does not model it as interactive. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		role="separator"
		tabindex="0"
		aria-orientation="vertical"
		aria-label={separatorLabel}
		aria-valuenow={Math.round(ratio * 100)}
		aria-valuemin={MIN_SPLIT_RATIO * 100}
		aria-valuemax={MAX_SPLIT_RATIO * 100}
		class="group relative hidden w-px shrink-0 cursor-col-resize bg-border outline-none md:block"
		onpointerdown={startDrag}
		onpointermove={drag}
		onpointerup={stopDrag}
		onpointercancel={stopDrag}
		onkeydown={moveWithKeyboard}
		ondblclick={() => onratiochange(DEFAULT_SPLIT_RATIO)}
	>
		<span
			class="absolute inset-y-0 -right-1.5 -left-1.5 z-10 transition-colors group-hover:bg-primary/15 group-focus-visible:bg-primary/25 {isDragging
				? 'bg-primary/25'
				: ''}"
			aria-hidden="true"
		></span>
		<span
			class="absolute inset-y-0 left-0 w-px transition-colors group-hover:bg-primary group-focus-visible:bg-primary {isDragging
				? 'bg-primary'
				: ''}"
			aria-hidden="true"
		></span>
	</div>

	<section class="h-full w-full min-w-0 md:block md:flex-1 {mobilePane === 'end' ? '' : 'hidden'}">
		{@render end()}
	</section>
</div>
