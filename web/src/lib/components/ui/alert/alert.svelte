<script lang="ts" module>
	import { tv, type VariantProps } from 'tailwind-variants';

	export const alertVariants = tv({
		base: 'relative w-full rounded-lg border px-4 py-3 text-sm [&>svg+div]:translate-y-[-3px] [&>svg]:absolute [&>svg]:left-4 [&>svg]:top-4 [&>svg]:text-foreground [&>svg~*]:pl-7',
		variants: {
			variant: {
				default: 'bg-background text-foreground',
				destructive:
					'border-destructive/30 bg-destructive/8 text-destructive [&>svg]:text-destructive',
				success: 'border-success/30 bg-success/8 text-success [&>svg]:text-success',
				warning: 'border-warning/35 bg-warning/10 text-foreground [&>svg]:text-warning'
			}
		},
		defaultVariants: {
			variant: 'default'
		}
	});

	export type AlertVariant = VariantProps<typeof alertVariants>['variant'];
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '#lib/utils.js';

	let {
		class: className,
		variant = 'default',
		children,
		...restProps
	}: HTMLAttributes<HTMLDivElement> & { variant?: AlertVariant; children?: Snippet } = $props();
</script>

<div class={cn(alertVariants({ variant }), className)} role="alert" {...restProps}>
	{@render children?.()}
</div>
