# git-workflow（Git / ブランチ / PR 手順の正本）

> **正本**: ブランチ戦略・PR 手順・hook による防御。コミットメッセージ形式は `.cursorrules`。

## ブランチ戦略

- ベースブランチ: **`main`**（保護対象・force push 禁止）
- 作業ブランチ命名: **`<tool>/<topic>`**
  - `claude/<topic>` / `codex/<topic>` / `cursor/<topic>` / `copilot/<topic>`
  - `<topic>` は kebab-case で内容を表す（例: `claude/add-dbml-export`）
- 現在のブランチが `main` の場合は直接コミットせず、候補名と派生元・理由を人間へ示して確認を得る。確認前に作成・切替しない
- 既存の適切な作業ブランチ上ではブランチを増やさず、そのブランチを継続する
- 新規作業（ブランチ・worktree を切る、実装・修正に着手する）の前に、必ず `git fetch origin` で最新の `origin/main` を取り込み、ブランチは最新の `origin/main` から切る。既存の作業ブランチで作業を再開するときも、先に最新の `origin/main` を取り込む

## PR 手順

1. PR 作成前に、対象領域の lint・型検査・テスト・ビルド検証をローカルで実行し、成功させる（手順は `.claude/workflows/ci-all.md` と `.claude/rules/common/testing.md`）
   - CI はデプロイ関連の処理に限り、lint・型検査・テスト・ビルド検証のみを行う CI は設けない
2. `.claude/rules/common/code-review.md` の完了ゲート（ブロッキング指摘ゼロ、サイクル上限あり）を満たす
3. `/pr` から専用 `git-publisher` に委譲する（base=`main` 固定）
4. **既存 PR がある場合は新規 PR を作らず、その head ブランチへ push して更新する**
5. PR テンプレート（`.github/pull_request_template.md`）の欄をすべて埋める

## hook による自動防御（Claude Code）

| hook | 防御内容 |
|---|---|
| `block-no-verify` | `--no-verify`（省略形を含む）、`git commit -n`、`core.hooksPath` の差し替え・設定・削除をブロック（読み取りは許可） |
| `block-force-push` | `main` / `master` / `develop` への force push（`+refspec`、`--mirror`、`--all` / `--branches` の force を含む）と削除をブロック |
| `.githooks/pre-commit` | git 自体が実行する。コミット前に、ステージ済みの `web/`（prettier --check）と `dbml-studio/`（pnpm run check）を検査し、失敗ならコミット中止 |
| `.githooks/pre-push` | git 自体が実行する。保護ブランチへの履歴の書き換えと削除を拒否 |

詳細な hook 一覧は `.claude/README.md`。

## コミット粒度

- 1 コミット = 1 論理的変更。要件に無関係な整形・依存更新を混ぜない
- 変更したコード・テスト・設定の関係を追跡可能に保つ（正本 `.cursorrules`）
- commit/push/PR は `git-publisher` 専用 agent が担当する。コミットは承認不要。push と新規 PR は外部反映前に人間の承認を得る（既存 PR の head への追加 push も、`.claude/workflows/pr.md` のとおり承認を得る）
- merge は自動で行わない。人間が判断する
