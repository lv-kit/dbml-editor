# .codex/ — 管理セッション（read-only）

管理セッション（Codex）は自身でコードを書かない。**タスク分解・プロンプト生成・完了検証**を行い、実装と Git 公開は実装セッション（workspace-write で起動した Codex セッションの `implementer` / `git-publisher`、または Claude Code 側 agent）へ委譲する。

## 正本はどこか

- 実装規約の正本は **`AGENTS.md`** と **`.claude/**`**。このディレクトリはそれらを再掲しない
- 管理系エージェント・プロンプト・タスクキューの定義のみをここに置く

## ディレクトリ地図

| パス | 内容 |
|---|---|
| `config.toml` | Codex 起動設定（sandbox=read-only・MCP・マルチエージェント登録） |
| `AGENTS.md` | 管理セッション起動時の方針と Claude 環境マップ |
| `agents/*.toml` | 管理系3種 + 実装/公開専用2種 + レビュー3種 |
| `prompts/*.md` | 実装セッションへ渡すプロンプトテンプレート（正本: `prompts/prompt-design-guide.md`） |
| `workflows/*.md` | issue→PR 標準フロー等 |
| `tasks/` | タスクキュー（backlog → in-progress → done） |
| `scripts/context-package.sh` | 現状スナップショット生成（セッション冒頭に貼る） |

## 基本フロー

```
context-package.sh で現状収集
 → task-planner でタスク分解 → prompt-designer でプロンプト生成
 → tasks/backlog/TASK-XXX.md 保存
 → 実装セッションの implementer（または Claude Code /take-task）で実装 → /code-review（リスク区分に応じた reviewer）
 → ブロッキング指摘ゼロまで修正・再検査・差分再レビュー → /handoff
 → git-publisher（commit/push/PR）→ done
 → /verify-task（引き継ぎノートの主張と実 git diff を read-only 照合）
    ├ PASS → /code-review で最終レビュー
    └ FAIL → in-progress へ差し戻し
```

## モデル割り当て

- 設計・計画・セルフレビュー: `gpt-5.6-sol`, `model_reasoning_effort = "high"`
- 調査・実装・Git 公開: `gpt-5.6-terra`, `model_reasoning_effort = "medium"`
- コードレビュー（`ocr-delegate-reviewer`）: `gpt-6.2-sol`, `model_reasoning_effort = "medium"`（`.agents/rules/ocr-review.md`と揃える）
- OCR が除外したファイルのレビュー（`ocr-excluded-reviewer`）: `gpt-6.1-terra`, `model_reasoning_effort = "medium"`
- 管理セッションの指示は `config.toml` の `developer_instructions` に置く。このファイルは実装セッションも読むため、指示はサンドボックスが read-only のときだけ管理セッションとして振る舞う条件付きにしている。
- 管理セッション自身は read-only。実装は実装セッションの `implementer`、commit/push/PR は実装セッションの `git-publisher` が担当する
- Codex 側のレビューは `ocr-delegate-reviewer`（OCR が除外したファイルは `ocr-excluded-reviewer`）を基本とし、リスク区分 R2 では `security-auditor`、`database-reviewer` を追加する（`.claude/rules/common/code-review.md`）
- サブエージェントのサンドボックスと権限は、起動元セッションのものを引き継ぐ。`agents/*.toml` の `sandbox_mode` はサブエージェントには適用されない（Codex がロールの設定を当てたあとに、起動元の権限で上書きする）。
  - 管理セッション（read-only）から起動したエージェントは、すべて read-only で動く。レビュー系エージェント（`ocr-delegate-reviewer`・`ocr-excluded-reviewer`・`security-auditor`・`database-reviewer`）が書き込まないことは、この継承と `developer_instructions` の変更禁止の指示で担保する。
  - 実装セッション（workspace-write）から完了ゲートのために起動したレビュー系エージェントは、workspace-write を引き継ぐ。このとき書き込まないことは、`developer_instructions` の変更禁止の指示だけで担保する。
  - `implementer`・`git-publisher` は管理セッションから起動しない。workspace-write で起動した Codex 実装セッションから起動し、その権限を引き継がせる。実装セッションはリポジトリ（または作業ブランチの worktree）で `codex --sandbox workspace-write --ask-for-approval on-request` として起動する。管理セッションとはセッションを分け、タスクは `tasks/backlog/` 経由で渡す。
  - 両エージェントは作業開始時にサンドボックスを確認し、read-only なら変更せず、追加権限も求めずに停止して報告する。
  - workspace-write でも `.git`・`.codex`・`.agents` 配下への書き込みは保護される。`git-publisher` は `git add`・`git commit`・`git push`・`gh pr create` を、コマンドごとの追加権限（`sandbox_permissions: "require_escalated"`）の承認を得て実行する。`implementer` も、`.codex`・`.agents` 配下の変更（`.codex/tasks/**` のタスク移動を含む）と、レビュー前のローカルコミット（`.git` への書き込み）はコマンドごとの承認を得て行う。承認されなければ実行せずに停止して報告する。この追加権限の承認は、push と PR 作成の前の人間の承認を兼ねない。
  - `ocr-delegate-reviewer` が API モードで使うネットワークも、コマンドごとの追加権限の承認で得る（`.agents/rules/ocr-review.md`）。

## 検証原則

- **report を鵜呑みにせず、実 diff を正とする。**
