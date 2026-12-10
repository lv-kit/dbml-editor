# 実装ルール

> 全 AI ツール共通の実装規約の正本。各ツールの入口（`CLAUDE.md` / `GEMINI.md` / `.cursorrules`）は参照のみで再掲しない。


セキュリティのレビューと修正は防御目的に限る。ユーザーが名指しで依頼した場合を除き、依頼、委譲、引き継ぎ（`ocr` の `--background` と `--background-file` を含む）、自分の作業と報告のいずれでも、攻撃手順・攻撃用の入力値・PoC を書かない。テストは、攻撃用の値ではなく不正と分かる最小限の値を使い、修正後に満たすべき振る舞い（拒否、無害化、秘匿、上限など）を確認する。入力値を書かないことを理由に、指摘を落としたり格下げしたりしない。

## 機能紹介の更新

機能を追加・変更するときは、リポジトリ内の LP、機能説明ページ、営業資料への影響を確認し、記載の追加・修正が必要な場合は実装と同じ PR に含める。公開済みの内容が実装と一致するようにし、未実装の機能を実装済みとして記載しない。

## 正本マップ（重複禁止・矛盾時はここが優先）

| 領域 | 正本 |
|---|---|
| 実装規約全般（本ファイルの各節） | `AGENTS.md`（このファイル） |
| コミット規約 | `.cursorrules` |
| Git / ブランチ / PR 手順 | `.claude/rules/common/git-workflow.md` |
| コード検索ツール選択 | `.claude/rules/common/code-search.md` |
| セキュリティ・認証監査 | `.claude/rules/common/security.md` |
| ドキュメント同期 | `.claude/rules/common/doc-sync.md` |
| UI/UX デザインスキル適用 | `.claude/rules/common/ui-design.md` |
| スタック別詳細 | `.claude/rules/svelte/` `.claude/rules/typescript/` |
| 管理セッション（タスク分解・検証） | `.codex/`（README 参照） |

## 参照順（一括で読まない）

`AGENTS.md` → 変更対象別に `.claude/rules/**` の該当ファイルだけ → 管理タスクのときのみ `.codex/**`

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

## プロジェクト境界

- `web/` は SvelteKit の Web アプリ、`dbml-studio/` は Tauri のデスクトップアプリとして扱う。
- ブラウザ固有、Tauri 固有、サーバー固有の API を共有モジュールに持ち込まない。
- サーバー専用の処理は `web/src/lib/server/` または `+page.server.ts`、`+server.ts` に置く。クライアントから認可、秘密情報、DB へ直接アクセスしない。
- 複数箇所で再利用する純粋なドメインロジックは、依存の少ない `src/lib/` モジュールへ抽出する。アプリ間で同一ロジックを変更する場合は、片方だけを修正して仕様差分を作らない。

## TypeScript と設計

- TypeScript を使い、`any`、無根拠な型アサーション、`@ts-ignore` は使わない。外部入力は `unknown` として検証してから型を絞り込む。
- 名前は役割を表す完全な英単語にする。略語、文脈依存の `data`、`utils`、`helper`、`handle` のような曖昧な名前を公開 API に使わない。
- 1 モジュールは 1 つの責務にする。ファイルが大きくなり、独立して説明できる責務がある場合は分割する。
- 関数は入力、出力、副作用を明確にする。副作用は境界に寄せ、パース、検証、権限判定、変換は可能な限り純粋関数にする。
- コメントは「なぜ」を補足するときだけ記述する。コードを言い換えるコメント、放置された TODO、未使用コードを残さない。
- deprecated API は使わない。

## Svelte と UI

- Svelte コンポーネントは表示、入力、状態、外部連携を混在させすぎない。独立してテストできるロジックは `.ts` へ分離する。
- UI は既存の shadcn コンポーネントを優先し、Tailwind CSS を使う。色は既存トークンを再利用し、コントラストを確保する。
- 画面・コンポーネントを実装・変更するときは、`.claude/rules/common/ui-design.md` のデザインスキルと自己チェックを適用する。
- イベントから取得する値とフォーム値は、境界で型と内容を検証する。

