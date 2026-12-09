<script lang="ts">
	import { ArrowRight, Check } from '@lucide/svelte';
	import AppLogo from '#lib/components/AppLogo.svelte';
	import DesktopAppPreview from '#lib/components/landing/DesktopAppPreview.svelte';
	import FeatureIllustration, {
		type FeatureIllustrationKind
	} from '#lib/components/landing/FeatureIllustration.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { buttonVariants } from '#lib/components/ui/button/index.js';

	const features = [
		{
			kind: 'sync' as FeatureIllustrationKind,
			title: 'テキストと ER 図を双方向に編集',
			description:
				'DBML を書けば ER 図に反映され、図でテーブルを動かしたりリレーションを引いたりすると DBML が書き換わります。'
		},
		{
			kind: 'editor' as FeatureIllustrationKind,
			title: '書きやすい DBML エディタ',
			description:
				'行番号、折りたたみ、検索、補完、履歴に対応。パースエラー中も直前の正しい図を保ちます。'
		},
		{
			kind: 'organization' as FeatureIllustrationKind,
			title: '組織とメンバーを管理',
			description:
				'組織を作ってメンバーを招待し、ロールごとの権限を設定できます。プロジェクトは作成した本人が管理します。'
		},
		{
			kind: 'local-file' as FeatureIllustrationKind,
			title: 'ローカルファイルとも往復',
			description: '手元の .dbml を開いて編集し、そのまま上書きやダウンロードができます。'
		}
	];

	const desktopHighlights = [
		'ログインもサーバーも不要。端末の中だけで完結します',
		'ネイティブのダイアログで .dbml を開く・保存・名前を付けて保存',
		'ライト・ダーク・システム追従のテーマ、日本語・英語・スペイン語の UI',
		'DBML の妥当性を常に検証し、エラーを画面上で知らせます'
	];

	const steps = [
		{
			title: 'ログイン',
			description: 'ソーシャルアカウント、またはメールのリンクで始められます。'
		},
		{
			title: 'プロジェクトを作成',
			description: '新規作成するか、既存の .dbml ファイルを開きます。'
		},
		{ title: '編集して保存', description: 'コードと ER 図を行き来しながら設計し、保存します。' }
	];

	const heroCode = `Table users {
  id integer [pk]
  email varchar [unique]
}

Table posts {
  id integer [pk]
  user_id integer
  title varchar
}

Ref: posts.user_id > users.id`;
</script>

<svelte:head>
	<title>DBML Editor | DBML をテキストと ER 図で編集</title>
	<meta
		name="description"
		content="DBML をコードと ER 図の両方で編集できるツール。組織を作ってメンバーを招待できます。"
	/>
</svelte:head>

