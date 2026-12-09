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

- block-no-verify:
  - コマンドをトークン分割し、`git` のグローバルオプション（`-C`, `-c`）や `&&` `;` `|`、`bash -c`、`eval`、`$(...)`、プロセス置換、`$'...'` / `$"..."`、`time -p` を辿る。`--no-verify`（省略形含む）、`git commit` の `-n`（`-nm` など結合フラグ含む）を拒否する。`git push -n`（dry-run）や `-m` の値は拒否しない。
  - hook の無効化を拒否する: `-c core.hooksPath`、`GIT_CONFIG_KEY_n=core.hooksPath`、`GIT_CONFIG_PARAMETERS`、`git config core.hooksPath` の書き込み、`GIT_CONFIG_GLOBAL=` / `GIT_CONFIG_SYSTEM=`（空と `/dev/null` を除く）、`HOME=` / `XDG_CONFIG_HOME=` の差し替え（その呼び出しが検証 hook を持つサブコマンドのときだけ。子シェル・`eval`・パイプ先のシェルの中の `git` にも効く。コマンドを伴わない `HOME=/x;` は、以降のすべてのコマンドに効くものとして扱う。`read` / `printf -v` / `mapfile` / `declare -n` / `for` などで `HOME` / `XDG_CONFIG_HOME`（またはそれを指す名前参照）を書き換える形も同じ）。
  - 設定ファイル（リポジトリ・グローバル・システム）に永続化された `core.hooksPath` は、既知の検証 hook（`pre-commit` / `commit-msg` / `prepare-commit-msg` / `pre-merge-commit` / `pre-push` / `pre-rebase` / `applypatch-msg` / `pre-applypatch`）がそのディレクトリでどれも実行可能でなければ（一部だけ置いた構成は、置いていないサブコマンドでも許可）、無効なものとして `commit` / `push` / `merge` / `pull` / `rebase` / `cherry-pick` / `revert` / `am` を拒否する（`/dev/null` や存在しないパスも同様。husky のように検証 hook を置いたディレクトリは、シンボリックリンク経由でも許可）。
  - 対象リポジトリを特定できない形（`--git-dir` / `--work-tree`、`GIT_DIR=` / `GIT_WORK_TREE=`、引数なし（空文字列の引数を含む）の `cd` / `pushd` と `popd`、`pushd +N` / `pushd -n`、変数・`~`・グロブ・コマンド置換（引用符の中も）・ブレース展開を含む `-C` / `cd`、`eval` の中の `cd`。`pushd <dir>` は `cd` と同じく解決する）で上記の対象サブコマンドを実行するときは、永続化された設定を確認できないので拒否する。
  - シェル（`bash` / `sh` / `zsh` / `dash` / `ksh` / `csh` / `tcsh` / `fish` / `mksh` / `ash` / `ksh93` / `hush` / `rbash` / `rksh` / `busybox <applet>`）、`git`、`env` / `sudo` などのラッパーは、パス付き・大文字小文字違いも同じものとして扱う（macOS の APFS は大文字小文字を区別しないため）。
  - シェルへの here-string / heredoc / パイプ入力は、引数に関わらず検査する。`-c` の文字列がシェル・`source`・`eval`・`cat`・`read`・`mapfile`・`readarray`・`xargs`・`/dev/stdin`・`{}`・コマンド置換・コマンド位置の `$` を使うときは、`-c` でも検査する。パイプ前段は、単純な `echo`（`-n` / `-e` / `-E` 可）と引数なしの `cat`（heredoc / here-string の内容）だけ中身を解析する。`printf`、グループ、`( ... )` のサブシェル、ラッパー付き、ファイル引数付きの `cat`、`curl` など、中身を再現できない前段は、シェルへ渡るときだけ拒否する。`echo` の引数・here-string・heredoc に変数展開・コマンド置換（単一引用符の中の `$` を含む）があるときも拒否する。
  - `xargs` は、前段が単純な `echo` / 引数なしの `cat`、または here-string / heredoc のとき、その内容を引数にして実行するコマンドを組み立てて検査する。`-I<文字列>` / `-i` / `--replace` があれば、1 行 = 1 回の実行で、各トークンの置換文字列（既定 `{}`）を行（前後の空白を除いたもの）に置き換え、無ければ内容を空白・タブ・改行で語に分けて末尾に足す（内容の `;|&<>()` は区切りとして解釈しない）。前段が引数なしの `cat` なら、さらに前段をさかのぼる。`nohup` / `setsid` / `stdbuf` / `time` / `ionice` などのラッパー越しの `git` も対象。`echo` の内容は、`%b` で解釈した形と生の形の両方を検査する。前段を再現できない場合、実際に実行されるコマンドが検証 hook を持つサブコマンドの `git`・シェル・`eval` などなら止め、それ以外（`ls | xargs rm`、`git ls-files | xargs git add` など）は検査しない。
  - 代入（`env` などのラッパー越し、`+=`、配列要素、プロセス置換を含む）の値の中の置換の直後に空白なしで続く語（`x=$(true)echo git push ...`）は、代入の値の続きとして読み、本当のコマンドを次の語にする（バッククォートも同様）。`f=$(mktemp).json` のような通常の形は止めない。
  - 入力に、パーサの内部記号（`0x1d` / `0x1e` / `0x1f`）が含まれるときは、検査できないので拒否する。
