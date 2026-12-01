# workflow: issue → PR（管理/実装セッション標準フロー）

## 全体像

```
[管理セッション: read-only]                     [実装セッション: Claude Code / Codex（workspace-write）]
scripts/context-package.sh で現状収集
 → task-planner でタスク分解
 → prompt-designer でプロンプト生成（必須9要素・出力前ゲート）
 → tasks/backlog/TASK-XXX.md 保存 ───────────→ /take-task（backlog→in-progress）
                                                → /plan（or /plan-deep）→ ユーザー確認
                                                → implementer または Claude Code /tdd → 実装
                                                → /ci-all（失敗は /build-fix）
                                                → /code-review（リスク区分に応じて ocr-delegate-reviewer / security-auditor / database-reviewer）
                                                → ブロッキング指摘を修正 → 影響検査 → 修正差分だけ再レビュー（上限あり）
                                                → /handoff（引き継ぎノート + done へ）
                                                → git-publisher（base=main・既存PR優先・push/新規PRは要承認）
 ← done/ を受領
 → /verify-task（引き継ぎノートの主張と実 git diff を read-only 照合）
    ├ PASS → /code-review で最終レビュー
    │         ├ ブロッキング指摘あり → in-progress へ差し戻し → 修正・再検査・再レビュー
    │         └ ブロッキング指摘ゼロ → 人間承認
    └ FAIL → in-progress へ差し戻し（実装セッションが再着手）
```

## 各ステージの要点

- **タスク分解**: 1タスク=1ブランチ=1PR。触ってよい/いけない範囲を明記
- **プロンプト**: 9要素。完了条件に証拠の在り処を併記（`prompts/prompt-design-guide.md`）
- **実装セッション**: Codex で実装するときは、管理セッションとは別に `codex --sandbox workspace-write --ask-for-approval on-request` で実装セッションを起動し、そこから `implementer`・`git-publisher` を起動する。サブエージェントは起動元の権限を引き継ぐため、管理セッション（read-only）から起動すると書き込めない（`.codex/README.md`）
- **検証**: report を鵜呑みにせず実 diff を正とする。完了報告・handoff・push・PR の前に `.claude/rules/common/code-review.md` の完了ゲートを必須にする