<div class="min-h-screen bg-background text-foreground">
	<header class="border-b border-border">
		<div class="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
			<span class="flex items-center gap-2 text-sm font-semibold">
				<AppLogo />
				DBML Editor
			</span>
			<div class="flex items-center gap-2">
				<ThemeToggle />
				<a href="/login" class={buttonVariants({ variant: 'ghost', size: 'sm' })}>ログイン</a>
				<a href="/login" class={buttonVariants({ size: 'sm' })}>はじめる</a>
			</div>
		</div>
	</header>

	<main>
		<section
			class="mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-2 lg:items-center"
		>
			<div>
				<h1
					class="text-3xl leading-[1.4] font-semibold tracking-tight text-balance sm:text-4xl sm:leading-[1.35] lg:text-5xl"
				>
					DBML を、コードと <span class="whitespace-nowrap">ER 図で</span>
					<span class="whitespace-nowrap"><span class="text-primary">同時に</span>設計する</span>
				</h1>
				<p class="mt-6 max-w-xl text-base leading-8 text-muted-foreground">
					テキストで書いた DBML がそのまま ER 図になり、図の操作も DBML
					に戻ります。個人でも組織でも、スキーマ設計をひとつの場所にまとめられます。
				</p>
				<div class="mt-8 flex flex-wrap items-center gap-3">
					<a href="/login" class={buttonVariants({ size: 'lg' })}>
						はじめる
						<ArrowRight />
					</a>
					<a href="#features" class={buttonVariants({ variant: 'outline', size: 'lg' })}>
						特徴を見る
					</a>
				</div>
			</div>

			<div
				class="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
				role="img"
				aria-label="DBML のコードと、そこから描画される users と posts の ER 図のプレビュー"
			>
				<div class="grid sm:grid-cols-2">
					<pre
						class="overflow-x-auto border-b border-border bg-muted/40 p-4 font-mono text-xs leading-relaxed sm:border-r sm:border-b-0"><code
							>{heroCode}</code
						></pre>
					<svg viewBox="0 0 260 200" class="h-full w-full p-4" aria-hidden="true">
						<g class="fill-card stroke-border" stroke-width="1">
							<rect x="12" y="16" width="100" height="64" rx="6" />
							<rect x="148" y="104" width="100" height="80" rx="6" />
						</g>
						<g class="fill-accent">
							<rect x="12" y="16" width="100" height="20" rx="6" />
							<rect x="148" y="104" width="100" height="20" rx="6" />
						</g>
						<g class="fill-foreground font-mono" font-size="9">
							<text x="22" y="30" font-weight="600">users</text>
							<text x="22" y="52">id</text>
							<text x="22" y="68">email</text>
							<text x="158" y="118" font-weight="600">posts</text>
							<text x="158" y="140">id</text>
							<text x="158" y="156">user_id</text>
							<text x="158" y="172">title</text>
						</g>
						<path
							d="M112 60 H130 V148 H148"
							class="stroke-primary"
							fill="none"
							stroke-width="1.5"
						/>
					</svg>
				</div>
			</div>
		</section>

		<section id="features" class="border-t border-border bg-muted/30">
			<div class="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-20">
				<h2 class="text-2xl font-semibold tracking-tight">特徴</h2>
				<p class="mt-2 text-sm text-muted-foreground">設計に集中するための機能を揃えています。</p>
				<ul class="mt-10 grid gap-4 sm:grid-cols-2">
					{#each features as feature (feature.title)}
						<li class="overflow-hidden rounded-xl border border-border bg-card">
							<div class="h-52 border-b border-border bg-muted/40 p-5">
								<FeatureIllustration kind={feature.kind} />
							</div>
							<div class="p-5">
								<h3 class="text-base font-semibold">{feature.title}</h3>
								<p class="mt-2 text-sm leading-7 text-muted-foreground">{feature.description}</p>
							</div>
						</li>
					{/each}
				</ul>
			</div>
		</section>

		<section id="local" class="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-20">
			<div class="grid gap-10 lg:grid-cols-2 lg:items-center">
				<div>
					<p class="font-mono text-xs text-muted-foreground">DBML Studio</p>
					<h2 class="mt-2 text-2xl font-semibold tracking-tight">ローカルだけでも使えます</h2>
					<p class="mt-3 text-sm leading-7 text-muted-foreground">
						デスクトップアプリの DBML Studio は、同じエディタと ER
						図をアカウントなしで使えます。ファイルは手元の端末にだけ置かれます。
					</p>
					<ul class="mt-6 space-y-3">
						{#each desktopHighlights as highlight (highlight)}
							<li class="flex gap-3 text-sm leading-7">
								<Check class="mt-1.5 size-4 shrink-0 text-success" aria-hidden="true" />
								{highlight}
							</li>
						{/each}
					</ul>
					<a href="/doc/studio" class="{buttonVariants({ variant: 'outline' })} mt-6">
						DBML Studio の使い方
						<ArrowRight aria-hidden="true" />
					</a>
				</div>
				<div class="rounded-xl border border-border bg-muted/40 p-4 sm:p-6">
					<DesktopAppPreview />
				</div>
			</div>
		</section>

		<section class="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-20">
			<h2 class="text-2xl font-semibold tracking-tight">使い方</h2>
			<ol class="mt-10 grid gap-4 md:grid-cols-3">
				{#each steps as step, index (step.title)}
					<li class="rounded-xl border border-border p-5">
						<span class="font-mono text-xs text-muted-foreground">STEP {index + 1}</span>
						<h3 class="mt-2 text-base font-semibold">{step.title}</h3>
						<p class="mt-2 text-sm leading-7 text-muted-foreground">{step.description}</p>
					</li>
				{/each}
			</ol>
		</section>

		<section class="border-t border-border">
			<div class="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6 md:py-20">
				<h2 class="text-2xl font-semibold tracking-tight">DBML の設計を、今日から</h2>
				<p class="mt-2 text-sm text-muted-foreground">ログインしてすぐにプロジェクトを作れます。</p>
				<a href="/login" class="{buttonVariants({ size: 'lg' })} mt-8">
					ログインしてはじめる
					<ArrowRight />
				</a>
			</div>
		</section>
	</main>

	<footer class="border-t border-border">
		<div
			class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-6 text-xs text-muted-foreground sm:px-6"
		>
			<span class="flex items-center gap-2">
				<AppLogo class="size-5" />
				DBML Editor
			</span>
			<a href="/login" class="hover:text-foreground">ログイン</a>
		</div>
	</footer>
</div>
