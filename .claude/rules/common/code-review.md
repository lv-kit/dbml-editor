# code-review（レビュー手順と完了ゲートの正本）

> **正本**: リスク区分、reviewer の起動、完了ゲート、サイクル上限。観点・重大度・指摘書式は `REVIEW.md` が正本。入口は `/code-review`。

## レビュー対象の範囲

レビューは常にコミット済みの範囲に対して行う。各周回の前に、作業中の変更をローカルコミットする（push しない。`git-checkpoint` に委譲してよい）。

- 1周目: `BASE=$(git merge-base origin/main HEAD)` として `--from $BASE --to HEAD`（PR 全体）
- 2周目以降: `--from <前回レビューした HEAD> --to HEAD`（修正コミットだけ）
- リスク区分は1周目の範囲の `git diff --name-only <from> <to>` で判定し、以降の周回でも変えない
- タスクキューのファイル（`.codex/tasks/**`）はレビュー対象外とする

## リスク区分

変更ファイルのパスで判定し、最も高い区分を採用する。

- **R2（高）**: `web/src/auth.ts`、`web/src/hooks.server.ts`、`web/src/lib/server/**`、`web/src/routes/**/*.server.ts`、`web/src/routes/**/+server.ts`、`web/migrations/**`、`web/drizzle.config.ts`、`web/wrangler*.jsonc*`、`dbml-studio/src-tauri/**`、`.claude/settings.json`、`.claude/hooks/**`、`.github/**`、`.mcp.json`、`.cursor/**`
- **R0（低）**: `docs/**` と、ハーネス文書（下記）以外の `*.md`。およびコメントだけの変更
- **R1（中）**: R2・R0 のどちらにも当たらないものすべて。ハーネス文書（`AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`REVIEW.md`、`.cursorrules`、R2 以外の `.claude/**`・`.agents/**`・`.codex/**`・`.gemini/**`）は全エージェントの挙動に効くため R1 とする

## 区分ごとの reviewer とサイクル上限

reviewer は同じメッセージで並列起動する。`ocr-delegate-reviewer` の実行モード（API モード優先、使えなければプロバイダーモード）とモデル（Claude Code 実装中は Claude Opus 5.5 / medium、Codex 実装中は gpt-6.2-sol / medium）は `.agents/rules/ocr-review.md`に従う。OCR が除外したファイルは `ocr-excluded-reviewer`（Claude Code 実装中は Claude Sonnet 5.5 / medium、Codex 実装中は gpt-6.1-terra / medium）がレビューする。

- **R0**: `ocr-delegate-reviewer`（OCR が除外した文書は `ocr-excluded-reviewer` がレビュー）。上限1周。
- **R1**: `ocr-delegate-reviewer`（除外ファイルがあれば `ocr-excluded-reviewer` も）。上限2周。
- **R2**: `ocr-delegate-reviewer`（除外ファイルがあれば `ocr-excluded-reviewer` も）と `security-reviewer`。`web/migrations/**`・`web/src/lib/server/db/**` を含む場合は `database-reviewer` も追加する。上限3周。

## 完了ゲート

実装後、完了報告・引き継ぎ・push・PR の前に次を行う。

1. 変更をローカルコミットし、リスク区分を判定して、その区分の reviewer を起動する。
2. 各 reviewer の指摘を `path:line` と失敗シナリオで突き合わせ、重複を統合する。
3. 修正担当は、ブロッキング指摘ごとに修正の前に再現を示す。失敗するテストを書いて赤になることを確認する（テストは修正コミットに含める）か、テストで再現できない場合は失敗に至るコード経路を `path:line` の連鎖で示す。
   - どちらもできない指摘は、棄却理由を記録して修正しない。
   - ただし `security-reviewer`・`database-reviewer` の Critical・High は修正担当の判断で棄却しない。再現できない場合は、棄却理由を添えて同じ reviewer の再レビューに回し、その reviewer が取り下げたときだけ棄却する。
4. 残ったブロッキング指摘を修正し、影響するテスト・検査を再実行して、修正をローカルコミットする。非ブロッキング指摘は修正せず、PR 本文の「非ブロッキング指摘」に列挙する。
5. 2周目以降は、修正コミットの範囲だけを、ブロッキング指摘を出した reviewer だけが再レビューする。修正範囲の外で見つかった新規指摘は、Critical のセキュリティ指摘を除いて issue にし、このループに含めない。
6. ブロッキング指摘がゼロになったら完了とする。サイクル上限に達しても残る場合、または同じ指摘を2周続けて解消できない場合は停止し、残った指摘・試した修正・判断が必要な点を依頼元（親セッション、なければユーザー）へ報告する。done への移動、push、PR の公開、マージをしない。
7. 実行した reviewer、周回数、ブロッキング指摘の件数（検出・棄却・修正）、最後にレビューした HEAD の SHA、未検証領域を PR 本文に記録する。

## マージ後に見つかった不具合

マージ後に見つかった不具合の issue にはラベル `escaped-defect` を付け、修正 PR から `Closes` で参照する。このラベルの付いた修正済み issue を、レビューの評価セットとして扱う。

`REVIEW.md` や reviewer のプロンプトを変更するときは、評価セットから最低5件（5件未満なら全件）を選び、修正を打ち消す差分（`git diff <修正 PR のマージコミット> <そのマージコミット>^1 -- <テスト・文書・lockfile を除くソース>`）を、どちらの事例かを伝えずに変更後の reviewer でレビューさせる。この範囲は祖先へ戻る向きのため `ocr delegate preview` では空になる。reviewer にはこの差分とその親時点のファイル（`git show <マージコミット>^1:<path>`）を直接読ませ、`ocr delegate rule <path...>` のルールを適用させる。元の不具合をブロッキング指摘として検出できた件数を PR 本文に記録する。件数が変更前より減る変更は入れない。
