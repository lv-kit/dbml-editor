# 最優先ルールと正本

AGENTS.md の常時必須ダイジェストの全文。どの変更でも作業開始時に読む。

## 正本マップ（重複禁止・矛盾時はここが優先）

| 領域 | 正本 |
|---|---|
| 実装規約全般 | `AGENTS.md`（入口とダイジェスト）と `.agents/rules/`（各規則の本文） |
| コミット規約 | `.cursorrules` |
| Git / ブランチ / PR 手順 | `.claude/rules/common/git-workflow.md` |
| コード検索ツール選択 | `.claude/rules/common/code-search.md` |
| セキュリティ・認証監査 | `.claude/rules/common/security.md` |
| ドキュメント同期 | `.claude/rules/common/doc-sync.md` |
| UI/UX デザインスキル適用 | `.claude/rules/common/ui-design.md` |
| スタック別詳細 | `.claude/rules/svelte/` `.claude/rules/typescript/` |
| 管理セッション（タスク分解・検証） | `.codex/`（README 参照） |

## 参照順（一括で読まない）

`AGENTS.md` → 状況別に `.agents/rules/` の該当ファイル → 変更対象別に `.claude/rules/**` の該当ファイルだけ → 管理タスクのときのみ `.codex/**`

## 優先順位

1. セキュリティ、データ整合性、認可
2. 要件を満たす最小の変更
3. AI と人が追跡しやすい構造
4. 可読性、保守性、テスト容易性

## 絶対に守ること（最優先ルール。`.claude/rules/**` より優先、例外なし）

- 不明点は確認し、既存コードを把握してから変更する
- 依存ライブラリ・フレームワークの API を新規利用する前に、公式ドキュメントを確認する
- 指示されたファイル・機能だけを変更し、既存の挙動・公開 API・データ形式を要件なく変えない
- linter、型検査、整形などの設定ファイルは指示なく変更しない
- 複数ファイルにまたがる変更は計画を作成し、ユーザー確認後に実装する
- インタビュー、質問回答、レビューで確定した要件・制約・判断は、実装前または確定直後に対応する仕様書へ反映する。仕様書がなければ `docs/` に新設し、実装と同一コミットに含める
- 実装後、完了報告・引き継ぎ・push・PR の前に、`/code-review` で実差分をセルフレビューする。レビューはローカルコミット済みの範囲に対して行う。`.claude/rules/common/code-review.md` の完了ゲート（リスク区分に応じた reviewer、ブロッキング指摘ゼロ、サイクル上限）を満たすまで完了扱いにしない。観点と指摘書式は `REVIEW.md` に従う。未検証領域は必要な検査または根拠を記録する
- 指定されたモデルと推論強度は無断で別モデルへ置換しない。対象環境で利用できない場合は変更を止め、不足を報告する

## 変更の完了条件

- 要件に関係しない整形や依存更新を混ぜない。
- 変更したコード、テスト、設定の関係を追跡できる状態にする。

## 共通ルール

次のファイルを作業前に読む（Claude Code は `.claude/rules/` から自動で読み込む）。手順が AGENTS.md と食い違うときは AGENTS.md を優先する。ただし `core-rules.md` の最優先ルール・外部アクションの境界・DB破損防止はそのまま適用する（push・PR・merge の承認は AGENTS.md と `.claude/rules/common/git-workflow.md` が正本で、人間の承認が必要）。

- `.claude/rules/core-rules.md`
- `.claude/rules/spec-md.md`
