# コードレビュー（OCR）とレビュー指摘の対応

レビュー、完了報告、push、PR の前に読む。

コードレビューは Open Code Review（`@alibaba-group/open-code-review`、`ocr`）で行う。他のレビュー手段では代替しない。OCR の実行モードは次の順で選ぶ。

1. **API モード（OCR の Native mode、`ocr review`）**: OCR がファイル選定・ルール解決・レビューを行い、OCR 自身がプロバイダーの API でモデルを呼ぶ。実装中のツールに応じて次のプロバイダーとモデルを指定する。
   - Claude Code で実装中: `--provider anthropic --model claude-opus-5-5`
   - Codex で実装中: `--provider openai --model gpt-6.2-sol`
   - Codex では、サブエージェントの権限は親セッションの権限で上書きされ、既定の権限ではネットワークに届かない。そのため `ocr review` を実行するときだけ、追加権限（`sandbox_permissions: "with_additional_permissions"`、`additional_permissions` の `network.enabled: true` と `file_system.write` に `~/.opencodereview` を展開した絶対パス）を求め、ユーザーの承認を得る。承認されないとき、または承認できない実行（無人実行など）では、プロバイダーモードを使う。セッション全体の権限は広げない。
2. **プロバイダーモード（OCR の Delegation mode、`ocr delegate`）**: API モードが使えないとき（API キーやプロバイダーが未設定、認証エラー、Codex で追加権限が承認されないか承認できない実行のとき、その他 `ocr review` が失敗したとき）に切り替える。`ocr` はファイル選定とルール解決だけを行い、レビュー本体は `ocr-delegate-reviewer` 自身のモデルが行う。切り替えた理由をレポートに書く。

API キーはユーザーが事前に `ocr config` で設定する。エージェントは API キーの入力・設定や、`ocr config` への秘密情報の書き込みをしない。キーが未設定なら、設定を求めずにプロバイダーモードへ切り替える。`ocr scan` は使わない。

- 実行するエージェント: ocr の対象ファイルのレビューは専用エージェント `ocr-delegate-reviewer` に委譲する。Claude Code は `.claude/agents/`（Claude Opus 5.5 / medium）、Codex は `.codex/agents/`（gpt-6.2-sol / medium）。Gemini CLI は `.gemini/agents/`（Gemini 3.8 Flash / medium）、Antigravity は `agy --model gemini-3.8-flash-medium --mode plan --sandbox` で、どちらもプロバイダーモードだけを使う。エージェントが使えない環境では実行中のモデルのまま実行してよく、その場合はレポートに使ったモデルを明記する。
- 入口: Claude Code は `/code-review` が `ocr-delegate-reviewer` と `ocr-excluded-reviewer` を起動する。プロバイダーモードの手順は `open-code-review-delegate` スキル（Claude Code ではプラグインの `/open-code-review:delegate-review` も可。Codex・Gemini CLI・Antigravity は `.agents/skills/open-code-review-delegate/SKILL.md`）。
- 対象の指定: 作業ツリーは引数なし、PR 範囲は `--from <base> --to <head>`、単一コミットは `--commit <hash>`。`ocr review`・`ocr review --preview`・`ocr delegate preview`・`ocr delegate rule` に同じ指定を渡す。
- API モードの実行例: `ocr review --from <base> --to <head> --provider anthropic --model claude-opus-5-5 --background-file REVIEW.md --format json --audience agent`。除外ファイルは同じ範囲の `ocr review --preview --format json` で `will_review: false` のものを確認する。
- クラウド環境（Claude Code Cloud / Codex Cloud など、`ocr` が導入済みとは限らない環境）では、レビューの前に必ず `npm i -g @alibaba-group/open-code-review` を実行し、`ocr --version` で導入を確認する。ローカルでは `ocr` が無いときだけ導入する。導入に失敗したらレビューを完了扱いにせず、理由を報告する。
- OCR のレビュー対象外のファイル（どちらのモードでも OCR が除外したファイル。Markdown などの文書、未対応拡張子）は、専用エージェント `ocr-excluded-reviewer`（Claude Code は `.claude/agents/`（Claude Sonnet 5.5 / medium）、Codex は `.codex/agents/`（gpt-6.1-terra / medium）、Gemini CLI は `.gemini/agents/`（Gemini 3.8 Flash / medium））が差分を直接読んでレビューする（記述の誤り、既存の仕様・実装・他の文書との矛盾、古い記述の残り、リンク切れ、手順の再現性）。除外ファイルを未レビューのまま完了扱いにしない。
- API モードの指摘は、`ocr-delegate-reviewer` が該当ファイル・行を読んで妥当性を確認し、`REVIEW.md` の書式（`path:line`・重大度・失敗シナリオ）に直して報告する。
- レポートでは、使ったモード（API / プロバイダー）、「ocr の対象」、「モデルが直接レビューした文書」を分けて示し、後者も網羅状況（`reviewed` / `skipped`）に含める。
- 指摘は該当ファイル・行を読んで妥当性を確認してから修正する。

汎用レビューは OCR レビューが担い、`REVIEW.md` の観点と指摘書式を適用する。`security-reviewer`・`database-reviewer` は、`.claude/rules/common/code-review.md` のリスク区分に従って OCR と並列で実行する。

## レビュー指摘の対応

- high（Critical を含む）の指摘は、同じ PR で対応する。
- medium と low の指摘は、対応が小規模なら同じ PR に含める。中規模以上なら issue にする。
- 他のルールの指摘分類と食い違う場合は、この項目を優先する。
