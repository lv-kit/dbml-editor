---
name: source-command-code-review
description: 現在の差分をリスク区分に応じた reviewer でレビューし、完了ゲートまで進める（詳細 rules/common/code-review.md）
---

> migrated source command `code-review` を実行するよう求められたら、この skill を使う。
> 正本は `.claude/commands/code-review.md`。以下はその埋め込み。

---

---
description: 現在の差分をリスク区分に応じた reviewer でレビューし、完了ゲートまで進める（詳細 rules/common/code-review.md）
argument-hint: "[--from <base> --to <head>]"
---
# /code-review

レビューの唯一の入口。手順の正本は `.claude/rules/common/code-review.md`、観点と指摘書式の正本は `REVIEW.md`。

## 手順
1. 作業中の変更をローカルコミットし、レビュー範囲（1周目は `git merge-base origin/main HEAD` から HEAD、2周目以降は前回レビューした HEAD から HEAD。引数があればその範囲）の `git diff --name-only <from> <to>` で R0 / R1 / R2 を判定する
2. 区分の reviewer を同じメッセージで並列起動する
   - 全区分: `ocr-delegate-reviewer`（API モード優先、使えなければプロバイダーモード。モードの選び方は `.agents/rules/ocr-review.md`。同じ範囲を `--from <from> --to <to>` で `ocr` に渡す）
   - 全区分: OCR が除外したファイル（Markdown などの文書、未対応拡張子）があるとき `ocr-excluded-reviewer`（`ocr-delegate-reviewer` と並列）
   - R2: `security-reviewer`。migrations・DB を含めば `database-reviewer` も
3. 指摘を統合し、ブロッキング指摘を修正担当へ渡す。修正担当は修正前に失敗テストまたはコード経路で再現を示し、再現できない指摘は棄却理由を記録する（security・database reviewer の Critical・High は reviewer が取り下げたときだけ棄却）
4. 修正し、影響する検査を再実行して、修正をローカルコミットする
5. 2周目以降は修正コミットの範囲だけを、ブロッキング指摘を出した reviewer だけで再レビューする。区分ごとのサイクル上限で停止する
6. reviewer、周回数、ブロッキング指摘の件数、非ブロッキング指摘、最後にレビューした HEAD の SHA、未検証領域を記録する

## 関連
ci-all → **code-review** →（ブロッキング指摘ゼロまたは上限で停止）→ pr
