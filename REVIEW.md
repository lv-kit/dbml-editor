# REVIEW.md（レビュー観点と指摘書式の正本）

すべての reviewer（`ocr-delegate-reviewer`、`ocr-excluded-reviewer`、`security-reviewer`、`database-reviewer`、Codex・Gemini の同等エージェント）は、レビュー前にこのファイルを読む。手順（リスク区分・並列起動・完了ゲート・サイクル上限）は `.claude/rules/common/code-review.md` が正本。

レビューは「誰が読んだか」ではなく「何が起きうるか、どのチェックで捕まるか」で行う。

## 指摘の書式（必須）

- 各指摘に `path:line`、重大度、失敗シナリオ（入力・状態 → 誤った結果）を書く。失敗シナリオを書けない指摘はブロッキングにしない。
- 重大度は Critical / High / Medium / Nit の4段階。
  - ブロッキング: Critical、High、および失敗シナリオが具体的な Medium（データ消失、誤った保存状態の表示、認可漏れ、クラッシュ）。
  - 非ブロッキング: 失敗シナリオのない Medium、設計の好み、命名、Nit。
- prettier・oxlint・svelte-check・`svelte-autofixer` で検出できるもの（整形、import 順、命名規則、Svelte の旧構文）は指摘しない。
- 1回のレビューで出し切る。2周目以降に、1周目の対象範囲で見えていた問題を新たに出さない。

## 重視する失敗条件

1. 認可: owner の降格、最後の owner の喪失、未所属ユーザーの組織への編入、ロール別（許可・拒否・管理者）のテスト欠落。
2. 認証: メールアドレスだけでのアカウント解決、Better Auth のセッション検証（`web/src/hooks.server.ts`）を経ない保護リソースへのアクセス。
3. データ整合性: 論理削除行にも効く UNIQUE 制約、トランザクションを使わない複数更新、組織削除時の孤児データ、スキーマ変更に対応するマイグレーションの欠落。
4. 保存の競合と通知: `await` をまたいで状態を記録する処理（送信したスナップショットと保存済みとして記録する値の不一致）、保存失敗の無通知、JSON action の `fail()` を HTTP 200 のまま成功扱いする判定。
5. DBML 文字列操作: 正規表現による識別子判定。テーブル設定 `[...]`、別名 `as`、スキーマ修飾、引用符付きの名前で必ず再現を試みる。
6. `web/` と `dbml-studio/` の共有ロジック: 片方だけの変更による仕様差分。
7. サーバー専用処理（DB、秘密情報、認可判定）のクライアント到達コードへの漏れ。`web/src/hooks.server.ts`・`web/src/auth.ts`・`web/src/routes/**/*.server.ts`・`web/src/routes/**/+server.ts`・`web/src/lib/server/**` 以外から DB や秘密情報を参照していないか。
8. Svelte の状態とテーマ: `$effect` で状態を同期して発生する競合やループ、既存トークンを使わない色指定によるダークモードの崩れ。
9. 外部入力: `unknown` として検証せずに型を絞り込む処理、`{@html}` の未検証利用、文字列連結による SQL。

## バグ修正の差分で追加で確認すること

修正した関数について、同じ種類の別の入力（上記 5 の各記法、上記 4 の別の保存経路など）を最低3つ確認する。未対応のものがあれば High として指摘する。

## 文書の差分

OCR が除外した文書（`ocr review --preview` の `will_review: false`、または `ocr delegate preview` の Excluded）は `ocr-excluded-reviewer` が、記述の誤り、現在の仕様・実装・他の文書との矛盾、古い記述の残り、リンク切れ、手順の再現性を確認する。
