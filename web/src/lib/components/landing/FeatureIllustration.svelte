<script lang="ts" module>
	export type FeatureIllustrationKind = 'sync' | 'editor' | 'organization' | 'local-file';
</script>

<script lang="ts">
	let { kind }: { kind: FeatureIllustrationKind } = $props();
</script>

<svg viewBox="0 0 240 144" class="h-full w-full" fill="none" aria-hidden="true">
	{#if kind === 'sync'}
		<rect x="12" y="18" width="92" height="108" rx="6" class="fill-card stroke-border" />
		<rect x="22" y="30" width="30" height="5" rx="2.5" class="fill-syntax-keyword" />
		<rect x="56" y="30" width="22" height="5" rx="2.5" class="fill-syntax-type" />
		<rect x="30" y="44" width="14" height="5" rx="2.5" class="fill-muted-foreground/40" />
		<rect x="48" y="44" width="26" height="5" rx="2.5" class="fill-syntax-type" />
		<rect x="30" y="58" width="14" height="5" rx="2.5" class="fill-muted-foreground/40" />
		<rect x="48" y="58" width="36" height="5" rx="2.5" class="fill-syntax-type" />
		<rect x="22" y="78" width="30" height="5" rx="2.5" class="fill-syntax-keyword" />
		<rect x="56" y="78" width="22" height="5" rx="2.5" class="fill-syntax-type" />
		<rect x="30" y="92" width="14" height="5" rx="2.5" class="fill-muted-foreground/40" />
		<rect x="48" y="92" width="30" height="5" rx="2.5" class="fill-syntax-type" />
		<rect x="22" y="110" width="58" height="5" rx="2.5" class="fill-syntax-comment" />
		<g class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
			<path d="M112 60h16m-4-4 4 4-4 4" />
			<path d="M128 84h-16m4-4-4 4 4 4" />
		</g>
		<g class="fill-card stroke-border">
			<rect x="136" y="18" width="92" height="46" rx="6" />
			<rect x="136" y="80" width="92" height="46" rx="6" />
		</g>
		<rect x="136" y="18" width="92" height="14" rx="6" class="fill-accent" />
		<rect x="136" y="80" width="92" height="14" rx="6" class="fill-accent" />
		<g class="fill-muted-foreground/40">
			<rect x="144" y="40" width="22" height="4" rx="2" />
			<rect x="144" y="50" width="34" height="4" rx="2" />
			<rect x="144" y="102" width="22" height="4" rx="2" />
			<rect x="144" y="112" width="40" height="4" rx="2" />
		</g>
	{:else if kind === 'editor'}
		<rect x="12" y="12" width="216" height="120" rx="8" class="fill-card stroke-border" />
		<rect x="12" y="12" width="28" height="120" rx="8" class="fill-muted" />
		<g class="fill-muted-foreground/50">
			<rect x="22" y="28" width="8" height="4" rx="2" />
			<rect x="22" y="46" width="8" height="4" rx="2" />
			<rect x="22" y="64" width="8" height="4" rx="2" />
			<rect x="22" y="82" width="8" height="4" rx="2" />
			<rect x="22" y="100" width="8" height="4" rx="2" />
		</g>
		<rect x="40" y="58" width="188" height="16" class="fill-accent" />
		<rect x="40" y="58" width="2" height="16" class="fill-primary" />
		<rect x="52" y="26" width="34" height="6" rx="3" class="fill-syntax-keyword" />
		<rect x="90" y="26" width="30" height="6" rx="3" class="fill-syntax-type" />
		<rect x="64" y="44" width="16" height="6" rx="3" class="fill-muted-foreground/40" />
		<rect x="84" y="44" width="40" height="6" rx="3" class="fill-syntax-type" />
		<rect x="132" y="44" width="28" height="6" rx="3" class="fill-syntax-string" />
		<rect x="64" y="63" width="16" height="6" rx="3" class="fill-muted-foreground/40" />
		<rect x="84" y="63" width="52" height="6" rx="3" class="fill-syntax-type" />
		<rect x="144" y="63" width="20" height="6" rx="3" class="fill-syntax-number" />
		<rect x="64" y="81" width="16" height="6" rx="3" class="fill-muted-foreground/40" />
		<rect x="84" y="81" width="44" height="6" rx="3" class="fill-syntax-type" />
		<rect x="52" y="99" width="70" height="6" rx="3" class="fill-syntax-comment" />
		<g class="stroke-muted-foreground/60" stroke-width="1.5" stroke-linecap="round">
			<circle cx="190" cy="34" r="6" />
			<path d="m195 39 5 5" />
		</g>
		<rect x="40" y="112" width="188" height="20" class="fill-success/15" />
		<circle cx="52" cy="122" r="3" class="fill-success" />
		<rect x="62" y="120" width="48" height="4" rx="2" class="fill-success/60" />
	{:else if kind === 'organization'}
		<g class="stroke-border" stroke-width="1.5" stroke-dasharray="3 3">
			<path d="M52 56v14a8 8 0 0 0 8 8h48" />
			<path d="M120 56v22" />
			<path d="M188 56v14a8 8 0 0 1-8 8h-48" />
		</g>
		{#each [52, 120, 188] as cx (cx)}
			<circle {cx} cy="36" r="20" class="fill-accent stroke-border" />
			<circle {cx} cy="31" r="6" class="fill-accent-foreground/70" />
			<path d="M{cx - 11} 49a11 9 0 0 1 22 0" class="fill-accent-foreground/70" />
		{/each}
		<g class="fill-card stroke-border">
			<rect x="32" y="60" width="40" height="15" rx="7.5" />
			<rect x="100" y="60" width="40" height="15" rx="7.5" />
			<rect x="164" y="60" width="48" height="15" rx="7.5" />
		</g>
		<g class="fill-muted-foreground font-mono" font-size="9" text-anchor="middle">
			<text x="52" y="71">owner</text>
			<text x="120" y="71">admin</text>
			<text x="188" y="71">member</text>
		</g>
		<rect x="76" y="90" width="88" height="40" rx="6" class="fill-card stroke-primary" />
		<rect x="76" y="90" width="88" height="12" rx="6" class="fill-primary/15" />
		<rect x="86" y="110" width="40" height="4" rx="2" class="fill-muted-foreground/40" />
		<rect x="86" y="119" width="58" height="4" rx="2" class="fill-muted-foreground/40" />
	{:else}
		<g class="fill-card stroke-border">
			<path d="M28 20h44l16 16v82a4 4 0 0 1-4 4H28a4 4 0 0 1-4-4V24a4 4 0 0 1 4-4Z" />
		</g>
		<path d="M72 20v12a4 4 0 0 0 4 4h12" class="stroke-border" />
		<rect x="34" y="54" width="46" height="5" rx="2.5" class="fill-syntax-keyword" />
		<rect x="34" y="66" width="30" height="5" rx="2.5" class="fill-syntax-type" />
		<rect x="34" y="78" width="38" height="5" rx="2.5" class="fill-syntax-type" />
		<text x="34" y="108" class="fill-primary font-mono" font-size="10" font-weight="600">
			.dbml
		</text>
		<g class="stroke-primary" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
			<path d="M104 58h30m-5-5 5 5-5 5" />
			<path d="M134 84h-30m5-5-5 5 5 5" />
		</g>
		<rect x="146" y="38" width="82" height="68" rx="8" class="fill-card stroke-border" />
		<path d="M158 52h20l6 6h32v8h-58Z" class="fill-accent" />
		<rect x="160" y="74" width="54" height="5" rx="2.5" class="fill-muted-foreground/30" />
		<rect x="160" y="84" width="36" height="5" rx="2.5" class="fill-muted-foreground/30" />
	{/if}
</svg>