- block-force-push: `main` / `master` への force（`-f`, `--force`, `--force-with-lease`, 結合フラグ, refspec の `+`）、`--mirror`、`--delete`、`:<branch>` を拒否する。`refs/heads/` / `heads/` 付き、`HEAD`、refspec 省略時の現在ブランチ（`git -C` / `cd` を反映）も判定する。`feature/main` のような別ブランチは拒否しない。
- pre-commit-ci: コミット対象（ステージ済み、`-a` の未ステージ変更、`git commit <path>` と `--pathspec-from-file` の指定パス、同じコマンド内の `git add` / `git stage`（`-f` の無視ファイルと `--pathspec-from-file` を含む）の対象、改名後のファイル）を検査する。`--pathspec-from-file` が標準入力や読めないファイルのときは、追跡済みの変更すべてを対象にする。相対パスは入力 JSON の `cwd` を基準に解決する。`git commit` を含まないコマンドは検査しない。`web/` は `prettier --check`、`dbml-studio/` は `pnpm run check`（prettier 未導入のため）。パスは `-z` で扱い、出力は `mktemp` の一時領域に置く。
- detect-secrets: 行ではなく値単位で判定する。引用符付き・バッククォート・クォート無しの `.env` 形式を検出し、環境変数参照（`process.env`、CI の `secrets.*` / `vars.*` など）、`<...>` や `your-*` などのプレースホルダ、UI ラベル（空白・非 ASCII・先頭大文字の 1 語）の値は許可する。出力に値は表示しない。`.env` 形式の値は、空白の直前の `#` だけをコメントとして扱う。CI の `secrets.*` などの参照は、識別子らしい名前だけを許可する（16 文字以上の 16 進文字列は実値として検出する）。対象外は `.env.example`、Markdown（`.md` / `.mdx`）、プロジェクト直下の `.claude/hooks/tests/**`（fixture にダミー値を含むため。`..` を含むパスと、任意位置の同名ディレクトリは除外しない）。

いずれもシェルの完全な再実装ではなく、変数展開やエイリアス経由の迂回までは追わない（ガードレール用途）。再帰解析（`bash -c`、`eval`、`$(...)`、パイプ前段、`xargs` の組み立てなど）で生成した文字列が合計 40000 文字を超える、またはネストが 4 段を超えるときは、検査できないものとしてブロックする（タイムアウトは rc=2 にならず保護対象コマンドが通ってしまうため）。直接実行の `command -p`、`sudo -E -u root`、`timeout --kill-after 1 5` などのラッパーと値付きオプションは、ラッパーごとの表で読み飛ばす。

既知の限界（検査できず、通る形）:

