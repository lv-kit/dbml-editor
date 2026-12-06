<script lang="ts">
	import DocArticle from '$lib/components/doc/DocArticle.svelte';
</script>

<DocArticle>
	<p>
		エディタと ER 図の操作は、DBML Editor と DBML Studio
		で共通です。画面のヘルプボタンからも、同じ一覧を確認できます。
	</p>

	<h2>保存</h2>
	<ul>
		<li>
			<kbd>Ctrl</kbd> + <kbd>S</kbd>（macOS は <kbd>⌘</kbd> + <kbd>S</kbd>）:
			未保存の変更があるとき保存します。ブラウザの「ページを保存」は動きません。
		</li>
	</ul>

	<h2>ER 図の操作</h2>
	<div class="overflow-x-auto rounded-lg border border-border">
		<table class="w-full text-left text-sm leading-6">
			<thead class="bg-muted/60 text-muted-foreground">
				<tr>
					<th scope="col" class="px-4 py-2.5 font-medium">操作</th>
					<th scope="col" class="px-4 py-2.5 font-medium">入力</th>
				</tr>
			</thead>
			<tbody class="divide-y divide-border">
				<tr>
					<th scope="row" class="px-4 py-3 font-medium whitespace-nowrap">テーブルの移動</th>
					<td class="px-4 py-3">テーブルのヘッダーを左クリックしながらドラッグ</td>
				</tr>
				<tr>
					<th scope="row" class="px-4 py-3 font-medium whitespace-nowrap">リレーションの作成</th>
					<td class="px-4 py-3">カラムの行を左クリックしながら、別のカラムへドラッグ</td>
				</tr>
				<tr>
					<th scope="row" class="px-4 py-3 font-medium whitespace-nowrap">キャンバスの移動</th>
					<td class="px-4 py-3">
						中クリックでドラッグ、<kbd>Shift</kbd> を押しながら左クリックでドラッグ、またはホイールでスクロール
					</td>
				</tr>
				<tr>
					<th scope="row" class="px-4 py-3 font-medium whitespace-nowrap">ズーム</th>
					<td class="px-4 py-3">
						<kbd>Ctrl</kbd> / <kbd>⌘</kbd> を押しながらホイール、または右下のズーム操作
					</td>
				</tr>
				<tr>
					<th scope="row" class="px-4 py-3 font-medium whitespace-nowrap">選択</th>
					<td class="px-4 py-3">テーブルのヘッダー、カラムの行、リレーションの線を左クリック</td>
				</tr>
				<tr>
					<th scope="row" class="px-4 py-3 font-medium whitespace-nowrap">選択の解除</th>
					<td class="px-4 py-3">空白部分を左クリック、または <kbd>Esc</kbd></td>
				</tr>
				<tr>
					<th scope="row" class="px-4 py-3 font-medium whitespace-nowrap">削除</th>
					<td class="px-4 py-3">選択した状態で <kbd>Delete</kbd> または <kbd>Backspace</kbd></td>
				</tr>
			</tbody>
		</table>
	</div>
	<p>
		選択した要素を削除すると、対応する DBML
		のテキストも書き換わります。テーブルを削除すると、そのテーブルを参照するリレーションの行も一緒に消えます。
	</p>
	<p>
		テーブルを動かして変えた位置は画面上だけの情報で、DBML
		には保存されません。再読み込みすると既定の並びに戻ります。
	</p>

	<h2>エディタと画面の分割</h2>
	<ul>
		<li>
			コードエディタと ER
			図の境界線をドラッグすると、エディタの幅を変えられます。境界線にフォーカスして <kbd>←</kbd> /
			<kbd>→</kbd> でも調整でき、ダブルクリックで半分ずつに戻ります。
		</li>
		<li>幅が狭い画面では分割せず、「コード」と「図」を切り替えて表示します。</li>
		<li>
			コードエディタは、行番号、折りたたみ、検索、補完、履歴（元に戻す・やり直し）に対応しています。
		</li>
	</ul>
</DocArticle>
