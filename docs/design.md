# デザインシステム（両アプリ共通）

`web/` と `dbml-studio/` の UI に共通するデザイン上の決定。方向性は「洗練された開発ツール」: ニュートラルな基調に1色のアクセント、細い境界線、控えめな影で、静かで密度のある画面にする。

## トークン

色・フォント・角丸は `src/routes/layout.css` の `@theme`（ライト）と `.dark`（ダーク）で定義する。両アプリの `layout.css` は同一内容を保つ。`@theme inline` は使わない（`.dark` での上書きが Tailwind のユーティリティに反映されなくなるため）。

| 役割         | トークン                                                                                | 用途                                                                               |
| ------------ | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 面           | `background` / `card` / `popover` / `muted` / `secondary`                               | 画面背景 / カード・エディタ面 / メニュー・ポップオーバー / 補助面 / 現在位置の強調 |
| 文字         | `foreground` / `muted-foreground`                                                       | 本文 / 補足・メタ情報                                                              |
| アクセント   | `primary`（インディゴ系） / `accent`                                                    | 主ボタン・選択・フォーカス / ホバー背景・アイコンの下地                            |
| 状態         | `destructive` / `success` / `warning`                                                   | エラー・削除 / 保存済み・成功 / 未保存・警告                                       |
| 線           | `border` / `input` / `ring`                                                             | 区切り線 / 入力欄の枠 / フォーカスリング                                           |
| シンタックス | `syntax-keyword` / `syntax-type` / `syntax-string` / `syntax-number` / `syntax-comment` | コードエディタの着色                                                               |

- 状態色を背景に使うときは `bg-destructive/10` のように透明度を付け、文字は同じ状態色または `foreground` にする
- 角丸は `--radius: 0.5rem`。カードの選択肢など大きい面は `rounded-xl`、ボタン・入力は `rounded-md`
- 本文には OpenType の `palt`（日本語の字詰め）を適用する
- `prefers-reduced-motion: reduce` ではトランジション・アニメーションを実質無効にする

## タイポグラフィ

- 本文: システム UI フォント（`ui-sans-serif`, `system-ui`, `-apple-system`, `Segoe UI`）の後に日本語フォント（`Hiragino Sans`, `Hiragino Kaku Gothic ProN`, `Noto Sans JP`, `Yu Gothic UI`, `Meiryo`）を指定する。Web フォントは読み込まない
- 等幅: `ui-monospace`, `SF Mono`, `JetBrains Mono`, `Menlo`, `Consolas`。コードエディタ、スラッグ、ズーム倍率、DBML のエラー表示に使う
- ページ見出しは `text-2xl font-semibold tracking-tight`、補足は `text-sm text-muted-foreground`

## テーマ

- `light` / `dark` / `system` の3値。保存キーは `themePreference`（旧キー `darkMode` の真偽値も読み込み時に移行する）。判定ロジックは両アプリの `src/lib/theme.ts`
- `<html>` の `dark` クラスで切り替える。`app.html` のインラインスクリプトで初回描画前に適用し、ちらつきを防ぐ
- `web/` はヘッダーのテーマ切替ボタンでライト / ダークを反転して保存する。保存値が無ければ OS 設定に従い、OS 設定の変更にも追従する
- `dbml-studio/` は設定ダイアログで3値を選ぶ（[desktop-app.md](desktop-app.md)）
- コードエディタは CSS 変数でトークンを参照するためテーマに自動追従する。ダイアグラムは SVG 属性に具体色が必要なため `diagram-palette.ts` にトークンへ合わせた hex を持つ（[dbml-editor.md](dbml-editor.md)）

## レイアウト

- `web/` のログイン済みページ（エディタを除く）は共通ヘッダー（`AppHeader.svelte`）＋ `PageHeader.svelte`（パンくず・見出し・説明・操作）で構成する。戻るリンクは置かず、パンくずと共通ナビゲーションで移動する
- ルート `/`（未ログイン）はランディングページ（Hero・特徴・使い方・CTA・フッター）。Hero は DBML コードと ER 図のプレビュー風モックで、既存トークンと `Button` / アイコンのみで構成する。ログイン済みは従来どおりリダイレクトする
- 認証・サインアップ画面は `AuthShell.svelte`（ロゴ・テーマ切替・中央寄せの1カラム）で構成する
- エディタ画面は高さ 48px（`h-12`）の専用ツールバーを持ち、主操作（保存）だけを `primary` にする。その他の操作は ghost ボタンにし、狭い幅ではアイコンのみにする（`aria-label` を必ず付ける）
- 保存状態は色付きのドットと文言（保存済み / 未保存 / 保存中）で示し、色だけに頼らない（`EditorStatus.svelte`）

## コンポーネントの使い分け

- ボタン・入力・カード・アラート・バッジ・テーブルは `src/lib/components/ui` の shadcn 系コンポーネントを使う
- 選択肢カード（新規作成 / ファイルを開く、個人 / 法人など）は `<button>` で実装し、アイコンは `bg-accent` の角丸正方形に入れる。絵文字は使わない
- アイコンは `@lucide/svelte`
- ポップオーバー・メニュー（ヘルプ、アカウントメニュー）はクリックで開閉し、Escape とパネル外クリックで閉じる。Escape で閉じたときはトリガーへフォーカスを戻す
- 空状態は破線枠（`border-dashed`）の中にアイコン・短い見出し・1行の説明・主操作を置く

## アクセシビリティ

- フォーカスは `focus-visible:ring-2 ring-ring`（オフセットは背景色）で常に可視化する
- アイコンのみのボタンには `aria-label` と `title` を付ける
- 分割境界は `role="separator"` でキーボード操作できる（[dbml-editor.md](dbml-editor.md)）
- 状態色の文字はライト / ダークの両方で本文背景に対して十分なコントラストを持つ値を選ぶ
