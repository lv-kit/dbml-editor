# .claude/ — Claude Code ハーネスの地図

dbml-editor のエージェントハーネス。入口は `CLAUDE.md`（正本は `AGENTS.md` と `.claude/**`）。

## 外部依存

- **jq**（hooks が JSON 解析に使用。ブロック系 hook は jq 未導入・入力 JSON 不正・予期しない異常終了のとき exit 2 で拒否する（fail-closed）。警告系 hook は skip する）
- **pnpm**（パッケージマネージャ・統一）
- semble MCP（コード検索・第一選択）/ Svelte MCP（Svelte ドキュメント）

## ディレクトリ

| パス | 内容 | 数 |
|---|---|---|
| `rules/common/` | 横断規約の正本 | 11 |
| `rules/svelte/` `rules/typescript/` | スタック別規約 | 2 |
| `hooks/` | ガードレール（PreToolUse/PostToolUse）。共有ライブラリは `hooks/lib/`、シェルテストは `hooks/tests/`（`bash .claude/hooks/tests/run-all.sh`） | 11 |
| `agents/` | subagent 定義（設計/レビューは Opus、実装/検査/公開は Sonnet 5 medium） | 14 |
| `commands/` | スラッシュコマンド（薄いエントリ） | 13 |
| `workflows/` | 各コマンドの詳細手順 | 6 |
| `skills/` | 知識モジュール（description 自動ロード） | 25 |
| `contexts/` | dev / research の2モード | 2 |
| `scripts/` | ミラー同期スクリプト | 1 |
| `settings.json` | hook 配線・permissions・env | — |

## hooks 一覧（機械防御）

| 分類 | hook |
|---|---|
| ブロック（Claude Code の PreToolUse） | block-no-verify, block-force-push, detect-secrets, block-db-prod-connection（共通レイヤは `hook-lib.sh`） |
| 確認 | warn-db-destructive（DB 破壊的コマンドの確認を求める） |
| 警告 | config-protection, warn-console-log, warn-scope-creep, require-plan-for-large-task, post-edit-file-size |
| セッション開始 | setup-git-hooks（`core.hooksPath` を `.githooks` に固定する） |
| git 自体が実行する（`.githooks/`） | pre-commit（検査）、pre-push（保護ブランチの履歴書き換えと削除の拒否） |

防御は 3 層に分ける。コマンド文字列を解釈して迂回を追う方式は、シェルの文法が組み合わせ爆発するため収束しないので採用しない。

1. **GitHub の branch protection**（リポジトリ設定。`main` の force push 禁止・削除禁止・PR 必須）。コード外の設定で、管理者が行う
2. **`.githooks/`**: git 自体が実行するので、Claude Code・Codex など、どのツールから実行しても効く。`core.hooksPath` は SessionStart の `setup-git-hooks` が `.githooks` に固定する（手動で設定するときは、PreToolUse の block-no-verify が `core.hooksPath` の書き換えを拒否するので、Claude Code の Bash ではなく自分のターミナルで `git config core.hooksPath .githooks` を実行する）。`.githooks` はセッション開始時に自動で実行対象になるため、PR レビューでは `.githooks/` の変更を、コードの実行面として扱う。ローカルの `core.hooksPath` は毎セッション `.githooks` に戻す。グローバルの `core.hooksPath` や `.git/hooks` の hook を使っている場合、このリポジトリではそれらが実行されなくなる
   - pre-commit: ステージ済みの変更だけを検査する。`web/` の `.ts` / `.js` / `.svelte` / `.json` / `.css` / `.md` は `prettier --check`（先頭が `-` のパスはオプションとして解釈されないよう `./` を前置きする）、`dbml-studio/` の `.ts` / `.js` / `.svelte` を含むときは `pnpm run check`。それ以外の拡張子（`.sql` や `Dockerfile` など）と Rust は検査しない。pnpm や `node_modules` が無い環境では、失敗してコミットを止める（先に `pnpm install` を実行する）
   - pre-push: `main` / `master` / `develop` への push のうち、履歴の書き換え（non-fast-forward）と削除を拒否する
3. **Claude Code の PreToolUse hook**: 行継続（バックスラッシュ + 改行）とバックスラッシュを取り除き、引用符の中身を除き、`;` `&` `|` と改行で区切った `git` の呼び出し 1 つごとに、正規表現で判定するだけ。事故と明白な誤操作を止める層で、迂回は防がない

ブロック系 hook の判定:

