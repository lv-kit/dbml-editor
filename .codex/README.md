# .codex/ — 管理セッション（read-only）

管理セッション（Codex）は自身でコードを書かない。**タスク分解・プロンプト生成・完了検証**を行い、実装と Git 公開は登録済みの専用 agent（Codex `implementer` / `git-publisher` または Claude Code 側 agent）へ委譲する。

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
 → implementer（または Claude Code /take-task）で実装 → /code-review（リスク区分に応じた reviewer）
 → ブロッキング指摘ゼロまで修正・再検査・差分再レビュー → /handoff
 → git-publisher（commit/push/PR）→ done
 → /verify-task（引き継ぎノートの主張と実 git diff を read-only 照合）
    ├ PASS → /code-review で最終レビュー
    └ FAIL → in-progress へ差し戻し
```

## モデル割り当て

- 設計・計画・セルフレビュー: `gpt-5.6-sol`, `model_reasoning_effort = "high"`
- 調査・実装・Git 公開: `gpt-5.6-terra`, `model_reasoning_effort = "medium"`
- 管理セッション自身は read-only。実装は `implementer`、commit/push/PR は `git-publisher` に委譲する
- Codex 側のレビューは `ocr-delegate-reviewer` を基本とし、リスク区分 R2 では `security-auditor`、`database-reviewer` を追加する（`.claude/rules/common/code-review.md`）
- サブエージェントのサンドボックスと権限は、起動元セッションのものを引き継ぐ。`agents/*.toml` の `sandbox_mode` はサブエージェントには適用されない（Codex がロールの設定を当てたあとに、起動元の権限で上書きする）。
  - 管理セッション（read-only）から起動したエージェントは、すべて read-only で動く。レビュー系エージェント（`ocr-delegate-reviewer`・`security-auditor`・`database-reviewer`）が書き込まないことは、この継承と `developer_instructions` の変更禁止の指示で担保する。
  - `implementer`・`git-publisher` の `sandbox_mode = "workspace-write"` も適用されない。read-only の管理セッションから起動した場合、ファイルの書き込みや `git commit` は、コマンドごとの追加権限の承認がなければ失敗する。
  - `ocr-delegate-reviewer` が API モードで使うネットワークも、コマンドごとの追加権限の承認で得る（`AGENTS.md` のコードレビュー節）。

## 検証原則

- **report を鵜呑みにせず、実 diff を正とする。**