- シェル以外のインタプリタ（`python -c`、`perl -e`、`awk` など）が標準入力から読んだ内容を実行する形
- `git` の引数が標準入力由来の形（`bash -c 'git $(cat)' <<< 'commit --no-verify'`）
- 変数やコマンド置換の結果を `git` の引数に渡す形（`x=--no-verify; git commit -m x $x`）。シェルへ渡る `echo` / heredoc の中の展開は拒否するが、直接の `git` 呼び出しの引数は追わない
- 前段が `printf` などで、実行されるコマンドが hook 対象でない `xargs`（`printf x | xargs rm`）。サブコマンドを前段から渡す `printf 'push -f origin main' | xargs git` は止める。`| bash` と違い、`ls | xargs rm` を止めないために、前段を再現できなければ検査しない
- `git` を実行するシェルの `GIT_DIR` などを、別の Bash 呼び出しで `export` する形、ブレース展開（`git commit {--no-verify,}`）
- 置換の後ろに続く `git` の引数（`git commit -m x $(true) -n`、`git push $(true) -f origin main`）。置換の前後でセグメントが分かれるため、直接の `git` 呼び出しの引数としては検査しない
- `git -c alias.c=commit c -n` のような、別名で付けたサブコマンド
- 値付きオプションを持つラッパー（`env -u FOO`、`env -C .`、`sudo -u root`、`nice -n 5`）の後ろの、置換の直後に語が続く代入（`env -u FOO x=$(true)echo git commit -n`）
- `printf -vHOME`（値を詰めた形）、`declare -n r; r=HOME`、`let HOME=1`、`(( HOME = 1 ))`、`set -a; : ${XDG_CONFIG_HOME:=/x}` など、`HOME` / `XDG_CONFIG_HOME` を書き換える、組み込みコマンド以外の形
- ファイルから読む `xargs -a /tmp/cmds git`、`xargs git < /tmp/cmds`
- hook が SIGKILL / OOM で強制終了された場合（EXIT trap は走らない）
- 実行可能なファイルが `core.hooksPath` のディレクトリにあれば、中身が空でも有効とみなす（事故を防ぐ用途で、悪意ある偽装は対象外）

運用上の誤ブロック（fail-closed 側に倒れる形）:

- 前段が再現できないパイプを、`-c` の文字列がコマンド置換・シェル名などを含むシェルへ渡す形（`git log | bash -c 'echo $(date)'`、`git log | sh -c 'grep -c fish'`）
- 変数展開を含む `echo` を、シェルや `xargs git` へ渡す形（`echo "$x" | bash`）
- 対象リポジトリを変数・コマンド置換で指定する `git -C "$D" commit`、`cd $(git rev-parse --show-toplevel)/web && git commit`、空文字列の引数の `cd "" && git commit` など（hook 対象のサブコマンドのみ）
- 前段を再現できないパイプの先の `xargs git commit`（`git ls-files | xargs git commit` など。`xargs git add` などは止めない）
- `HOME` / `XDG_CONFIG_HOME` を書き換える組み込みコマンドの検査は、引数に名前があるかだけを見る（`printf 'HOME=%s' "$HOME"; git commit`、`printf '%s\n' HOME; git commit`、`for x in HOME; do ...; done; git commit` なども拒否する）
- 引数の位置の代入風の語の中の置換の直後に語が続く形（`git commit -m $(true)x=$(true)y`。`make VAR=$(pwd)/x`、`echo x=$(true)y` のように、`git` を含まないコマンドも止まる）
- `case` を含む入力で、対のない `)`（`case` パターンか置換の閉じ）の直後に `#` が続く形（`x=$(case a in a) echo;; esac)#c ...`、トップレベルの `case a in a)#c`）は、閉じの括弧を判別できないので拒否する。`case` を行継続で分けた形も同じ。`case` を含む入力で、`)` の直後に区切り以外が続く形（`x=$(case a in a) :;; esac)echo git commit ...`、`case $f in *.ts)echo x;; esac` のように空白のないパターンも）も拒否する。算術式の `$(( (n+1)/2 ))` や extglob の `@(a|b)*` の閉じ括弧の直後も、`case` を含む入力では同じ扱いになる
- 合計 40000 文字を超える展開（約 40K を超える `$(cat <<'EOF' ... EOF)` のコミットメッセージなど）

`secret-scan.awk` の許可条件（誤検知を減らすための設計判断で、見逃しを許容している）:

- 先頭大文字 1 語・空白を含む値は UI ラベルとして許可する
- `secrets.` / `vars.` / `env.` / `github.` / `inputs.` / `matrix.` / `needs.` / `steps.` の後に識別子らしい名前が続く値は、CI の式の参照として許可する
- `TOKEN==...` のように値が `=` で始まる形は、比較演算として検出しない

## agents 一覧

planner, planner-deep, code-explorer, ocr-delegate-reviewer, ocr-excluded-reviewer, security-reviewer, database-reviewer, performance-optimizer, tdd-guide, build-error-resolver, code-simplifier, doc-updater, git-publisher, git-checkpoint

## 数のドリフト防止

- 上表の数は `/sync-claude-md`（`.claude/workflows/sync-claude-md.md`）で実装と突き合わせる
- ハーネス構成を変えたらこの README を同一コミットで更新する（正本: `.claude/rules/common/doc-sync.md`）
