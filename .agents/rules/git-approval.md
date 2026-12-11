# Worktree・PR・merge の運用

worktree、commit、push、PR、merge を扱う前に読む。

push・PR・merge の承認ルールの正本は `.claude/rules/common/git-workflow.md`。AIエージェントは、次の2点に従う。

1. **worktree は後始末する。** 作業用に作成した git worktree は、作業を終了したとき、またはその PR を merge したときに削除する（`git worktree remove <path>`、不要になったローカルブランチの削除、`git worktree prune`）。未コミット・未 push の変更が残っているときは、削除せずユーザーへ報告する。
2. **push・新規 PR・merge は人間の承認を得る。** コミットは承認不要。push と新規 PR 作成は外部反映前に承認を得る。既存 PR の head への追加 push も、ワークフロー（`.claude/workflows/pr.md`）のとおり承認を得る。merge は自動で行わず、人間が判断する。
