<script lang="ts">
	import DocArticle from '$lib/components/doc/DocArticle.svelte';
	import DocCode from '$lib/components/doc/DocCode.svelte';

	const basicSample = `Table users {
  id integer [primary key]
  email varchar [not null, unique]
  created_at timestamp
}

Table posts {
  id integer [primary key]
  user_id integer
  title varchar
}

Ref: posts.user_id > users.id`;

	const noteSample = `Table users {
  id integer [primary key]
  email varchar [note: 'ログインに使うメールアドレス']
}`;

	const inlineRefSample = `Table posts {
  id integer [primary key]
  user_id integer [ref: > users.id]
}`;
</script>

<DocArticle>
	<p>
		DBML
		はテーブルやリレーションをテキストで記述する言語です。このエディタでは、書いた内容がそのまま ER
		図になります。ここでは、よく使う書き方だけを紹介します。
	</p>

	<h2>テーブルとカラム</h2>
	<p>
		<code>Table</code> にテーブル名を付け、波括弧の中にカラムを 1 行ずつ「名前 型 [設定]」の形で並べます。
	</p>
	<DocCode code={basicSample} label="テーブルとリレーションの記述例" />
	<p>角括弧の中には、カンマ区切りで設定を書きます。</p>
	<ul>
		<li>
			<code>primary key</code>（または <code>pk</code>）: 主キー。図では主キーのアイコンが付きます。
		</li>
		<li><code>not null</code>: NULL を許可しない。</li>
		<li><code>unique</code>: 値の重複を許可しない。</li>
	</ul>

	<h2>リレーション</h2>
	<p>
		<code>Ref:</code> の後に「テーブル.カラム」を 2 つ、関係を表す記号でつなぎます。図ではテーブル間に線が引かれます。
	</p>
	<ul>
		<li><code>&gt;</code>: 多対一（左のカラムが多、右が一）</li>
		<li><code>&lt;</code>: 一対多</li>
		<li><code>-</code>: 一対一</li>
	</ul>
	<p>カラムの設定として、その行の中に書くこともできます。</p>
	<DocCode code={inlineRefSample} label="カラム内でのリレーション記述例" />
	<p>
		ER 図でカラムからカラムへドラッグしても、テキストの末尾に <code>Ref:</code> の行が追加されます。
	</p>

	<h2>メモ</h2>
	<p>
		<code>note</code> を付けたカラムは、図の上にマウスを載せるとメモがツールチップで表示されます。
	</p>
	<DocCode code={noteSample} label="カラムのメモの記述例" />

	<h2>書き間違えたとき</h2>
	<p>
		文法に誤りがあるあいだは、図は直前の正しい状態のまま表示され、右上に警告が出ます。誤りを直すと、図が最新の内容に更新されます。
	</p>
</DocArticle>
