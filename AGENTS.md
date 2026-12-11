# 実装ルール

> 全 AI ツール共通の実装規約の正本。各ツールの入口（`CLAUDE.md` / `GEMINI.md` / `.cursorrules`）は参照のみで再掲しない。

セキュリティのレビューと修正は防御目的に限る。ユーザーが名指しで依頼した場合を除き、依頼、委譲、引き継ぎ（`ocr` の `--background` と `--background-file` を含む）、自分の作業と報告のいずれでも、攻撃手順・攻撃用の入力値・PoC を書かない。テストは、攻撃用の値ではなく不正と分かる最小限の値を使い、修正後に満たすべき振る舞い（拒否、無害化、秘匿、上限など）を確認する。入力値を書かないことを理由に、指摘を落としたり格下げしたりしない。

## 常時必須（最小ダイジェスト。全文は下の「状況別に読むルール」）

- 推測で実装しない。不明点は確認し、既存コードを読んでから変更する。
- スコープを超えない。指示された範囲だけ変更し、linter・型検査・整形などの設定ファイルは指示なく変更しない。
- 複数ファイルにまたがる変更は計画を作成して確認を得る。3 ファイル超・新機能・DB スキーマ変更は必ず計画フェーズを挟む。
- push・新規 PR 作成・merge は人間の承認を得てから行う（コミットは承認不要。merge は自動で行わず人間が判断する）。
- `--no-verify`、保護ブランチ（`main` / `master` / `develop`）への直接 push、force push は行わない。
- 本番・staging の DB 接続は常に行わない。破壊的な DB 操作は内容を説明して明示許可を得てから行う。
- 秘密情報（`.env`、`.dev.vars`、API キー）は読み書き・コミットしない。
- パッケージマネージャーは pnpm に統一する。
- 完了報告・push・PR の前に `/code-review`（OCR）で実差分をレビューし、ブロッキング指摘をゼロにする。high の指摘は同じ PR で対応する。
- 不明点が判断・実装に影響するなら、必ずユーザーに確認する。質問は1つずつ、ボタン、ラジオボタン、チェックボックスなど、タップで回答できる選択式で行う。

## プロジェクト境界

- `web/` は SvelteKit の Web アプリ、`dbml-studio/` は Tauri のデスクトップアプリ。ブラウザ・Tauri・サーバー固有の API を共有モジュールに持ち込まない。詳細は `.agents/rules/coding.md`。

## 状況別に読むルール

`@import` を読まないツール（Codex、Gemini CLI など）も、次の条件に当てはまるときは該当ファイルを必ず読む。Claude Code も同じ（`.agents/rules/` は自動では読み込まれない）。

| 読むファイル | 読む条件 |
|---|---|
| `.agents/rules/principles.md` | 作業開始時（どの変更でも）。最優先ルール全文、正本マップ、優先順位、参照順、完了条件 |
| `.agents/rules/coding.md` | コードを書く・変更する前。境界、TypeScript、Svelte と UI、Svelte MCP |
| `.agents/rules/testing-verification.md` | テストの追加、検証、`docker compose` での動作確認の前 |
| `.agents/rules/docs-update.md` | docs・仕様書・README の更新、機能の追加・変更（LP・営業資料の確認）のとき |
| `.agents/rules/ocr-review.md` | レビュー、完了報告、push、PR の前。OCR の手順、レビュー指摘の対応 |
| `.agents/rules/git-approval.md` | worktree、commit、push、PR、merge を扱う前 |
| `.claude/rules/core-rules.md` `.claude/rules/spec-md.md` | 毎回（Claude Code は自動読込）。変更対象別の `.claude/rules/**` は正本マップに従う |
