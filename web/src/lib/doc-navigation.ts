export interface DocPage {
	href: string;
	title: string;
	description: string;
}

export const DOC_PAGES: ReadonlyArray<DocPage> = [
	{
		href: '/doc',
		title: 'ドキュメント',
		description: 'DBML Editor と DBML Studio の使い方をまとめています。'
	},
	{
		href: '/doc/getting-started',
		title: 'はじめ方',
		description: 'ログインしてプロジェクトを作り、DBML を編集して保存するまでの流れです。'
	},
	{
		href: '/doc/dbml-syntax',
		title: 'DBML 記法の基本',
		description: 'テーブル、カラム、リレーションの書き方と、ER 図への反映のされ方です。'
	},
	{
		href: '/doc/studio',
		title: 'DBML Studio の使い方',
		description: 'ログイン不要で、ローカルファイルだけで完結するデスクトップアプリです。'
	},
	{
		href: '/doc/shortcuts',
		title: 'ショートカットと操作',
		description: 'エディタと ER 図で使えるキー操作とマウス操作の一覧です。'
	}
];

function normalizePath(pathname: string): string {
	return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

export function findDocPage(pathname: string): DocPage | undefined {
	const path = normalizePath(pathname);
	return DOC_PAGES.find((page) => page.href === path);
}

export function adjacentDocPages(pathname: string): { previous?: DocPage; next?: DocPage } {
	const path = normalizePath(pathname);
	const index = DOC_PAGES.findIndex((page) => page.href === path);
	if (index === -1) return {};
	return { previous: DOC_PAGES[index - 1], next: DOC_PAGES[index + 1] };
}
