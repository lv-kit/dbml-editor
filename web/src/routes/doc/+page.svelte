<script lang="ts">
	import DocArticle from '#lib/components/doc/DocArticle.svelte';
	import { DOC_PAGES } from '#lib/doc-navigation.js';

	const guides = DOC_PAGES.slice(1);
</script>

<DocArticle>
	<p>
		DBML Editor は、DBML（Database Markup Language）をテキストと ER
		図の両方で編集するツールです。同じエディタを、ブラウザで使う Web アプリ（DBML
		Editor）と、ローカルファイルだけで使うデスクトップアプリ（DBML Studio）の 2 形態で提供します。
	</p>

	<h2>どちらを使うか</h2>
	<ul>
		<li>
			<strong>DBML Editor（Web）</strong>: ログインして使います。プロジェクトとして DB
			に保存できます。組織の作成とメンバーの招待にも対応します。手元の
			<code>.dbml</code> ファイルの読み込み、上書き、ダウンロードにも対応します。
		</li>
		<li>
			<strong>DBML Studio（デスクトップ）</strong>: ログインもサーバーも不要です。<code>.dbml</code> ファイルをネイティブのダイアログで開いて保存します。
		</li>
	</ul>

	<h2>ガイド</h2>
	<ul class="!list-none !pl-0">
		{#each guides as guide (guide.href)}
			<li>
				<a
					href={guide.href}
					class="block rounded-lg border border-border p-4 !no-underline transition-colors hover:bg-accent"
				>
					<span class="block font-medium text-foreground">{guide.title}</span>
					<span class="mt-1 block text-sm leading-6 text-muted-foreground">
						{guide.description}
					</span>
				</a>
			</li>
		{/each}
	</ul>
</DocArticle>
