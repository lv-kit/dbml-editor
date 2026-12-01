# 既知の仕様差分・未整備

現状の実装で意図的に未対応、または実装とドキュメント・設計が乖離している箇所の一覧。修正するときはここの該当行も同一コミットで更新する。

## 未接続・未使用のコード

| 箇所 | 内容 |
|---|---|
| `web/src/lib/components/DarkModeToggle.svelte` | どこからも import されていない |
| `dbml-studio/src/lib/components/DarkModeToggle.svelte` | 同様に未使用（設定ダイアログのテーマ選択に置き換わっている） |
| `web/src/lib/keyboard.ts`, `dbml-studio/src/lib/keyboard.ts` | 疑似ボタン用のキー処理。選択肢カードが `<button>` になったため、どちらのアプリからも import されていない |
| `task` テーブル | スキーマとマイグレーションに存在するが、アプリコードから参照されていない（SvelteKit テンプレート由来） |
| `web/src/lib/vitest-examples/`, `web/src/stories/`, `web/src/routes/demo/` | テンプレート由来のサンプル。`/demo/members` は権限判定のモックデータによる表示確認用で、実データを扱わない |

## 機能の未整備

| 項目 | 現状 |
|---|---|
| `web/` の UI 多言語化 | Paraglide は導入済み（`en` / `es` / `ja`、`reroute` と `%paraglide.lang%` も配線済み）だが、メッセージ定義は `hello_world` のみで、実際の UI 文言は日本語ハードコード。`/demo/paraglide` だけが `m` を使う。`dbml-studio/` は独自 i18n で3言語対応済み |
| プロジェクトの削除 | 論理削除カラムはあるが、ユーザー操作による削除機能がない（組織削除の副作用でのみ設定される） |
| プロジェクトの組織共有 | `project` は `user_id` 単位の所有のみ。組織メンバー間での共有・共同編集はできない |
| 複数組織所属 | `user.organization_id` の単一所属のみ。`/organizations` は実質「自分の1組織」の表示 |
| DBML の保存時検証 | `POST ?/save` は内容をパースしないため、不正な DBML も保存できる。`web/` の妥当性検証はローカルファイル上書きの可否判定にしか使われない |
| テーブル座標の永続化 | ダイアグラムでドラッグした座標はコンポーネント状態のみで、DBML にも DB にも保存されない。再読み込みで既定のグリッド配置に戻る |

## 構造上の重複

| 項目 | 内容 |
|---|---|
| 組織詳細の2系統 | `/organizations/[id]`（管理者追加・組織削除）と `/organizations/[slug]/members`（メンバー追加・ロール変更・削除）が並存し、メンバー一覧表示が重複する。組織一覧からは `slug` 系のみリンクされている |
| エディタ実装の二重管理 | `DbmlCodeEditor.svelte` / `DbmlDiagram.svelte` / `dbml-diagram-parser.ts` / `dbml-diagram-layout.ts` / `dbml-diagram-mutation.ts` / `dbml-validator.ts` を両アプリが個別に保持する。`code-editor-theme.ts` / `diagram-palette.ts` / `SplitPane.svelte` / `EditorStatus.svelte` / `editor-layout.ts` も同様に両アプリで同一内容を持つ。差分は `dbml-studio/` 側の `locale` prop と文言のローカライズ（`DbmlDiagram` / `HelpTooltip`）、`DbmlDiagram` のキーボードイベント登録位置（web は `onMount` 内、dbml-studio は別の `$effect`）、`validateDbml` の空メッセージ引数のみ。**片方だけ変更すると仕様差分が生まれる**（`AGENTS.md` の禁止事項） |
| ロール判定の配置 | `web/src/lib/members.ts`（画面表示と `[slug]/members` アクション用）と `web/src/lib/server/services/organization.ts`（`canAddAdmin` / `canDeleteOrganization`）にロール判定が分かれている |

## 実装上の注意点

| 箇所 | 内容 |
|---|---|
| ダイアグラムの DBML 書き換え | テーブル・カラム・Ref の削除と Ref の追加は、`@dbml/core` のパース結果が持つトークン位置で書き換え範囲を特定する。カラムの設定リスト `[...]` 内の ref を削除すると、1行の設定リストは残りの設定を `, ` 区切りで組み直し、複数行の設定リストは残りの設定の改行とインデントを保つ。書き換え後の DBML がパースできない場合（削除対象を `TableGroup` やインデックスが参照しているなど）、削除対象以外のテーブル・カラム・Ref の内容が変わる場合、削除する ref を含む設定リストにコメントがある場合は DBML を変更せず、ダイアグラム上に通知する。ダイアグラムはテーブルをテーブル名だけで識別するため、異なるスキーマに同名のテーブルがあると正しく選択・操作できない |
| note の高さ概算 | ダイアグラムのレイアウトは note を「30文字超で2行」と概算するため、実際の折り返しとずれてテーブルが重なる可能性がある |
| `dbml-studio/` の CSP | `tauri.conf.json` で `csp: null`（未設定） |