## テストと検証

- 挙動を変更する実装は、先に失敗するテストを追加または更新してから実装する。
- バグ修正には再発テストを付ける。認可、入力検証、データ更新には正常系と拒否・失敗系を含める。
- パッケージマネージャーは pnpm に統一する。`npm`、`bun`、`yarn` のコマンド、ロックファイル、設定を新たに追加しない。
- コード変更後は対象テスト、`pnpm run check`、`pnpm run lint`、全テストを実行する。
- `web/` を変更した場合は `web/` で `docker compose up --build` を実行し、コンテナ内で検証する。UI を変更した場合は、日本語フォントを確認したうえで Playwright のスクリーンショットを撮影する。
- 動作確認・テストのために自分が起動した Docker コンテナは、使い終わったら必ず停止し、Volume も削除する（`docker compose down -v`。`-f` 指定で起動したときは同じ引数を付ける）。対象はこのタスクで自分が起動した compose プロジェクトだけ。ユーザーが先に起動していたコンテナ・Volume や他プロジェクトのものは停止・削除せず、`docker system prune` / `docker volume prune` は使わない。

## コードレビュー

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

## 仕様と docs の更新

仕様書（`SPEC.md` など）・設計書・README などの docs には、現在の仕様だけを書く。

- issue や要望で仕様が変わるときは、同じ変更の中で関連する docs の該当箇所を新しい仕様に書き換え、不要になった旧仕様は削除する。追記して積み上げない。
- issue 番号・日付・変更履歴・「以前は〜だった」を docs 本文に書かない。経緯は issue・PR・コミットメッセージに残す。
- issue の内容（番号、タイトル、本文、コメントの要約、リンク）を仕様書へ転記・引用・参照しない。
- 仕様が変わらないときは docs を変更しない。
- 変更のたびに、関連する docs が現在のコードと一致しているかを確認する。

## 変更の完了条件

- 要件に関係しない整形や依存更新を混ぜない。
- 変更したコード、テスト、設定の関係を追跡できる状態にする。

---

## Svelte MCP

Svelte または SvelteKit に関する作業では、最初に `list-sections` を実行し、関連する全セクションを `get-documentation` で取得する。Svelte コードを書いた場合は `svelte-autofixer` を問題がなくなるまで実行する。プロジェクト内のファイルを書いた場合は Playground link を生成しない。

## Worktree・PR・merge の運用

push・PR・merge の承認ルールの正本は `.claude/rules/common/git-workflow.md`。AIエージェントは、次の2点に従う。

1. **worktree は後始末する。** 作業用に作成した git worktree は、作業を終了したとき、またはその PR を merge したときに削除する（`git worktree remove <path>`、不要になったローカルブランチの削除、`git worktree prune`）。未コミット・未 push の変更が残っているときは、削除せずユーザーへ報告する。
2. **push・新規 PR・merge は人間の承認を得る。** コミットは承認不要。push と新規 PR 作成は外部反映前に承認を得る。既存 PR の head への追加 push も、ワークフロー（`.claude/workflows/pr.md`）のとおり承認を得る。merge は自動で行わず、人間が判断する。

## 質問の形式

- ユーザーへの質問はすべて、ボタン、ラジオボタン、チェックボックスなど、タップで回答できる形式で行う。

## レビュー指摘の対応

- high（Critical を含む）の指摘は、同じ PR で対応する。
- medium と low の指摘は、対応が小規模なら同じ PR に含める。中規模以上なら issue にする。
- 他のルールの指摘分類と食い違う場合は、この項目を優先する。

## 共通ルール

次のファイルを作業前に読む（Claude Code は `.claude/rules/` から自動で読み込む）。手順がこの AGENTS.md と食い違うときは AGENTS.md を優先する。ただし `core-rules.md` の最優先ルール・外部アクションの境界・DB破損防止はそのまま適用する（push・PR・merge の承認は AGENTS.md と `.claude/rules/common/git-workflow.md` が正本で、人間の承認が必要）。

- `.claude/rules/core-rules.md`
- `.claude/rules/spec-md.md`