- block-no-verify: `--no-verify`（省略形 `--no-v` 以降を含む）、`git commit` の `-n`（`-nm` など結合フラグを含む）、`-c` 指定や `GIT_CONFIG_KEY_n` / `GIT_CONFIG_PARAMETERS` による `core.hooksPath` の差し替え、`--config-env` による差し替え、`git config` による `core.hooksPath` の変更・削除と、`core` セクションの削除・改名（`remove-section` / `rename-section`。オプションの位置は問わない）を拒否する。`git config` の判定は、`git` の位置や、その前後のグローバルオプション・ラッパー（`sudo` / `find -exec` など）を解釈せず、区切りの中で最初に語として完全一致する `config` の後ろの語だけを見る。`core.hooksPath` に触れるときは、拒否する形を列挙せず、許可する形を限定する: 場所・形式のオプション（`--global` / `--local` / `--system` / `--worktree` / `--show-origin` / `--type=` など）と読み取りの操作（`--get` / `--get-all` / `--get-regexp` / `--list` / `-l` / `get` / `list`）に続けて、名前 1 つだけを書いた形だけを許可し、名前の後ろに語がある形（値・`--get`・`config` など）はすべて拒否する。`git commit -m "fix -n"` のように引用符の中にある文字列、`git push -n`（dry-run）、`git log -n 3` は拒否しない
- block-force-push: `main` / `master` / `develop` への force（`-f` / `--force` / `--force-with-lease` / 結合フラグ）、`+refspec`、`--mirror`、`--all` / `--branches` の force、削除（`--delete` / `:main`）を拒否する。ブランチ名を省略した force push と、`HEAD` / `@` を指定した force push は、現在のブランチが保護ブランチなら拒否する（`-o` / `--push-option` の値は refspec として数えない）。`feature/main` のようなブランチ名は保護対象にしない。`git push -n` は検査しない
- detect-secrets: 行ではなく値単位で判定する。引用符付き・バッククォート・クォート無しの `.env` 形式を検出し、環境変数参照（`process.env`、CI の `secrets.*` / `vars.*` など）、`<...>` や `your-*` などのプレースホルダ、UI ラベル（空白・非 ASCII・先頭大文字の 1 語）の値は許可する。出力に値は表示しない。`.env` 形式の値は、空白の直前の `#` だけをコメントとして扱う。CI の `secrets.*` などの参照は、識別子らしい名前だけを許可する（16 文字以上の 16 進文字列は実値として検出する）。対象外は `.env.example`、Markdown（`.md` / `.mdx`）、プロジェクト直下の `.claude/hooks/tests/**`（fixture にダミー値を含むため。`..` を含むパスと、任意位置の同名ディレクトリは除外しない）。

いずれも、変数展開・エイリアス・別のインタプリタ経由の迂回までは追わない（ガードレール用途）。block-no-verify・block-force-push・detect-secrets は `lib/fail-closed.sh`、block-db-prod-connection は `hook-lib.sh` で、jq 未導入・入力 JSON 不正・予期しない異常終了のとき exit 2 で拒否する（fail-closed）。

既知の限界（PreToolUse hook では止められない形。実行時の層 1・2 で補う）:

- `bash -c "git commit --no-verify"`、`eval`、ヒアドキュメント・パイプ経由でシェルへ渡したコマンド（引用符の中身を見ない）
- 変数・コマンド置換・`xargs` 経由の引数（`x=--no-verify; git commit -m x $x`）
- 別名（`git -c alias.c=commit c -n`）、`HOME=` / `GIT_CONFIG_GLOBAL=` の差し替え、`--git-dir` / `GIT_DIR=` による別リポジトリの指定
- 別の Bash 呼び出しで設定した環境変数や `git config`
- `git config --add include.path <file>` のように、取り込んだファイルの中で `core.hooksPath` を設定する間接的な差し替え
- 引用符の除去が、エスケープ・コメント・heredoc を区別しないために、ずれて見逃す形（`git commit -m "a\"" --no-verify "b"`、引用符の外の `\"` が対になる `echo \"; git commit --no-verify; echo \"`、コメントや heredoc の中のアポストロフィが、後ろの引用符と対になる形）
- 値が空の `core.hooksPath` の設定（引用符の中身を見ないので、値の語が 0 個になる）
- block-force-push が現在のブランチを調べるときは、入力 JSON の `cwd` だけを使う（`git -C <dir> push -f` や `cd <dir> && git push -f` は反映しない）
- `git --no-verify` は git 自体が hook を飛ばすので、`.githooks` では防げない。PreToolUse の正規表現だけが頼り

運用上の誤ブロック:

- 引用符の外に、`--no-verify` や `core.hooksPath` を含む文字列を書いたとき（`echo --no-verify` は許可、`git log --grep --no-verify` は拒否）。引用符の中は見ないが、`-c` の値と `GIT_CONFIG_*` だけは引用符の中も見るため、コミットメッセージなどの引用符の中にそのまま書いた `-c core.hooksPath` も拒否する
- `git config --type path core.hooksPath` や `git config --get core.hooksPath <デフォルト値>` のように、許可する形に当てはまらない照会は拒否する（`--type=path` の形、デフォルト値なしの `--get` なら許可）
- 引用符の中身を除くので、複数行にまたがる引用符の途中に区切り文字があるコマンドは、区切りの位置がずれることがある
- `git push -f origin "main"` のように、ブランチ名を引用符で囲んだ force push は、ブランチ名を認識できない（現在のブランチが保護ブランチなら拒否する。そうでなければ pre-push と branch protection が止める）
- `git commit -m x -- -n`（pathspec）や `echo git commit -n` のように、実際には検証 hook を飛ばさない形でも、`-n` を拒否することがある

`secret-scan.awk` の許可条件（誤検知を減らすための設計判断で、見逃しを許容している）:

- 先頭大文字 1 語・空白を含む値は UI ラベルとして許可する
- `secrets.` / `vars.` / `env.` / `github.` / `inputs.` / `matrix.` / `needs.` / `steps.` の後に識別子らしい名前が続く値は、CI の式の参照として許可する
- `TOKEN==...` のように値が `=` で始まる形は、比較演算として検出しない

## agents 一覧

planner, planner-deep, code-explorer, ocr-delegate-reviewer, ocr-excluded-reviewer, security-reviewer, database-reviewer, performance-optimizer, tdd-guide, build-error-resolver, code-simplifier, doc-updater, git-publisher, git-checkpoint

## 数のドリフト防止

- 上表の数は `/sync-claude-md`（`.claude/workflows/sync-claude-md.md`）で実装と突き合わせる
- ハーネス構成を変えたらこの README を同一コミットで更新する（正本: `.claude/rules/common/doc-sync.md`）
