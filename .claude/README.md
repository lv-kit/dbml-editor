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
| `hooks/` | ガードレール（PreToolUse/PostToolUse）。共有ライブラリは `hooks/lib/`、シェルテストは `hooks/tests/`（`bash .claude/hooks/tests/run-all.sh`） | 9 |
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
| ブロック | block-no-verify, block-force-push, detect-secrets, pre-commit-ci |
| 警告 | config-protection, warn-console-log, warn-scope-creep, require-plan-for-large-task, post-edit-file-size |

ブロック系 hook の判定:

- block-no-verify: コマンドをトークン分割し、`git` のグローバルオプション（`-C`, `-c`）や `&&` `;` `|`、`bash -c`、`eval`、`$(...)`、プロセス置換、`$'...'` / `$"..."`、`time -p`、シェルへの here-string / heredoc / パイプ入力（シェルが呼ばれたら引数に関わらず検査する。`-c` の文字列がシェル・`source`・`eval`・`cat`・`/dev/stdin`・`{}` などを使わないときだけ検査しない。パイプ前段が単純な `echo`（引数にコマンド置換が無いもの）と引数なしの `cat` のときだけ中身を解析。`( ... )` のサブシェル、`printf`、`{ ...; }` / `for` / `if` などのグループ、`command` / `env` などのラッパー付き、ファイル引数付きの `cat`、`curl` など、中身を正しく再現できない前段は、検査できないものとしてブロックする）と、`export` / `declare` による `GIT_CONFIG_*` の代入を辿る。`--no-verify`（省略形含む）、`git commit` の `-n`（`-nm` など結合フラグ含む）、`-c core.hooksPath`、`GIT_CONFIG_KEY_n=core.hooksPath`、`GIT_CONFIG_PARAMETERS`、`git config core.hooksPath` による上書きを拒否する。`git push -n`（dry-run）や `-m` の値は拒否しない。リポジトリ・グローバル・システムの設定ファイルに永続化された `core.hooksPath` が、ディレクトリでない（`/dev/null`、存在しないパス）か実行可能なファイルを含まないときは、検証 hook が無効なものとして `commit` / `push` / `merge` などを拒否する（husky のように実行可能な hook を置いたディレクトリへ向けるのは許可）。コマンドラインの `GIT_CONFIG_GLOBAL=` / `GIT_CONFIG_SYSTEM=` による設定ファイルの差し替え（`/dev/null` を除く）も拒否する。シェルは `bash` / `sh` / `zsh` / `dash` / `ksh` / `csh` / `tcsh` / `fish` / `mksh` / `ash` / `ksh93` / `busybox sh` を扱い、大文字小文字は区別しない（macOS の APFS は区別しない）。`xargs` は、前段が単純な `echo` / 引数なしの `cat` のとき、その内容を引数にして実行するコマンド（`-I{}` があれば `{}` へ 1 つの引数として）を組み立てて検査する。シェルへ渡る `echo` の引数、here-string、heredoc に変数展開・コマンド置換（単一引用符の中の `$` を含む）があるときは、中身を再現できないのでブロックする。
- block-force-push: `main` / `master` への force（`-f`, `--force`, `--force-with-lease`, 結合フラグ, refspec の `+`）、`--mirror`、`--delete`、`:<branch>` を拒否する。`refs/heads/` / `heads/` 付き、`HEAD`、refspec 省略時の現在ブランチ（`git -C` / `cd` を反映）も判定する。`feature/main` のような別ブランチは拒否しない。
- pre-commit-ci: コミット対象（ステージ済み、`-a` の未ステージ変更、`git commit <path>` と `--pathspec-from-file` の指定パス、同じコマンド内の `git add` / `git stage`（`-f` の無視ファイルと `--pathspec-from-file` を含む）の対象、改名後のファイル）を検査する。`--pathspec-from-file` が標準入力や読めないファイルのときは、追跡済みの変更すべてを対象にする。相対パスは入力 JSON の `cwd` を基準に解決する。`git commit` を含まないコマンドは検査しない。`web/` は `prettier --check`、`dbml-studio/` は `pnpm run check`（prettier 未導入のため）。パスは `-z` で扱い、出力は `mktemp` の一時領域に置く。
- detect-secrets: 行ではなく値単位で判定する。引用符付き・バッククォート・クォート無しの `.env` 形式を検出し、環境変数参照（`process.env`、CI の `secrets.*` / `vars.*` など）、`<...>` や `your-*` などのプレースホルダ、UI ラベル（空白・非 ASCII・先頭大文字の 1 語）の値は許可する。出力に値は表示しない。`.env` 形式の値は、空白の直前の `#` だけをコメントとして扱う。CI の `secrets.*` などの参照は、識別子らしい名前だけを許可する（16 文字以上の 16 進文字列は実値として検出する）。対象外は `.env.example`、Markdown、プロジェクト直下の `.claude/hooks/tests/**`（fixture にダミー値を含むため。`..` を含むパスと、任意位置の同名ディレクトリは除外しない）。

いずれもシェルの完全な再実装ではなく、変数展開やエイリアス経由の迂回までは追わない（ガードレール用途）。再帰解析（`bash -c`、`eval`、`$(...)`、パイプ前段など）で生成した文字列が合計 40000 文字を超える、またはネストが 4 段を超えるときは、検査できないものとしてブロックする（タイムアウトは rc=2 にならず保護対象コマンドが通ってしまうため）。直接実行の `command -p`、`sudo -E -u root`、`timeout --kill-after 1 5` などのラッパーと値付きオプションは、ラッパーごとの表で読み飛ばす。

既知の限界（検査できず、通る形）:

- シェル以外のインタプリタ（`python -c`、`perl -e`、`awk` など）が標準入力から読んだ内容を実行する形
- `echo ... | bash -c '$0' bash` のように、`$0` などの位置パラメータ経由で標準入力を実行する形、`bash -c 'xargs git'` のように `-c` の中の `xargs` が標準入力を引数にする形
- `git` の引数が標準入力由来（`bash -c 'git $(cat)'`）の形
- 別の Bash 呼び出しで設定した `GIT_DIR` の差し替えなど、設定ファイル以外で hook を無効にする形
- hook が SIGKILL / OOM で強制終了された場合（EXIT trap は走らない）
- `secret-scan.awk` の許可条件（先頭大文字 1 語・空白を含む値は UI ラベルとして許可、`secrets.` / `env.` などの接頭辞の後に識別子らしい名前が続く値は参照として許可、`TOKEN=#...` のように `=` の直後が `#` の値）。誤検知を減らすための設計判断

## agents 一覧

planner, planner-deep, code-explorer, ocr-delegate-reviewer, ocr-excluded-reviewer, security-reviewer, database-reviewer, performance-optimizer, tdd-guide, build-error-resolver, code-simplifier, doc-updater, git-publisher, git-checkpoint

## 数のドリフト防止

- 上表の数は `/sync-claude-md`（`.claude/workflows/sync-claude-md.md`）で実装と突き合わせる
- ハーネス構成を変えたらこの README を同一コミットで更新する（正本: `.claude/rules/common/doc-sync.md`）
