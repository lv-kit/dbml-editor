#!/usr/bin/env bash
# .claude/hooks/hook-lib.sh
# 2つのホストから同じ hook スクリプトを呼ぶための共通レイヤ。
# 単体では実行せず、各 hook から source して使う。
#
# | ホスト      | イベント   | shell の matcher  | コマンドの位置             | ブロック方法                |
# |-------------|------------|-------------------|----------------------------|-----------------------------|
# | Claude Code | PreToolUse | Bash              | .tool_input.command        | exit 2 + stderr             |
# | Antigravity | PreToolUse | run_command       | .toolCall.args.CommandLine | stdout {"decision":"deny"}  |
#
# Gemini CLI（Antigravity ではないもの。BeforeTool / run_shell_command）には guard hook を配線していないため、
# 対象外（#272）。.gemini/hooks.json は Antigravity 形式である。
# Antigravity は stdout が JSON 以外だと壊れるため、
# JSON を出す場面以外は stdout に一切書かない。

HOOK_NAME="${0##*/}"
HOOK_INPUT=""

# awk / grep / sed / tr をバイト単位で動かす。判定に使う正規表現は ASCII だけなので結果は変わらない。
# macOS の awk は UTF-8 のロケールで、多バイト文字の途中の1バイトを正規表現に照合すると
# `towc: multibyte conversion failure` で異常終了し、tr も `Illegal byte sequence` で失敗する。
# 字句解析は行を1バイトずつに分けて照合するため、日本語を含むコマンドで解析が落ち、
# block 系の hook が何も検知せずに素通りしていた（#239）。
export LC_ALL=C

# 検査できない環境（jq 欠落・入力が空や不正JSON・hook-lib.sh 自体の欠落）での
# 失敗の扱い。warn-* は誤検知で作業を止めないため fail-open（素通り）のままにする。
# 「常にブロック」の block-* は、source する前に HOOK_FAIL_CLOSED=1 を設定して
# fail-closed（ブロック）にする。環境不備でガードが黙って無効になるのを防ぐため。
#
# ここは jq が無い状況でも動く必要があるので、シェル組み込みだけで書く。
# Antigravity は stdout の {"decision":"deny"} でしか止められないため、生の入力に
# "toolCall" キーがあるかで出し分ける（JSON が壊れていても判別できる）。
# $1 は JSON に埋め込むので " や \ を含めない。
hook_fail_closed() {
  # 予備の USR1 で二重に拒否を出さない（Antigravity の stdout に deny の JSON が2つ並ぶ）
  trap '' USR1
  local reason="恒常ルール違反(fail-closed): $1 block 系 hook は検査できない状態では実行を許可しない。"
  case "$HOOK_INPUT" in
    *'"toolCall"'*)
      printf '{"decision":"deny","reason":"%s"}\n' "$reason"
      exit 0
      ;;
  esac
  echo "$reason" >&2
  exit 2
}

# 字句解析・走査（awk / tr）が異常終了したときの扱い。結果が空や途中までになるので、そのまま
# 判定すると block 系の hook が何も検知せずに素通りする（fail-open）。走査はコマンド置換や
# プロセス置換・パイプの中（サブシェル）で動き、そこで exit しても hook は止まらないため、
# 失敗の印を一時ディレクトリに残し、本体が hook_pass で通す直前に確かめて拒否する
# （block の判定に当たったときは、印に関わらずそのまま拒否する）。
# 印に変数は使えない（サブシェルの代入は本体へ戻らない）。シグナルで本体へ知らせる方式は、
# bash が trap をコマンド置換の構文解析の途中で実行して壊れることがあるため、印を作れない
# ときの予備にだけ使う。mkdir はシンボリックリンクをたどらず、既にあれば失敗するので、
# 同名のパスを置かれても他のファイルは書き換えない（印があるものとして拒否側に倒れるだけ）。
# warn-* は誤検知で作業を止めないため、従来どおり素通りにする。呼び出し側へは失敗（1）を返す。
HOOK_SCAN_FLAG="${TMPDIR:-/tmp}/hook-scan-failed.$$.${RANDOM}${RANDOM}"
hook_scan_failed() {
  if [ "${HOOK_FAIL_CLOSED:-0}" = 1 ]; then
    mkdir "$HOOK_SCAN_FLAG" 2>/dev/null || [ -d "$HOOK_SCAN_FLAG" ] || kill -USR1 "$$" 2>/dev/null
  fi
  return 1
}
# 判定に使う grep / sed。grep の終了コード 2（エラー）は、if の中では「一致なし」（1）と
# 区別されないため、そのままでは判定が空振りして block 系の hook が素通りする（#245）。
# 異常終了は hook_scan_failed で記録し、呼び出し側へは失敗（1）を返す。後段の grep -q が
# 一致して先に終わったときの SIGPIPE（141）は異常ではないので除く。
# hook が SIGPIPE を無視した状態で起動されると、上流は SIGPIPE で終わらず、書き込みエラー
# （EPIPE）で異常終了する（grep は 2）。終了コードでは本当の異常と区別できず、bash は起動時に
# 無視されていたシグナルを `trap - PIPE` でも既定動作へ戻せない（実測）。そのため、一致して
# 先に終わる grep -q の側で残りの入力を読み捨て、上流に EPIPE を起こさせない（#251）。
hook_grep() {
  local rc=0
  grep "$@" || rc=$?
  if [ "$rc" -eq 0 ] && [ -p /dev/stdin ]; then
    cat >/dev/null
  fi
  if [ "$rc" -ge 2 ] && [ "$rc" -ne 141 ]; then
    hook_scan_failed
    return 1
  fi
  return "$rc"
}
hook_sed() {
  local rc=0
  sed "$@" || rc=$?
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 141 ]; then
    hook_scan_failed
    return 1
  fi
  return 0
}
if [ "${HOOK_FAIL_CLOSED:-0}" = 1 ]; then
  trap 'hook_fail_closed "コマンドの字句解析に失敗した。"' USR1
  trap 'rmdir "$HOOK_SCAN_FLAG" 2>/dev/null' EXIT
fi

# block 系の hook が検査するコマンド文字列の上限（バイト）。走査は行を1バイトずつの配列へ
# 展開するため、巨大な入力ではメモリの上限に当たって awk が異常終了する（#242。gawk では
# 1MB の1行で 150MB の仮想メモリ上限を超える）。異常終了も hook_scan_failed で拒否するが、
# 環境に依らず同じ結果になるよう、上限を超えるコマンドは解析する前に拒否する。
# 生成 SQL を引数に渡す程度の長さ（数百KB）は通す。
HOOK_MAX_COMMAND_BYTES=524288
hook_reject_oversized() {
  # hook_load_command を使った hook は、追記された正規化版を除いた元の長さで見る。
  if [ "${HOOK_CMD_ORIG_LEN:-${#1}}" -gt "$HOOK_MAX_COMMAND_BYTES" ]; then
    hook_fail_closed "コマンドが長すぎて（${HOOK_MAX_COMMAND_BYTES} バイト超）検査できない。"
  fi
}

# stdin を読む。検査できない場合は、warn-* は警告だけ出して呼び出し側に素通りさせ
# （return 1）、block-*（HOOK_FAIL_CLOSED=1）は hook_fail_closed でブロックする。
hook_read_input() {
  HOOK_INPUT=$(cat)
  if ! command -v jq &>/dev/null; then
    echo "[hook:$HOOK_NAME] WARNING: jq is not installed; skipping. Install: brew install jq" >&2
    [ "${HOOK_FAIL_CLOSED:-0}" = 1 ] && hook_fail_closed "jq が無いため入力を解析できない。"
    return 1
  fi
  if [ -z "$HOOK_INPUT" ] || ! printf '%s' "$HOOK_INPUT" | jq -e 'type == "object"' >/dev/null 2>&1; then
    echo "[hook:$HOOK_NAME] WARNING: hook input is empty or not a JSON object; skipping." >&2
    [ "${HOOK_FAIL_CLOSED:-0}" = 1 ] && hook_fail_closed "入力が空または不正なJSONで解析できない。"
    return 1
  fi
  return 0
}

# DBクライアントCLI（ヒアドキュメントの受け手にもなる）と、ヒアドキュメント本体が
# 実際にコマンドとして実行される受け手（シェル・DBクライアント・スクリプト
# インタプリタ）の一覧。block-db-prod-connection.sh と warn-db-destructive.sh が共有する。
HOOK_DB_CLI_ALT='psql|pgcli|pg_dump|pg_dumpall|pg_restore|pg_basebackup|mysql|mycli|mysqlsh|mysqldump|mysqladmin|mariadb|mariadb-dump|mariadb-admin|mongo|mongosh|mongodump|mongorestore|redis-cli|usql|sqlite3|duckdb|sqlplus|sqlcmd|cockroach|clickhouse-client'
# 実行ファイルのパス（/usr/bin/psql 等）は全ての候補に付けてよい。
HOOK_INTERPRETER_ALT="([a-zA-Z0-9_./-]*/)?((ba|z|k|da)?sh|${HOOK_DB_CLI_ALT}|python[0-9.]*|ruby|node|php|perl|deno|bun|rails|rake)"

# ヒアドキュメント本体除去は「コミットメッセージやPR本文に紛れ込んだ例示コマンド」
# （`git commit -F - <<EOF`, `gh pr create --body-file - <<EOF`, `cat > notes.md <<EOF`等）
# の誤検知を防ぐためのものだが、`bash <<'EOF' ... psql postgresql://prod-db ... EOF`
# のようにヒアドキュメントの受け手がシェル/DBクライアントで、本体が実際に
# コマンドとして実行される場合は除去後の文字列だけでは検知できず見逃しになる。
# そのため、受け手がインタプリタ/DBクライアントである場合に限り、ヒアドキュメント
# 本体を含む元のCMDも判定対象にする（常に連結すると除去が無効になり誤検知する）。
# $1: 元のコマンド, $2: hook_strip_heredoc_body 済みの文字列。判定対象を出力する。
# [^\n] は正規表現の「改行以外」ではなく「\ と n の2文字」を除く、という意味に
# なる（POSIX角括弧式はエスケープシーケンスを解釈しない）。DBクライアントの
# 引数にnという文字が含まれると意図せず一致しなくなるため、区切り文字
# (;&|)を除く、という素直な条件にする。
# 受け手は前置（`bash <<EOF`, `psql app <<EOF`）だけでなく、`cat <<EOF | bash` の
# ようにパイプの後ろに置かれる場合もある。
# grepは1行単位で照合するため、[^;&]* が改行をまたいで一致することはない。
# 受け手の左境界には、サブシェル・コマンド置換の直後（`(bash <<X`、`$(bash <<X`、`` `bash <<X ``）の
# ( と ` も含める（#234）。受け手の直後に空白なしで書いたリダイレクト（`bash>log <<X`、
# `bash&>log <<X`、`cat <<X | bash>log`）の < > &> も受け手の右境界にする。
# 受け手と << の間、<<X とパイプの間の `2>&1` / `>&2` / `&>` の & は区切りではないので読み飛ばす
# （`bash 2>&1 <<X`、`cat <<X 2>&1 | bash`）。`|&` もパイプとして扱う。
# 受け手は、ヒアドキュメントの本体を除いた $2 で探す。データとして渡す本体（PR 本文など）の中の
# 例示（`(bash <<X`）を受け手と誤認すると、本体を判定対象に戻して誤検知するため。本体を実行する
# 受け手の宣言行（開始行）は $2 に残る。
hook_interpreter_heredoc_target() {
  local re="(^|[;&|(\`[:space:]])(${HOOK_INTERPRETER_ALT})(([[:space:]<>]|&>)([^;&|]|[<>]&|&>)*)?[[:space:]]*<<|<<([^;&]|[<>]&|&>)*\\|&?[[:space:]]*(${HOOK_INTERPRETER_ALT})([[:space:]<>]|&>|\$)"
  # 受け手のコマンド名はクォート・バックスラッシュで書かれても同じ実行ファイルに
  # なる（"psql" / p"s"ql / \psql）ので、照合用にそれらを除いた文字列で判定する。
  local unquoted
  unquoted=$(printf '%s' "$2" | tr -d "\"'\\\\") || hook_scan_failed
  if printf '%s' "$unquoted" | hook_grep -qE "$re"; then
    printf '%s\n%s' "$2" "$1"
  else
    printf '%s' "$2"
  fi
}

# クォートを残したまま判定する文字列（RAW）向けに、実行ファイルを変えない難読化を外す。
# 英数字の直前の \（\env → env）、空のクォート対（""env → env）、空白を含まないクォート断片
# （"git" / e"n"v / "core.hooksPath" → git / env / core.hooksPath）は、シェルが同じ語に
# 解決するが、前置きコマンド名や git の左境界判定を外すために使える。空白を含む
# クォート（alias 値やメッセージ本文）はそのまま残す。
# 正規表現ではなくクォートの開閉を追って処理する。`\"` のエスケープされたクォートと
# 次の閉じクォートを空の対と誤認して消すと（`"a \"" host=x "b c"` → `"a \ host=x "b c"`）、
# 後段がクォート範囲を取り違えて接続文字列を本文として消してしまうため。
# 閉じていないクォートはそこから先を生のまま残す（フェイルセーフ）。
# 行は文字配列へ展開して走査し、結果は連結せずにその都度出力する。macOS の awk は substr が
# 先頭から文字数を数え、文字列の連結も毎回全体を複製するため、長い行で二乗時間になる。
hook_strip_word_obfuscation() {
  printf '%s\n' "$1" | awk '
    # ch[from..to] をそのまま出力する
    function put(from, to,   k) { for (k = from; k <= to; k++) printf "%s", ch[k] }
    {
      if (NR > 1) printf "\n"
      n = split($0, ch, ""); i = 1
      while (i <= n) {
        c = ch[i]
        if (c == "\\") {
          d = (i < n) ? ch[i + 1] : ""
          if (d ~ /^[A-Za-z0-9_]$/) printf "%s", d; else printf "%s%s", c, d
          i += 2; continue
        }
        if (c == "\"" || c == "\047") {
          # 閉じクォートの位置 j を探す。中身（ch[i+1..j-1]）は連結せず、判定に要る性質だけを持つ
          j = i + 1; esc = 0; unsafe = 0
          while (j <= n) {
            e = ch[j]
            if (c == "\"" && e == "\\") { esc = 1; j += 2; continue }
            if (e == c) break
            if (e == " " || e == "\t" || e == "\"" || e == "\047" || e == "\\") unsafe = 1
            j++
          }
          if (j > n) { put(i, n); break }
          # 外すのは、中身が空でなく空白・クォート・バックスラッシュを含まないときだけ
          # （アポストロフィや引用符を含む中身を外すと後段がクォートの対応を取り違える）。
          # 空の対は語に隣接するとき（""env / e""nv）だけ消し、単独の "" は空の引数なので残す。
          prevch = (i > 1) ? ch[i - 1] : ""
          nextch = (j < n) ? ch[j + 1] : ""
          if (j == i + 1) {
            if (prevch ~ /[A-Za-z0-9_.\/-]/ || nextch ~ /[A-Za-z0-9_.\/-]/) { i = j + 1; continue }
            printf "%s%s", c, c; i = j + 1; continue
          }
          if (esc || unsafe) put(i, j); else put(i + 1, j - 1)
          i = j + 1; continue
        }
        printf "%s", c; i++
      }
    }' || hook_scan_failed
}

# 文字列を出力するだけのコマンド（echo / printf / grep、git commit などのメッセージを取る
# サブコマンド、gh pr / issue / release）の引数を落とす。`echo psql -h prod-db` や
# `git commit -m 'docker run -e PGSERVICE=prod'` の引数はデータで、DB へは接続しないため。
# 落とすのは、そのコマンドが引数を実行しないと確実に言える形だけにする。次のどれかに
# 当たるときは何も落とさず入力をそのまま返す（判定は従来どおり全体にかかる）。
#   - コマンド置換・バッククォート・${...}・$_・括弧（サブシェル、プロセス置換、関数定義）
#   - ヒアドキュメント・here-string、$'...'、語頭の #（コメント）、閉じていないクォート
#   - コマンド位置の予約語（if / for / { など）と、名前の解決や実行を変える組み込み
#     （alias / eval / source / export など）、先頭の代入・リダイレクト
# 個々のコマンドは、次を全て満たすときだけ引数を落とす。
#   - 先頭の語が、クォートもエスケープも無い echo / printf / grep / rg / cat / head / tail / wc / ls /
#     which / git / gh（sed / awk は引数をコマンドとして実行できる（sed の e、awk の system()）ので含めない）
#   - git は `-C <dir>` だけを挟んだ commit / tag / notes / log / show、gh は pr / issue / release
#     （`git bisect run`、`git -c alias.x=...`、`gh alias set --shell` は引数を実行しうる）
#   - 直後の区切りがパイプでない（`echo psql -h prod-db | bash` は実行される）
#   - リダイレクトは `2>&1` / `>/dev/null` の類だけ（ファイルへ書いて後で実行する形を残す）
#   - `printf -v` と git の `--output` が無い（変数やファイルへ書いて後で実行する形を残す）
# `bash -c "echo psql -h prod-db"` のように別のシェルへ渡す文字列の中は追わない
# （1語のまま残るので、従来どおり判定される）。
hook_drop_data_only_args() {
  printf '%s\n' "$1" | awk '
    function bail() { printf "%s", s; done = 1; exit }
    function wopen() { if (!inword) { inword = 1; wn++; wstart[wn] = i; wtxt[wn] = ""; wlen[wn] = 0; wplain[wn] = 1; wredir[wn] = 0; wdyn[wn] = 0 } }
    # 語の本文は先頭 WMAX 文字だけを持つ（判定に使うのはコマンド名・サブコマンド名・オプションの
    # 接頭辞だけ）。長いクォート引数を1文字ずつ連結すると二乗時間になるため。
    function wadd(x) { if (wlen[wn] < WMAX) { wtxt[wn] = wtxt[wn] x; wlen[wn]++ } else wlen[wn] = WMAX + 1 }
    function wclose() { if (inword) { wend[wn] = i - 1; inword = 0 } }
    # 語 j がクォート・エスケープ・展開を含まない素の語で、re に一致するか
    function plain(j, re) { return (j <= wn && wplain[j] && wtxt[j] ~ re) }
    function redirs_harmless(   j, r) {
      for (j = 2; j <= wn; j++) {
        if (!wredir[j]) continue
        r = substr(s, wstart[j], wend[j] - wstart[j] + 1)
        if (r ~ /^[12]?>&[12]$/ || r ~ /^(&|[12])?>>?\/dev\/null$/) continue
        if (r ~ /^(&|[12])?>>?$/ && j < wn && substr(s, wstart[j + 1], wend[j + 1] - wstart[j + 1] + 1) == "/dev/null") { j++; continue }
        return 0
      }
      return 1
    }
    function cend(sep,   k, j) {
      wclose()
      if (wn == 0) return
      # 先頭の語が長すぎて全体を持てないときは、名前を判定できないので何も落とさない
      if (wlen[1] > WMAX) bail()
      if (wtxt[1] ~ /^(if|then|else|elif|fi|for|while|until|do|done|case|esac|select|function|time|coproc|\{|\}|!|\[\[|alias|unalias|eval|source|\.|exec|trap|enable|hash|builtin|command|export|declare|typeset|local|readonly|set|shopt)$/) bail()
      # 先頭が代入やリダイレクトのコマンド（PATH=... / X=1 eval ... / >log alias ...）は名前を追わない
      # zsh は functions[echo]=... / aliases[echo]=... の添字付き代入でコマンドを再定義できる
      if (wredir[1] || wtxt[1] ~ /^[A-Za-z_][A-Za-z0-9_]*(\[[^]]*\])?\+?=/) bail()
      k = 0
      if (plain(1, "^(echo|printf|grep|rg|cat|head|tail|wc|ls|which)$")) k = 2
      else if (plain(1, "^git$")) {
        j = 2
        while (plain(j, "^-C$")) j += 2
        if (plain(j, "^(commit|tag|notes|log|show)$")) k = j + 1
      } else if (plain(1, "^gh$") && plain(2, "^(pr|issue|release)$")) k = 3
      # 引数を標準出力以外へ書く形は落とさない（`printf -v c '...'; $c` は変数経由で、
      # `git log --format=... --output=x.sh; sh x.sh` はファイル経由で実行できる）
      for (j = 2; j <= wn && k > 0; j++) {
        if (wtxt[1] == "printf" && wtxt[j] ~ /^-v/) k = 0
        if (wtxt[1] == "git" && wtxt[j] ~ /^--o/) k = 0
        # rg --pre は検索する各ファイルを引数のコマンドに通す
        if (wtxt[1] == "rg" && wtxt[j] ~ /^--pre/) k = 0
        # 展開やグロブで作る語は、展開後に -v / --output になりうる
        if (wtxt[1] ~ /^(printf|git|rg)$/ && wdyn[j]) k = 0
      }
      if (k > 0 && k <= wn && sep !~ /^\|&?$/ && redirs_harmless()) { nd++; dfrom[nd] = wstart[k]; dto[nd] = wend[wn] }
      wn = 0
    }
    { s = s (NR > 1 ? "\n" : "") $0 }
    END {
      n = split(s, ch, ""); q = ""; wn = 0; inword = 0; nd = 0; WMAX = 256
      for (i = 1; i <= n; i++) {
        c = ch[i]; d = (i < n) ? ch[i + 1] : ""
        if (q == "\047") { if (c == q) q = ""; else wadd(c); continue }
        if (q == "\"") {
          if (c == "\\" && i < n) { wadd(d); i++ }
          else if (c == q) q = ""
          else if (c == "$") { if (d == "(" || d == "{" || d == "_") bail(); wdyn[wn] = 1; wadd(c) }
          else if (c == "`" || (c == "$" && (d == "(" || d == "{" || d == "_"))) bail()
          else wadd(c)
          continue
        }
        if (c == "\\") {
          # バックスラッシュと改行は行継続で、語を区切らない
          if (d == "\n") { i++; continue }
          wopen(); wplain[wn] = 0; wadd(d); i++; esc_at = i; continue
        }
        if (c == "\047" || c == "\"") { wopen(); wplain[wn] = 0; q = c; continue }
        if (c == "`" || c == "(" || c == ")") bail()
        # ${...} は中に区切りやコマンドを書ける（${x:-a; cmd}、bash 5.3 の ${ cmd; }）
        # $_ は直前のコマンドの最後の引数（`echo 'cmd'; $_` は落とした引数を実行する）
        if (c == "$" && (d == "(" || d == "{" || d == "_" || d == "\047")) bail()
        if (c == "<" && d == "<") bail()
        if (c == "#" && !inword) bail()
        if (c == " " || c == "\t") { wclose(); continue }
        if (c == "\n") { cend("\n"); continue }
        # 2>&1 / &>file / <&0 の & と、>| の | はリダイレクトの一部で区切りではない
        # （\>& のようにエスケープされた記号の後ろは区切り）
        if (c == "&" && inword && ch[i - 1] ~ /[<>]/ && esc_at != i - 1) { wadd(c); continue }
        if (c == "&" && d == ">") { wclose(); wopen(); wredir[wn] = 1; wadd(c); continue }
        if (c == "|" && inword && ch[i - 1] == ">" && esc_at != i - 1) { wadd(c); continue }
        if (c == ";" || c == "&" || c == "|") {
          wclose(); sep = c
          while (i < n && ch[i + 1] ~ /[;&|]/) { i++; sep = sep ch[i] }
          cend(sep); continue
        }
        # 語に続けて書いたリダイレクト（arg>/dev/null）は、bash と同じく語と演算子に分ける。
        # 演算子の前に付くのは fd の数字だけ（2>/dev/null）。
        if ((c == "<" || c == ">") && inword && !wredir[wn] && substr(s, wstart[wn], i - wstart[wn]) !~ /^[0-9]+$/) wclose()
        wopen()
        if (c == "<" || c == ">") wredir[wn] = 1
        if (c ~ /[$*?\[{~]/) { wplain[wn] = 0; wdyn[wn] = 1 }
        wadd(c)
      }
      if (done) exit
      if (q != "") bail()
      i = n + 1; cend("")
      if (done) exit
      out = ""; p = 1
      for (j = 1; j <= nd; j++) { out = out substr(s, p, dfrom[j] - p); p = dto[j] + 1 }
      printf "%s", out substr(s, p)
    }' || hook_scan_failed
}

# 前置きコマンド（sudo / env 等）の「名前 + 空白 + オプション列」に一致する ERE を出力する。
# $@: 前置きコマンド名。`(sudo[[:space:]]+<オプション列>|env[[:space:]]+<オプション列>|...)` の形で返す。
# 値を別の語で取るオプションは前置きコマンドごとに違う（-n は nice / xargs では値を取るが、
# sudo では取らない）。1つの一覧にまとめると `sudo -n echo NAME=値` の echo を -n の値として
# 読み飛ばし、echo の引数をコマンド位置の代入と誤認するため、コマンドごとに分ける。
# 一覧は HOOK_LEX_AWK の wrap_takes_value に、GNU env の -a / FreeBSD env の -L / BSD sudo・doas の -a /
# BSD xargs の -J -R -S を足したもの（値を読み飛ばせないと後ろの代入を見逃すため、広めに取る）。
# 値は = を含まず - で始まらない語に限る。値を取るオプションは短縮クラスタの末尾でも値を取る（-nu root）。
# 呼び出し側は grep -i で照合するため、大文字小文字だけが違う値なしオプション
# （sudo -H / -P）の次の語は値として読み飛ばす（拒否側に倒れる）。
hook_wrap_prefix_re() {
  local name short long value_opt alternatives=""
  for name in "$@"; do
    short=""
    long=""
    case "${name}" in
      sudo|doas)
        short='ughpCDRTrtUa'
        long='user|group|host|prompt|chdir|close-from|role|type|other-user|command-timeout|chroot'
        ;;
      env)
        short='uCSPaL'
        long='unset|chdir|split-string|argv0'
        ;;
      nice)
        short='n'
        long='adjustment'
        ;;
      xargs)
        # -E <eof> は値を取る。照合が大文字小文字を区別しないため、値を取らない GNU の -e の
        # 次の語も値として読み飛ばす（`xargs -e echo NAME=値` は拒否側に倒れる）。一覧から外すと
        # `xargs -E EOF git config ...` の EOF をコマンドと読み、後ろの git を見逃す。
        short='ILnPsdEaJRS'
        long='replace|max-lines|max-args|max-procs|max-chars|delimiter|arg-file|process-slot-var'
        ;;
      time)
        short='fo'
        long='format|output'
        ;;
      stdbuf) short='ioe' ;;
      timeout)
        short='sk'
        long='signal|kill-after'
        ;;
      exec) short='a' ;;
    esac
    value_opt=""
    if [[ -n "${short}" ]]; then
      value_opt="-[A-Za-z]*[${short}]"
    fi
    if [[ -n "${long}" ]]; then
      value_opt="${value_opt}|--(${long})"
    fi
    if [[ -n "${value_opt}" ]]; then
      value_opt="(${value_opt})[[:space:]]+[^[:space:]=-][^[:space:]=]*[[:space:]]+|"
    fi
    alternatives="${alternatives}${alternatives:+|}${name}[[:space:]]+(${value_opt}-[^[:space:]]*[[:space:]]+)*"
  done
  printf '(%s)' "${alternatives}"
}

# 実行されようとしているシェルコマンド。ヒアドキュメント終端行の検出
# （hook_strip_heredoc_body）が本体の生の行構造に依存するため、行の構造は変えない。
# 実行ファイル名の拡張子だけ正規化する（hook_strip_exe_suffix）。行継続の結合は
# hook_normalized_command 側で行う。
hook_command() {
  local cmd out v b e j
  # MCP の SQL 実行ツール（execute_sql / apply_migration 等）は SQL を query / sql に入れる。
  cmd=$(echo "$HOOK_INPUT" | jq -r '[.tool_input.command, .toolCall.args.CommandLine, .tool_input.query, .tool_input.sql] | map(select(type == "string" and length > 0)) | .[0] // empty') || return 1
  # 元の文字列は一切変えず、そのまま返す。PowerShell 向けの正規化版は、元と異なるときだけ末尾に
  # 追記する。判定は元の版も含めて行われるので、元の版で検知できたものは必ず検知できる
  # （正規化が引用符の対応のずれなどで実コマンドを削っても、元の版が残る。#358）。
  #   - 行末の CR を落としたもの（Windows の PowerShell は CRLF で改行する）
  #   - 実行ファイル名の拡張子（.exe / .cmd / .bat）を落としたもの
  #   - 行末の空白+バッククォートの継続を結合したもの
  # Bash では行末のバッククォートが複数行のコマンド置換を開くため、結合版だけにすると
  # 置換の中身が前の行の引数に畳まれて見逃す。
  # 元が上限を超えるときは追記しない（hook_reject_oversized が元の長さで拒否する）。
  out="$cmd"
  # 正規化の対象になりうる文字（拡張子、バッククォート、CR）を含むときだけ作る。
  v=skip
  case "$cmd" in
    *.[eE][xX][eE]*|*.[cC][mM][dD]*|*.[bB][aA][tT]*|*'`'*|*$'\r'*) v=go ;;
  esac
  if [ "$v" = go ] && [ "${#cmd}" -le "$HOOK_MAX_COMMAND_BYTES" ]; then
    for b in "$cmd" "$(hook_strip_cr "$cmd")"; do
      for e in "$b" "$(hook_strip_exe_suffix "$b")"; do
        for j in "$e" "$(hook_join_ps_continuations "$e")"; do
          case $'\n'"$out"$'\n' in
            *$'\n'"$j"$'\n'*) ;;
            *) out="${out}"$'\n'"${j}" ;;
          esac
        done
      done
    done
  fi
  printf '%s\n' "$out"
}

# hook_command の結果を CMD に入れ、元のコマンドの長さを HOOK_CMD_ORIG_LEN に残す。
# 追記された正規化版の分で hook_reject_oversized が過大と判定しないよう、上限は元の長さに対して見る。
# （$(hook_command) はサブシェルで実行されるため、長さを呼び出し側へ渡せない。）
hook_load_command() {
  local raw
  raw=$(echo "$HOOK_INPUT" | jq -r '[.tool_input.command, .toolCall.args.CommandLine, .tool_input.query, .tool_input.sql] | map(select(type == "string" and length > 0)) | .[0] // empty') || return 1
  HOOK_CMD_ORIG_LEN=${#raw}
  CMD=$(hook_command)
}

# 行末の CR を落とす（CRLF 改行を LF にそろえる）。
hook_strip_cr() {
  printf '%s\n' "$1" | awk '{ sub(/\r$/, ""); print }' || hook_scan_failed
}

# PowerShell の行継続（行末の空白+バッククォート）を結合する。
hook_join_ps_continuations() {
  printf '%s\n' "$1" | awk '
    { if ($0 ~ /(^|[ \t])`$/) { buf = buf substr($0, 1, length($0) - 1); next }
      print buf $0; buf = "" }
    END { if (buf != "") print buf }' || hook_scan_failed
}

# PowerShell / Windows の実行ファイル名（git.exe、psql.exe、"C:\Program Files\Git\bin\git.exe"）を、
# Bash の書き方（git、psql）へ正規化した版を返す。各 hook の判定は `git` / `psql` の語を前提に
# しており、拡張子やドライブ付きのパスが付くと素通りするため（#358）。呼び出し側（hook_command）は
# 元の文字列を残して、この結果を追記する。対象は .exe / .cmd / .bat のみ（.com はホスト名の TLD と
# 区別できない）。変換は1つのトークンの中に限り、引用符を跨がない。引用符付きのパスは、引用符の
# 直後が `X:` か `\` で始まるものだけを対象にする。ディレクトリ部分は `\` 区切りのときだけ落とす
# （`/` 区切りのパスは hook 側が扱う）。名前の大文字小文字は変えない。
hook_strip_exe_suffix() {
  local ext='[.]([eE][xX][eE]|[cC][mM][dD]|[bB][aA][tT])'
  local end='([[:space:]]|$|["'"'"';&|)`])'
  printf '%s' "$1" | hook_sed -E \
    -e "s/\"([A-Za-z]:|\\\\)[^\"]*\\\\([A-Za-z0-9_+-]+)${ext}\"/\2/g" \
    -e "s/'([A-Za-z]:|\\\\)[^']*\\\\([A-Za-z0-9_+-]+)${ext}'/\2/g" \
    -e "s/[^[:space:]\"';&|()<>\`]*\\\\([A-Za-z0-9_+-]+)${ext}${end}/\1\3/g" \
    -e "s/([A-Za-z0-9_+-])${ext}${end}/\1\3/g"
}

# バックスラッシュによる行継続を結合する。継続後の行に判定対象のフラグが
# 分かれて書かれていると（`git commit \` 改行 `-n -m fix` 等）、各hookの単純な
# 文字列/正規表現マッチが1行だけを見て見逃すため。
# 末尾が \ で終わる行の直後に次の行が無い場合（コマンド全体が \ で終わる等）
# でも取りこぼさないよう、GNU/BSD双方で同じ結果になる awk で実装する
# （sed の `N` はバッファできる次の行が無いと GNU/BSD で挙動が割れ、
# 最終行が丸ごと消えることがある）。
# シングルクォート（'...'）の中では \ は特別扱いされずリテラル文字なので、
# シングルクォートの中で行が \ で終わっていても改行はエスケープされず継続しない
# （ダブルクォートの中や無クォート部分では継続する。実測で確認済み）。
# そのため行をまたいでシングルクォートの開閉状態を追跡し、シングルクォート内に
# いるときだけ継続判定をスキップする。
hook_join_line_continuations() {
  printf '%s\n' "$1" \
    | awk -v sq="'" '{
        line = $0
        # シングルクォートの個数は、1文字ずつ substr で読まずに数える
        # （macOS の awk は substr が先頭から文字数を数えるため、長い行で二乗時間になる）。
        tmp = line
        if (gsub(sq, "", tmp) % 2 == 1) in_squote = !in_squote
        # 末尾の \ は後ろから数える（読むのは末尾の \ の個数ぶんだけ）。正規表現で数えると、
        # 行末でない \ の長い連続で照合のやり直しが重なり、二乗時間になる。
        n = 0; len = length(line)
        while (n < len && substr(line, len - n, 1) == "\\") n++
        # 末尾のバックスラッシュが偶数個なら、2個で1個のリテラルな\に
        # エスケープされ切っているため行継続ではない（\\は改行をエスケープ
        # しない）。奇数個のときだけ末尾の1個が改行をエスケープする継続と
        # みなし、その1個だけを取り除いて連結する（ただしシングルクォートの
        # 中では継続しない）。
        if (n % 2 == 1 && !in_squote) { buf = buf substr(line, 1, length(line) - 1); next }
        print buf line
        buf = ""
      }
      END { if (buf != "") print buf }' || hook_scan_failed
}

# シェル構文を字句解析する共通awk（mode で出力を切り替える）。
#   heredoc: ヒアドキュメントの本体だけを落とす。それ以外は入力のまま出す。
#   norm   : heredoc に加えてクォートを正規化する。
#   payload: 別のシェルへ渡されるコマンド文字列だけを RS(\036) 区切りで出す。
# 行単位ではなく全体を1本の状態機械で走査する。クォートや $( ) は複数行に
# またがるため（`git commit -m "$(cat <<EOF ... EOF)" -n` 等）。
#   - `<<<`（here-string）、クォート内、コメント内の `<<` は heredoc 開始と見なさない。
#     ただしダブルクォート内の `$( )` は実行されるコマンドなので走査を再開する。
#   - 終端行が見つからないまま入力が尽きたら本体を落とさず残す（フェイルセーフ）。
#   - 閉じていないクォートは、開き位置以降を生のまま残す（同上）。
#   - norm: 空白を含まないクォート文字列は中身を残して記号だけ剥がす（`"git" commit`,
#     `origin "main"`）。空白を含むものは中身を消す（`-m "fix -n bug"` の誤検知回避）。
#     ダブルクォート内の `$( )` の中身は、実行されるので別行へ切り出して残す。
#   - payload: `bash -c "..."`, `sh -lc '...'`, `eval ...`, `bash <<EOF`, `cat <<EOF | bash`,
#     `bash <<< "..."`, `echo "..." | bash`, `find -exec sh -c ...`, `watch "..."`
#     の受け手が解釈する文字列。`sudo -u root bash` のように値を取るオプションが
#     コマンド名の前にあるものも追う（値を取るオプションは wrap_takes_value の一覧のみ）。
#     `echo "$(...)" | bash` のような動的に組み立てた文字列は追えない。
#     `<<< '...' bash` のように here-string をコマンド名より前に書いた形も追う。
read -r -d '' HOOK_LEX_AWK <<'AWK' || true
# keep=1 の改行は行継続なので、「現在行」の起点を進めない
function emit(s, keep) {
  if (mode != "norm") return
  if (hl > 0) {
    hbuf[hl] = hbuf[hl] s
    if (s == "\n" && !keep) hstart[hl] = length(hbuf[hl]) + 1
  } else {
    out = out s
    if (s == "\n" && !keep) lstart = length(out) + 1
  }
}
# 語（cur）へは一定回数ぶんを pend に貯めてから足す。1文字ずつ cur へ連結すると、awk は毎回
# 文字列全体を複製するため、長いクォート引数で二乗時間になる。cur を読む箇所は、先に cflush() で
# pend を反映する。
function wadd(s) { pend = pend s; inword = 1; if (++pn >= 256) cflush() }
function cflush() { if (pn > 0) { cur = cur pend; pend = ""; pn = 0 } }
# `{名前}` の直後に空白なしで << / <<< が続くとき、その語は fd を割り当てるリダイレクトの一部。
function mark_fd_word() {
  cflush()
  if (inword && curq < 0 && cur ~ /^\{[A-Za-z_][A-Za-z0-9_]*\}$/) fdw[nw + 1] = 1
}
# wq[n] は、n 番目の語で最初にクォートかバックスラッシュが現れた位置（それより前の文字数。無ければ -1）。
# リダイレクト演算子の文字がクォートされていたら、それはリダイレクトではない。
function wend() {
  cflush()
  if (inword) { nw++; w[nw] = cur; wq[nw] = curq }
  cur = ""; inword = 0; curq = -1
}
# ノーマライズ後の現在行に git 語があるか（フラグ様のクォート文字列を残す判定用）
# git commit / git push の行かどうか（git grep -e "--no-verify" 等は対象にしない）。
# 現在行の起点は lstart / hstart で持つ（正規表現で末尾の改行を探すと二乗時間になる）。
function line_has_git(   b) {
  b = (hl > 0) ? substr(hbuf[hl], hstart[hl]) : substr(out, lstart)
  return (b ~ /(^|[^A-Za-z0-9_.-])git[ \t]+([^;&|]*[ \t])?(commit|push)([ \t]|$)/)
}
# 空白を含んだ時点で「中身は消す」と確定するので、以降は連結しない（長大な本文で遅くならない）
function qadd(s) {
  if (mode == "norm") {
    if (qws[sp]) return
    if (s ~ /[ \t\n]/) { qws[sp] = 1; qv[sp] = ""; return }
    qv[sp] = qv[sp] s
  } else if (mode == "payload" && sp == 0) wadd(s)
}
# 前置きコマンド（sudo -u root bash のように、値を別の語で取るオプションを持つもの）の
# オプション x が次の語を値として取るか。-uroot / --user=root のように値が連結された
# 形は1語で完結しているので対象外。
function wrap_takes_value(wrap, x) {
  if (wrap ~ /^(sudo|doas)$/) return (x ~ /^(-[ughpCDRTrtU]|--(user|group|host|prompt|chdir|close-from|role|type|other-user|command-timeout|chroot))$/)
  if (wrap == "env") return (x ~ /^(-[uCSP]|--(unset|chdir|split-string))$/)
  if (wrap == "nice") return (x == "-n" || x == "--adjustment")
  if (wrap == "xargs") return (x ~ /^(-[ILnPsdEa]|--(replace|max-lines|max-args|max-procs|max-chars|delimiter|arg-file|process-slot-var))$/)
  if (wrap == "time") return (x ~ /^(-f|-o|--format|--output)$/)
  if (wrap == "stdbuf") return (x ~ /^-[ioe]$/)
  if (wrap == "timeout") return (x ~ /^(-[sk]|--(signal|kill-after))$/)
  if (wrap == "exec") return (x == "-a")
  return 0
}
# 語 i の先頭が（クォートされていない）リダイレクト演算子なら、演算子までの長さを返す。無ければ 0。
function redir_op(i,   x) {
  x = w[i]
  if (!match(x, /^([0-9]*|\{[A-Za-z_][A-Za-z0-9_]*\})(>>|<>|>&|<&|&>|>\||[<>])/)) return 0
  if (wq[i] >= 0 && wq[i] < RLENGTH) return 0
  return RLENGTH
}
# 受け手のシェルが、パイプのデータを読まずに別のファイルを標準入力にするか。
# これは「過剰検知を減らす」ためだけの判定で、読み違えると素通りになるため、単純な
# `</dev/null` / `0< /dev/null` だけをパイプを読まない形とし、それ以外は全てパイプを読むものとして扱う
# （/dev/./stdin やシンボリックリンクなど、標準入力を指す別名は静的に見分けられないため）。
function stdin_from_pipe(   j, x, t, simple, other) {
  simple = 0; other = 0
  for (j = 1; j <= nw; j++) {
    x = w[j]
    if (x ~ /[<>]&|&>|<>|\{[A-Za-z_][A-Za-z0-9_]*\}[<>]/) { other = 1; continue }
    if (x ~ /^0?<[^<]/) t = substr(x, (x ~ /^0/) ? 3 : 2)
    else if (x ~ /^0?<$/ && j < nw) t = w[j + 1]
    else if (x ~ /<|>/ && x ~ /^[0-9]*[<>]/) { if (x ~ /^[0-3]*</) other = 1; continue }
    else continue
    if (wq[j] >= 0 || t != "/dev/null") other = 1
    else simple = 1
  }
  return !(simple && !other)
}
# 語 i がリダイレクトなら、それ（と別語の対象）を読み飛ばした最後の語の位置を返す。リダイレクトで
# なければ 0。対象の語が `/dev/null<` のように演算子で終わるときは、次の語も続きの対象。
function redir_end(i,   n, j) {
  n = redir_op(i)
  if (n == 0) return 0
  j = i
  if (n == length(w[i])) j++
  while (j < nw && j >= i && w[j] ~ /[<>]&?$/ && (wq[j] < 0 || wq[j] >= length(w[j])) && !(j == i && n < length(w[i]))) j++
  return j
}
# 値が省略可能なオプション（GNU env の --block-signal[=SIG]、GNU xargs の -e[eof-str] /
# --eof[=eof-str]）。値は = や連結で同じ語に書くのが正式で、次の語は値にならずコマンドに
# なる。ただし実装差（次の語を値として取る xargs）もあるため、次の語がオプション・代入・
# 実行ファイル名のどれでもないときだけ値と見なす（どちらに倒してもシェルを見失わない）。
function wrap_optional_value(wrap, x) {
  if (wrap == "env") return (x ~ /^--(default-signal|ignore-signal|block-signal)$/)
  if (wrap == "xargs") return (x ~ /^(-e|--eof)$/)
  return 0
}
# 語がシェル・前置きコマンド・eval 等の実行ファイル名か（パス付きも名前で判定）
function is_exec_name(x,   bn) {
  bn = x; sub(/.*\//, "", bn)
  return (bn ~ /^(sh|bash|zsh|dash|ksh|ash|eval|find|watch|source|\.|env|sudo|doas|command|exec|nohup|time|nice|builtin|xargs|setsid|stdbuf|timeout)$/)
}
function shell_idx(from,   i, n, x, bn, wrap) {
  wrap = ""
  for (i = (from ? from : 1); i <= nw; i++) {
    # `<<< 'cmd' bash` のようにコマンド名より前に置かれた here-string の語は標準入力で
    # あって実行ファイルではない（fin_cmd が payload として積む）
    if (i == hs_idx) continue
    x = w[i]
    # /usr/bin/env のようなパス付きの前置きコマンドも名前で判定する
    bn = x; sub(/.*\//, "", bn)
    # command -v / -V は検索のみで実行しない
    if (bn == "command" && w[i + 1] ~ /^-[vV]/) return 0
    if (bn ~ /^(env|sudo|doas|command|exec|nohup|time|nice|builtin|xargs|setsid|stdbuf|timeout)$/) { wrap = bn; continue }
    if (x ~ /^[A-Za-z_][A-Za-z0-9_]*=/) continue
    if (x ~ /^(\{|then|do|else|elif|if|while|until|!)$/) continue
    if (x ~ /^[0-9]+[smhd]?$/) continue
    # コマンド名より前のリダイレクト（>/dev/null bash -c ...、< /dev/null bash）と
    # here-string の語（<<< '...' bash）はコマンドではない。演算子だけの語は対象の語も飛ばす。
    if (i in hs_set) continue
    # `{fd}<<<x bash` の {fd} はリダイレクトの一部。`{fd} >file bash` のように空白で離れた
    # {fd} はコマンド名なので読み飛ばさない（bash は実行されない）。
    if (i in fdw) continue
    if ((n = redir_end(i)) > 0) { i = n; continue }
    if (x ~ /^-/) {
      if (wrap_takes_value(wrap, x)) { i++; while (i <= nw && (n = redir_end(i)) > 0) i = n + 1 }
      else if (wrap_optional_value(wrap, x) && i < nw && w[i + 1] !~ /^-/ && w[i + 1] !~ /^[A-Za-z_][A-Za-z0-9_]*=/ && !is_exec_name(w[i + 1])) i++
      continue
    }
    return i
  }
  return 0
}
# 現在のコマンド（w[1..nw]）がシェルなら、-c の引数と eval の引数を payloads へ積む。
# 標準入力を読むシェル（-c なし）なら 1 を返す。
# from は解析を始める語の位置（find -exec の後ろのコマンドなど）。省略時は先頭から。
function parse_cmd(dopayload, from,   i, j, b, p, x, k) {
  i = shell_idx(from)
  if (i == 0) return 0
  b = w[i]; sub(/.*\//, "", b)
  if (b == "eval") {
    if (dopayload) {
      p = ""
      for (j = i + 1; j <= nw; j++) p = p (j > i + 1 ? " " : "") w[j]
      if (p != "") payloads = payloads p RSO
    }
    return 0
  }
  # find -exec sh -c '...' \; : -exec 以降が別のコマンドとして実行される。
  # -exec は複数書けるため（`-exec echo {} \; -exec sh -c '...' \;`）、最初の1つで
  # 打ち切らず全てのアクションを検査する。
  if (b == "find") {
    # -exec は複数書ける（-exec echo {} \; -exec sh -c '...' \;）ので、全部を調べる
    # 各アクションは ; か {} + で終わるので、その内側の -exec は引数であって別のアクションではない。
    k = 0
    for (j = i + 1; j <= nw; j++) {
      if (w[j] !~ /^-(exec|execdir|ok|okdir)$/) continue
      if (parse_cmd(dopayload, j + 1)) k = 1
      for (j = j + 1; j <= nw; j++) if (w[j] == ";" || (w[j] == "+" && w[j - 1] == "{}")) break
    }
    return k
  }
  # watch [-n 秒] "cmd" : 残りの語を sh -c に渡して実行する
  if (b == "watch") {
    if (dopayload) {
      for (j = i + 1; j <= nw; j++) {
        x = w[j]
        if (x == "--") { j++; break }
        if (x == "-n" || x == "--interval") { j++; continue }
        if (x ~ /^-/) continue
        break
      }
      p = ""
      for (k = j; k <= nw; k++) p = p (k > j ? " " : "") w[k]
      if (p != "") payloads = payloads p RSO
    }
    return 0
  }
  # source /dev/stdin <<EOF : 標準入力のスクリプトを現在のシェルで実行する
  if (b == "source" || b == ".") {
    for (j = i + 1; j <= nw; j++) if (w[j] ~ /^(\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/) return 1
    return 0
  }
  if (b !~ /^(sh|bash|zsh|dash|ksh|ash)$/) return 0
  # シェルのオプションの間や -c の直後に書いたリダイレクト（bash 2>log -c "..."、
  # bash -c 2>log "..."）は引数ではないので読み飛ばす（#247）。
  for (j = next_arg(i + 1); j <= nw; j = next_arg(j + 1)) {
    x = w[j]
    if (x == "--") break
    if (x == "-o" || x == "+o" || x == "-O" || x == "+O" || x == "--init-file" || x == "--rcfile") { j = next_arg(j + 1); continue }
    if (x !~ /^-/) break
    if (x ~ /^-[A-Za-z]*c[A-Za-z]*$/) {
      j = next_arg(j + 1)
      if (dopayload && j <= nw) payloads = payloads w[j] RSO
      return 0
    }
  }
  return 1
}
# 語 j から数えて、リダイレクト（と別語の対象）でない最初の語の位置を返す。
function next_arg(j,   n) {
  while (j <= nw && (n = redir_end(j)) > 0) j = n + 1
  return j
}
# 単一引用符で安全に囲む
function shq(x,   r, i, c) {
  r = "'"
  for (i = 1; i <= length(x); i++) {
    c = substr(x, i, 1)
    r = r ((c == "'") ? "'\\''" : c)
  }
  return r "'"
}
# \uHHHH / \UHHHHHHHH（ASCII の範囲）を文字へ展開する。bash 3.2 の組み込み printf は \u を展開しないが、
# 展開する bash 4.2 以降・zsh へ渡る可能性があるため、環境に依らず展開した結果で判定する。
# \\ は読み飛ばす。展開した文字が % や \ のときは、書式として再解釈されないよう重ねる。
function uni_decode(t,   r, i, n, c, d, l, v) {
  r = ""; n = length(t)
  for (i = 1; i <= n; i++) {
    c = substr(t, i, 1)
    if (c != "\\" || i == n) { r = r c; continue }
    d = substr(t, i + 1, 1)
    if (d == "\\") { r = r "\\\\"; i++; continue }
    if (d == "u" || d == "U") {
      l = 0; v = 0
      while (l < ((d == "u") ? 4 : 8) && substr(t, i + 2 + l, 1) ~ /^[0-9A-Fa-f]$/) {
        v = v * 16 + index("0123456789abcdef", tolower(substr(t, i + 2 + l, 1))) - 1
        l++
      }
      if (l > 0 && v > 0 && v < 128) {
        r = r ((v == 37) ? "%%" : (v == 92) ? "\\\\" : sprintf("%c", v))
        i += 1 + l; continue
      }
    }
    r = r c
  }
  return r
}
# printf の出力を再構成する。%s / %b の変換・幅・精度・フォーマットの再利用など、書式の意味は
# 再実装せず、bash 組み込みの printf をリテラルの引数で実行して得る（引数は全て単一引用符で
# 囲み、コマンドは実行しない。-v は変数名が算術評価されうるので実行せず、出力なしとして扱う）。
# 実行できないときは、全ての語をエスケープ展開して連結した文字列に倒す。
function printf_expand(start, ext, extra,   cmd, np, parts, i, n, p, fi, rest, spec, has_star, line, o, rc, b_conv) {
  # 組み込みの printf の -v / -vNAME は変数へ代入するだけで何も出力しない。NAME は算術評価されうる
  # ので実行しない。外部コマンドの printf は -v を持たず（書式として読む）、env 経由で実行する。
  # リダイレクトと here-string の語は引数ではない。-v の判定は最初の本当の引数に対して行う。
  for (; start <= nw; start++) {
    if (start in hs_set) continue
    if ((n = redir_end(start)) > 0) { start = n; continue }
    break
  }
  if (!ext && w[start] ~ /^-v/) return ""
  # 幅や精度が極端に大きい書式は、出力を打ち切っても変換そのものに時間がかかる。実行せず、
  # 検査できない出力として扱う（受け手がシェルのときだけ呼び出し側の hook が拒否する）。
  # 見るのは変換指定の幅・精度だけ（リテラルの数字 `echo 20261001` は対象外）。-- の後ろが書式。
  fi = (w[start] == "--") ? start + 1 : start
  rest = w[fi]; has_star = 0
  while ((p = index(rest, "%")) > 0) {
    rest = substr(rest, p + 1)
    if (substr(rest, 1, 1) == "%") { rest = substr(rest, 2); continue }
    if (match(rest, /^[-+ #0']*([0-9]+|\*)?(\.([0-9]+|\*)?)?/)) {
      spec = substr(rest, 1, RLENGTH)
      if (spec ~ /[0-9][0-9][0-9][0-9][0-9][0-9]/) return UNINSPECTABLE
      if (spec ~ /\*/) has_star = 1
    }
  }
  if (has_star) for (i = fi + 1; i <= nw; i++) if (w[i] ~ /^[[:space:]]*[-+]?([0-9][0-9][0-9][0-9][0-9][0-9]|0[xX][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F])/) return UNINSPECTABLE
  # 外部コマンドの printf（GNU）は -v を持たず、-vfoo を書式として読む。BSD の printf（macOS）は
  # 書式として読まずに使い方を出して終わるため、実行環境に依らず書式として読む組み込みの
  # `printf --` で代用する。書式に \u / \U（bash 3.2 の組み込みは未対応）が含まれていても
  # 展開できるよう、awk 側で先に展開する。
  cmd = "env -i LC_ALL=C PATH=/usr/bin:/bin bash --noprofile --norc -c 'printf " ((ext && w[start] != "--") ? "-- " : "") "\"$@\"' _"
  b_conv = (w[fi] ~ /%[-+ #0'I.*0-9]*b/)
  for (i = start; i <= nw; i++) {
    if (i in hs_set) continue
    if ((n = redir_end(i)) > 0) { i = n; continue }
    cmd = cmd " " shq((i == fi || (b_conv && i > fi)) ? uni_decode(w[i]) : w[i])
  }
  # xargs 経由なら、上流の出力の語が追加の引数になる
  if (extra != "") { np = split(extra, parts, /[ \t\n]+/); for (i = 1; i <= np; i++) if (parts[i] != "") cmd = cmd " " shq(b_conv ? uni_decode(parts[i]) : parts[i]) }
  # 幅の巨大な書式（%1000000000s）で止まらないよう、読む量を打ち切る
  cmd = cmd " </dev/null 2>/dev/null | head -c 1048577"
  o = ""
  while ((rc = (cmd | getline line)) > 0) o = o line "\n"
  close(cmd)
  # 検査できないほど大きな出力は、先頭だけを見て通さないよう、呼び出し側の hook で拒否させる
  if (length(o) > 1048576) return UNINSPECTABLE
  if (rc >= 0) return o
  o = ""
  for (i = start; i <= nw; i++) o = o (i > start ? " " : "") ansi_decode(w[i], 1)
  return o
}
function fin_cmd(sep,   k, j, n, q, c, x, t, prev_in, xa, ne, ea, stdin_shell, b, hs_word, hs_all, ext, dec, stdin_redir, d1, d2) {
  wend()
  hs_word = (hs_idx > 0 && hs_idx <= nw) ? w[hs_idx] : ""
  hs_all = ""
  for (j = 1; j <= nw; j++) if (j in hs_set) hs_all = hs_all (hs_all != "" ? "\n" : "") w[j]
  # `echo "..." |` の直後の改行（パイプの行継続）は、次の行が受け手なので状態を保つ
  if (nw == 0 && sep == "\n" && prev_pipe) return
  stdin_shell = (nw > 0) ? parse_cmd(1) : 0
  if (stdin_shell) {
    # リダイレクトはコマンド名より前にも書ける（<<'EOF' bash）ので、所有者は
    # コマンドが終わってから決める。パイプの受け手なら行内の全 heredoc が対象。
    for (k = (prev_pipe ? 1 : hd_base + 1); k <= hd_n; k++) hd_shell[k] = 1
    # here-string（bash <<< "..."）の語と、echo / printf からパイプされた文字列は、
    # そのシェルが実行するコマンドそのもの。
    # here-string は <<<x 3<<<y のように複数書け、どれが fd 0 に付くかは静的に決めにくいので全て検査する
    for (j = 1; j <= nw; j++) if (j in hs_set) payloads = payloads w[j] RSO
    # パイプの受け手に標準入力のリダイレクト（| </dev/null bash）があれば、パイプのデータは読まれない
    stdin_redir = !stdin_from_pipe()
    if (prev_pipe && prev_data != "" && !stdin_redir) payloads = payloads prev_data RSO
  }
  prev_in = prev_data
  prev_data = ""
  if (sep == "|" && nw > 0) {
    k = shell_idx()
    if (k > 0) {
      b = w[k]; sub(/.*\//, "", b)
      # xargs 経由の echo / printf は、上流の出力の語を追加の引数にして実行する
      xa = 0
      for (q = 1; q < k; q++) { c = w[q]; sub(/.*\//, "", c); if (c == "xargs") xa = 1 }
      if (b == "echo") {
        # echo の -e / -E は先頭のオプション語にだけ効き、書かれた順に最後のものが勝つ
        # （最初の引数より後ろの -E は出力される文字列）。zsh の echo はオプション無しでも
        # 展開し、シェルの種類は分からないため、既定は展開する（過剰検知側に倒れる）。
        dec = 1; ne = 0
        for (j = k + 1; j <= nw; j++) {
          if (j in hs_set) continue
          if ((n = redir_end(j)) > 0) { j = n; continue }
          ne++; ea[ne] = w[j]
        }
        for (j = 1; j <= ne && ea[j] ~ /^-[neE]+$/; j++) {
          for (q = 2; q <= length(ea[j]); q++) { c = substr(ea[j], q, 1); if (c == "e") dec = 1; else if (c == "E") dec = 0 }
        }
        for (; j <= ne; j++) prev_data = prev_data (prev_data != "" ? " " : "") ea[j]
        if (xa) prev_data = prev_data " " prev_in
        if (dec) {
          # \c は以降の出力を打ち切る（bash の echo -e / zsh）。打ち切らないシェルもあるため両方を検査する。
          d1 = ansi_decode(prev_data, 1); d2 = ansi_decode(prev_data, 2)
          prev_data = (d1 == d2) ? d1 : d1 RSO d2
        }
      } else if (b == "printf") {
        j = k + 1
        # パス付き（/usr/bin/printf）や env / xargs などの前置き経由は外部コマンドの printf
        ext = (w[k] ~ /\//)
        for (q = 1; q < k; q++) { c = w[q]; sub(/.*\//, "", c); if (c ~ /^(env|exec|xargs|nice|nohup|sudo|doas|timeout|stdbuf|setsid)$/) ext = 1 }
        prev_data = printf_expand(j, ext, xa ? prev_in : "")
      } else if (b == "cat" && hs_all != "") {
        # cat は標準入力をそのまま出力しうる。/dev/./stdin やシンボリックリンクなど、標準入力を
        # 指す別名のファイル引数は静的に見分けられないので、引数に関わらず here-string を全て検査する
        # （-n などの加工や、無関係なファイル引数のときは過剰検知になるが、素通りを避ける）。
        prev_data = hs_all
      }
      # 引数に足さずに、上流の出力そのものも検査する
      if (xa && prev_in != "" && prev_data != "") prev_data = prev_in RSO prev_data
    }
  }
  # here-string の語は複数書けて（<<<x <<<y）、全て引数ではない。送り手の解析が終わってから消す
  hs_idx = 0
  split("", hs_set)
  split("", fdw)
  hd_base = hd_n
  nw = 0
  prev_pipe = (sep == "|")
}
function open_quote(q) {
  st = q
  qv[sp] = ""
  qws[sp] = 0
  ansi[sp] = 0
  if (mode == "payload" && sp == 0) { cflush(); if (curq < 0) curq = length(cur); inword = 1; qstart = length(cur) }
  if (!rq_on) { rq_on = 1; rq_line = NR; rq_col = ci }
}
# 直前が値を取るオプション（-m / -F / --message 等）か。その値はメッセージ等のデータ。
# 一覧は block-no-verify.sh が値を読み飛ばすオプションと揃える（片方だけに載せると、
# 消した値の位置に _ が残らず、後段が本物の -n を値として読み飛ばしてしまう）。
# 短縮クラスタ（-am, -mt, -ofoo, -4o）は、最初の値オプション文字が末尾のときだけ次の語が値になる。
# 途中にあれば連結値（-mt は -m t、-ofoo は -o foo）で、次の語は独立した引数。
# 値を取る文字はサブコマンドごとに違う（commit の -o は --only という真偽値、push の -m は無い）。
# -u（commit --untracked-files は値を連結、push --set-upstream は値なし）は値を取らない。
function after_value_option(   b, tok, p, c, vset) {
  b = (hl > 0) ? substr(hbuf[hl], hstart[hl]) : substr(out, lstart)
  if (b ~ /(^|[ \t])--(message|file|reuse-message|reedit-message|author|date|template|cleanup|trailer|fixup|squash|pathspec-from-file|push-option|receive-pack|exec|repo)[ \t=]*$/) return 1
  if (!match(b, /(^|[ \t])-[A-Za-z0-9]+[ \t=]*$/)) return 0
  tok = substr(b, RSTART, RLENGTH)
  sub(/^[ \t]*-/, "", tok)
  sub(/[ \t=]*$/, "", tok)
  vset = "mFcCto"
  if (b ~ /(^|[ \t])commit[ \t]/) vset = "mFcCt"
  else if (b ~ /(^|[ \t])push[ \t]/) vset = "o"
  for (p = 1; p <= length(tok); p++) {
    c = substr(tok, p, 1)
    if (index(vset, c) > 0) return (p == length(tok))
  }
  return 0
}
# $'...' の \xHH・\NNN・\n などを展開する（$'\x2df' は -f として git に渡る）
# zero=1 は echo -e / printf %b 向けで、\0NNN（0 の後ろに最大3桁）も展開する。
function ansi_decode(t, zero,   r, i, n, c, d, h, v, l) {
  r = ""; n = length(t)
  for (i = 1; i <= n; i++) {
    c = substr(t, i, 1)
    if (c != "\\" || i == n) { r = r c; continue }
    d = substr(t, i + 1, 1)
    if (d == "x") {
      h = substr(t, i + 2, 2); l = 0
      if (h ~ /^[0-9A-Fa-f][0-9A-Fa-f]$/) l = 2
      else if (substr(h, 1, 1) ~ /^[0-9A-Fa-f]$/) l = 1
      if (l > 0) {
        v = 0
        for (k = 1; k <= l; k++) v = v * 16 + index("0123456789abcdef", tolower(substr(h, k, 1))) - 1
        if (v > 0) r = r sprintf("%c", v)
        i += 1 + l; continue
      }
    }
    if (d == "u" || d == "U") {
      # 1〜4桁（\U は 1〜8桁）の16進数。最初の非16進文字までを取る
      l = 0; v = 0
      while (l < ((d == "u") ? 4 : 8) && substr(t, i + 2 + l, 1) ~ /^[0-9A-Fa-f]$/) {
        v = v * 16 + index("0123456789abcdef", tolower(substr(t, i + 2 + l, 1))) - 1
        l++
      }
      if (l > 0 && v < 128) { if (v > 0) r = r sprintf("%c", v); i += 1 + l; continue }
    }
    if (zero == 1 && d == "c") return r
    if (!zero && d == "c" && i + 2 <= n) {
      # $'\cJ' は制御文字（X の下位5ビット）
      h = index(" !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~", substr(t, i + 2, 1))
      if (h > 0) { v = (h + 31) % 32; if (v > 0) r = r sprintf("%c", v); i += 2; continue }
    }
    if (zero && d == "0") {
      h = substr(t, i + 2, 3); v = 0; l = 0
      while (l < 3 && substr(h, l + 1, 1) ~ /^[0-7]$/) { v = v * 8 + substr(h, l + 1, 1); l++ }
      if (v > 0) r = r sprintf("%c", v)
      i += 1 + l; continue
    }
    if (d ~ /^[0-7]$/) {
      h = substr(t, i + 1, 3); v = 0; l = 0
      while (l < 3 && substr(h, l + 1, 1) ~ /^[0-7]$/) { v = v * 8 + substr(h, l + 1, 1); l++ }
      if (v > 0) r = r sprintf("%c", v)
      i += l; continue
    }
    if (d == "n") { r = r "\n"; i++; continue }
    if (d == "t") { r = r "\t"; i++; continue }
    if (d == "\\" || d == "'" || d == "\"") { r = r d; i++; continue }
    r = r c
  }
  return r
}
function at_command_position(   b) {
  b = (hl > 0) ? substr(hbuf[hl], hstart[hl]) : substr(out, lstart)
  return (b ~ /(^|[;&|(`{]|\$\()[ \t]*$/ || b ~ /(^|[ \t\/])(env|sudo|doas|command|exec|nohup|time|nice|xargs|setsid|stdbuf|timeout)[ \t]+$/)
}
function close_quote(   t, drop) {
  drop = qws[sp]
  t = qv[sp]
  # payload の $'...' は、bash が展開した後の文字列を受け手のコマンドが受け取る
  cflush()
  if (mode == "payload" && sp == 0 && ansi[sp]) cur = substr(cur, 1, qstart) ansi_decode(substr(cur, qstart + 1))
  if (mode == "norm" && !drop && ansi[sp]) t = ansi_decode(t)
  if (!drop && t ~ /[ \t\n]/) drop = 1
  # 値を取るオプションの直後の文字列を消すときは、値があった位置に _ を残す。
  # `git commit -m "fix bug" -n` が `-m -n` になると、後段が -n を -m の値として
  # 読み飛ばせなくなる（値を読み飛ばさないと `-m --no-v` のメッセージを誤検知する）。
  if (mode == "norm" && drop && after_value_option()) emit("_")
  if (mode == "norm" && !drop) {
    # -n / --no-verify / -f のようなフラグ様の文字列は、git を含む行でだけ残す。
    # grep -e "--no-verify" のようなコマンドの引数まで誤検知しないため。
    if (t != "" && (t !~ /^-/ || (line_has_git() && !after_value_option()))) {
      # クォートされた値はデータなので、シェルの記号は構文として出さない（-m ";" -n）
      gsub(/[;&|()<>`]/, "_", t)
      # git という語はコマンド位置のときだけ残す（echo "git" push -f の誤検知回避）
      if (t == "git" && !at_command_position()) t = "_git"
      emit(t)
    } else if (after_value_option()) {
      # 値を取るオプションの値がフラグ様（-o "-f"）や空（-m "" / -m "$(...)"）のときも
      # 位置を残す。残さないと `git commit -m "-n" -n` の後ろの -n が -m の値に見える
      emit("_")
    }
  }
  st = "N"
  if (sp == 0) rq_on = 0
}
# $( ) とバッククォートの入れ子を積む。bt=1 はバッククォート。
function push(from, bt, olen) {
  sp++
  stk[sp] = from
  bk[sp] = bt
  cflush()
  pstart[sp] = length(cur) + olen
  hst[sp] = (from == "D" && mode == "norm")
  if (hst[sp]) { hl++; hbuf[hl] = ""; hstart[hl] = 1 }
  else emit(bt ? "`" : "$(")
  st = "N"
}
function pop(   from) {
  from = stk[sp]
  # 置換の中身も別のコマンド列なので、payload として再帰的に検査させる
  cflush()
  if (mode == "payload") payloads = payloads substr(cur, pstart[sp] + 1) RSO
  if (hst[sp]) { hoisted = hoisted hbuf[hl] "\n"; hl-- }
  else emit(bk[sp] ? "`" : ")")
  sp--
  st = from
}
# 1トークンを処理して、消費した文字数を返す。走査中の行は sline（大域変数）で参照する。
# 引数で渡すと、awk は呼び出しのたびに文字列を複製するため、長い行で二乗時間になる。
function step(i, n,   c, c2, rest, m, k, t, pl) {
  c = ch[i]
  c2 = ch[i + 1]
  pl = (mode == "payload" && sp == 0)
  if (st == "S") {
    if (ansi[sp] && c == "\\" && i < n) { qadd(c c2); return 2 }
    if (c == "'") { close_quote(); return 1 }
    qadd(c)
    return 1
  }
  if (st == "D") {
    if (c == "\\" && i < n) {
      if (mode == "payload" && (c2 == "\"" || c2 == "\\" || c2 == "$" || c2 == "`")) qadd(c2)
      else qadd(c c2)
      return 2
    }
    if (c == "\"") { close_quote(); return 1 }
    if (c == "$" && c2 == "(") { push("D", 0, 2); return 2 }
    if (c == "`") { push("D", 1, 1); return 1 }
    qadd(c)
    return 1
  }
  if (c == "\\") {
    if (i >= n) { emit(c); cont = 1; return 1 }
    # 単独の \ はエスケープなので落とす（\git → git）。\\ は行継続の判定
    # （hook_join_line_continuations）が個数を数えるため残す。エスケープされた
    # クォートは後段が開閉と誤認しないよう _ に置き換える。エスケープされた < > も語の一部で、
    # リダイレクトではないので同じ扱いにする（`main\>log` はブランチ main>log。#250）。
    # エスケープされた空白・タブも語の区切りではなく語の一部（`-C /repo\ x` の値は1語）なので、
    # クォートした値と同じく _ に置き換えて語を分けない（#257）。
    escend = i + 1
    if (c2 == "\\") emit("\\\\")
    else if (c2 == "'" || c2 == "\"" || c2 == ")" || c2 == "`" || c2 == ";" || c2 == "&" || c2 == "|" || c2 == "<" || c2 == ">" || c2 == " " || c2 == "\t") emit("_")
    else emit(c2)
    if (pl) { cflush(); if (curq < 0) curq = length(cur); wadd(c2) }
    return 2
  }
  if (c == "'" || c == "\"") { open_quote(c == "'" ? "S" : "D"); return 1 }
  # $'...'（ANSI-C）・$"..."（ロケール）の $ は落として通常のクォートとして扱う
  if (c == "$" && c2 == "'") { open_quote("S"); ansi[sp] = 1; return 2 }
  if (c == "$" && c2 == "\"") return 1
  if (c == "$" && c2 == "(") { push("N", 0, 2); return 2 }
  if (c == "`") {
    if (sp > 0 && bk[sp]) { pop(); return 1 }
    push("N", 1, 1)
    return 1
  }
  if (c == "#" && (i == 1 || (ch[i - 1] ~ /[ \t;&|(]/ && escend != i - 1))) return n - i + 1
  if (c == "<" && c2 == "<") {
    # here-string: 直後の語が標準入力になる。受け手がシェルなら、その語がコマンド
    # そのものなので、語の位置を覚えておいて fin_cmd で payload に積む。
    if (ch[i + 2] == "<") { emit("<<<"); if (pl) { mark_fd_word(); wend(); hs_idx = nw + 1; hs_set[nw + 1] = 1 } return 3 }
    rest = substr(sline, i + 2)
    # 区切り語: クォート付きなら任意の文字列、無しなら識別子で始まる語（<<PR-BODY 等も可）。
    # 数字始まり（$((1<<2)) のビットシフト）は区切り語と見なさない。
    # 区切り語はクォートされた部分と無いクォート部分の連結でもよい（E"O"F は EOF）。
    # 先頭がクォート・バックスラッシュ・識別子の文字であることを確認してから、
    # 語全体（クォート部分を含む）を取る。
    if (match(rest, /^-?[ \t]*(['"\\]|[A-Za-z_])/) && match(rest, /^-?[ \t]*(('[^']*'|"[^"]*"|\\.|[^ \t;&|()<>'"\\])+)/)) {
      k = RLENGTH
      m = substr(rest, 1, k)
      hd_n++
      hd_dash[hd_n] = (substr(m, 1, 1) == "-")
      t = m
      sub(/^-?[ \t]*/, "", t)
      gsub(/['"\\]/, "", t)
      hd_marker[hd_n] = t
      hd_body[hd_n] = ""
      hd_shell[hd_n] = 0
      if (pl) { mark_fd_word(); wend() }
      emit("<<" t)
      return 2 + k
    }
    emit("<<")
    return 2
  }
  if (c == ")" && sp > 0 && !bk[sp]) { pop(); return 1 }
  if (pl) {
    if (c == " " || c == "\t") { wend(); return 1 }
    # 語に続けて書いたリダイレクト（bash>log <<X）は、bash と同じく語と演算子に分ける。
    # 演算子の前に付けられるのは fd の数字と {名前} だけ（2>/dev/null、{fd}>x）。
    if ((c == "<" || c == ">") && inword && escend != i - 1) {
      cflush()
      if (cur !~ /^([0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\})$/ && cur !~ /[<>&]$/) wend()
    }
    # <&0 / >&2 の & は複製リダイレクトの一部で、コマンドの区切りではない
    # |& は「標準出力と標準エラーをパイプする」1つの区切り。続く & を別の区切りにしない
    if (c == "&" && ch[i - 1] == "|" && escend != i - 1) return 1
    if (c == "&" && (ch[i - 1] == "<" || ch[i - 1] == ">") && escend != i - 1) { wadd(c); return 1 }
    # &> / &>> は標準出力と標準エラーのリダイレクトで、区切りではない（bash&>log <<X の受け手は bash）
    if (c == "&" && c2 == ">") { wend(); wadd(c); return 1 }
    if (c == "|" && ch[i - 1] == ">" && escend != i - 1) { wadd(c); return 1 }
    if (c == ";" || c == "&" || c == "|" || c == "(" || c == ")") { fin_cmd(c); return 1 }
    wadd(c)
    return 1
  }
  emit(c)
  return 1
}
# 入力を1文字ずつ配列 ch に展開してから走査する。awk の substr は文字数を先頭から
# 数える実装があり（macOS の awk 等）、長い行で二乗時間になるため。
function chunk(i, k,   r, j) {
  r = ""
  for (j = i; j < i + k; j++) r = r ch[j]
  return r
}
function scan_line(line,   n, i, k, sp0, seg) {
  n = split(line, ch, "")
  sline = line
  cont = 0
  for (i = 1; i <= n; ) {
    sp0 = sp
    ci = i + off
    k = step(i, n)
    if (mode == "payload" && (sp0 > 0 || sp > sp0)) wadd(chunk(i, k))
    i += k
  }
  if (mode == "heredoc") out = out line "\n"
  else if (st == "N") {
    if (mode == "payload") {
      if (sp > 0) wadd("\n")
      else if (cont) wend()
      else fin_cmd("\n")
    } else emit("\n", cont)
  } else {
    if (mode == "payload") wadd("\n")
    else if (mode == "norm") qadd("\n")
  }
  # $( ) の中の heredoc は受け手の語を追跡していないため、置換内の現在のコマンドが
  # シェルかを生の文字列で判定する（`bash <<EOF` も `cat <<EOF | bash` も末尾の語がシェル）
  if (mode == "payload" && sp > 0 && hd_n > 0 && st == "N") {
    cflush()
    seg = substr(cur, pstart[sp] + 1)
    sub(/\n$/, "", seg)
    sub(/.*[;&|(`\n]/, "", seg)
    if (seg ~ /(^|[ \t\/])(ba|z|k|da|a)?sh([ \t<>]|$)/) for (k = 1; k <= hd_n; k++) hd_shell[k] = 1
  }
  if (hd_n > 0 && st == "N") { inhd = 1; hdi = 1 }
}
BEGIN {
  RSO = sprintf("%c", 30)
  UNINSPECTABLE = sprintf("%cHOOK_UNINSPECTABLE%c", 31, 31)
  st = "N"; sp = 0; hl = 0; lstart = 1; hd_base = 0; hd_n = 0; hdi = 0; inhd = 0; off = 0
  split("", hs_set); split("", fdw); nw = 0; inword = 0; cur = ""; pend = ""; pn = 0; curq = -1; prev_pipe = 0; rq_on = 0
}
{ lines[NR] = $0 }
inhd {
  t = $0
  if (hd_dash[hdi]) sub(/^\t+/, "", t)
  rem = ""; done = 0
  if (t == hd_marker[hdi]) done = 1
  else if (sp > 0 && index(t, hd_marker[hdi] ")") == 1) {
    # $( ) の中の heredoc は `EOF)` でも終端になる（bash は警告付きで受理する）
    done = 1
    rem = substr(t, length(hd_marker[hdi]) + 1)
  }
  if (done) {
    if (mode == "payload" && hd_shell[hdi]) payloads = payloads hd_body[hdi] RSO
    hdi++
    if (hdi > hd_n) {
      inhd = 0; hd_n = 0; hdi = 0; hd_base = 0
      if (rem != "") { off = length($0) - length(rem); scan_line(rem); off = 0 }
    }
  } else {
    hd_body[hdi] = hd_body[hdi] $0 "\n"
  }
  next
}
{ off = 0; scan_line($0) }
END {
  if (inhd) {
    for (k = hdi; k <= hd_n; k++) {
      if (mode == "payload") { if (hd_shell[k]) payloads = payloads hd_body[k] RSO }
      else out = out hd_body[k]
    }
  }
  if (mode == "payload") { printf "%s", payloads; exit }
  if (mode == "norm" && rq_on) {
    # 閉じていないクォートは、開き位置以降を生のまま残す
    tail = substr(lines[rq_line], rq_col)
    for (j = rq_line + 1; j <= NR; j++) tail = tail "\n" lines[j]
    out = out tail "\n"
  }
  printf "%s", out hoisted
}
AWK

hook_lex() {
  printf '%s\n' "$2" | awk -v mode="$1" "$HOOK_LEX_AWK" || hook_scan_failed
}

# ヒアドキュメントの本体だけを落とす（コミットメッセージや PR 本文に例示コマンドが
# 入るケースの誤検知を防ぐ）。開始行は残すので、終端後に続くコマンドは検知できる。
# クォートの中身は残す。SQL や接続文字列は `psql -c "DROP TABLE ..."` のように
# クォート引数として渡ることが多く、そこを落とすと検知できなくなるため。
hook_strip_heredoc_body() {
  hook_lex heredoc "$1"
}

# 判定用にコマンドを正規化する。データでしかない部分を落として誤検知を防ぐ。
#   - ヒアドキュメントの本体（コミットメッセージや PR 本文に例示コマンドが入る）
#   - クォートで囲まれた文字列（-m "fix -n bug" など）。複数行にまたがるものも含む
# 行継続の結合はヒアドキュメント除去・クォート除去の後に行う。ヒアドキュメント
# 終端行の検出は生の行構造に依存するため、先に結合してしまうと本体除去が
# 正しく働かなくなる。
# 別のシェルへ渡される文字列（`bash -c "..."`, `bash <<EOF` の本体, `eval ...`）は
# 実行されるコマンドなので、同じ正規化を再帰的にかけた結果を続けて出す。
# force-push / no-verify の各 hook はこの出力を判定するため、インタープリタ経由でも
# 同じ検査が効く。深さは入れ子の -c を無限に辿らないための上限。
hook_normalized_command() {
  local depth="${2:-0}" payload
  hook_join_line_continuations "$(hook_lex norm "$1")"
  while IFS= read -r -d $'\036' payload; do
    # HOOK_BODY_MARK が設定されているときは、別のシェルへ渡される本体の前に、その印だけの行を挟む。
    # 本体は外側のコマンドの「次の行」として後ろにつながれるため、実行順（本体が外側の途中で動く）を
    # 呼び出し側が復元できるようにする（block-force-push.sh の cd 追跡。未設定なら出力は変わらない）。
    [ -n "${HOOK_BODY_MARK:-}" ] && printf '%s\n' "$HOOK_BODY_MARK"
    if [ "$depth" -lt 8 ]; then
      hook_normalized_command "$payload" $((depth + 1))
    else
      # 上限を超えた入れ子は正規化せず生のまま出す（落とすと検査をすり抜けるため）
      printf '%s\n' "$payload"
    fi
  done < <(hook_lex payload "$1")
}

# printf の出力が大きすぎて検査できないとき、hook_lex の payload にこの印が入る。
# 先頭だけを見て通すと後ろに隠したコマンドを見逃すため、block 系の hook はここで拒否する。
hook_reject_uninspectable() {
  case "$1" in
    *$'\037HOOK_UNINSPECTABLE\037'*)
      hook_block "恒常ルール違反: 検査できないほど大きな出力を組み立てて（printf の巨大な幅指定など）シェルへ渡さない。"
      ;;
  esac
}

# 書き込まれようとしている内容。Edit / Write の new_string / content に加え、NotebookEdit の
# new_source と MultiEdit 形式の edits[].new_string も取り出す（#282）。
hook_content() {
  echo "$HOOK_INPUT" | jq -r '[.tool_input.new_string, .tool_input.content, .tool_input.new_source,
    (.tool_input.edits // [] | if type == "array" then .[] | objects | .new_string else empty end)]
    | map(strings) | join("\n")'
}

# 対象ファイルのパス（NotebookEdit は notebook_path。取れない場合は空）
hook_file_path() {
  echo "$HOOK_INPUT" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty'
}

# 作業ディレクトリ。Antigravity は hooks.json の置き場が cwd になるため、
# git の状態を見るには workspacePaths を使う必要がある。
hook_workspace() {
  echo "$HOOK_INPUT" | jq -r '.workspacePaths[0] // .cwd // empty'
}

hook_is_antigravity() {
  [ "$(echo "$HOOK_INPUT" | jq -r 'has("toolCall")')" = "true" ]
}

# `git config [<オプション>...] alias.<名前> <値>` の書き込みか。$1 はコマンド文字列。
# alias の値に `commit -n` / `push -f` を隠すと、サブコマンドが alias 名になって
# --no-verify / force push の判定に掛からない（`git -c alias.` と同じ迂回）。値の中身は
# 後続のコマンドとの組み合わせで効くため見ずに、alias の書き込みを全て対象にする。
# キーは git config のオプション（とその引数）の直後に置かれたものだけを見る
# （`git config user.name alias.foo` は値）。
# 値なしで終わる単純なキー（`git config alias.p`）だけは読み取り。それ以外の alias. キーは全て書き込み扱い。
# 引数を取らない既知のオプション（--global など）は次のトークンを消費しないものとして先に目印へ置き換え、
# 未知のオプションだけが次のトークンを引数として消費しうる安全側の解析にする。
# 読み取りと認めるのは `git <グローバルオプション> config <引数なしの既知オプション>* <読み取りフラグ>
# <引数なしの既知オプション>* <キー> [<値パターン>]` の構造だけ。それ以外（未知のオプション、引数を取るオプション、
# 省略形、--no-get のような打ち消し、`-C --get` のようにフラグに見える引数）は全て書き込み扱いにする。
# 引数を取るオプションの一覧は持たない（省略形や新しいオプションで漏れるため）。
# 一致すれば 0、しなければ 1 を返す。
hook_git_config_alias_write() {
  local sp='[[:space:]]+'
  # 引数を取らない既知のオプション（--no- 付きの打ち消し形を含む）。直後のトークンを消費しないので、
  # 判定の前に1語の目印 mark へ置き換える。置き換えないと、下の「未知のオプションは次のトークンを
  # 引数として消費しうる」という安全側の解析が `--global user.name alias.foo` の user.name を
  # --global の引数と見て、alias.foo をキーと誤認する（#364）。mark は `-` で始まらない1語なので、
  # 未知のオプション（`--file mark alias.x`）の引数としても、単独のオプションとしても読まれる。
  local mark='NOARGOPT'
  local noarg='' name
  for name in global local system worktree null show-origin show-scope name-only includes fixed-value; do
    noarg="${noarg}${noarg:+|}--${name}|--no-${name}"
  done
  noarg="${noarg}|-z|--no-type|--bool|--int|--bool-or-int|--bool-or-str|--path|--expiry-date|--all"
  local sub="s/([[:space:]])(${noarg})([[:space:]]|\$)/\\1${mark}\\3/g"
  # 隣り合うオプションは間の空白を共有するため、2回かける。
  local marked
  marked=$(printf '%s' "$1" | hook_sed -E -e "$sub" -e "$sub") || return 1
  # 値なしの読み取り（`git config alias.p`）は書き込みではない（#354）。許すのは、キーが
  # alias.[A-Za-z0-9_.-]+ に完全一致し（前後の引用符だけは可）、空白を挟まず直後がコマンドの終端か
  # 区切り（行末、; & | )）のときだけ。空白を挟む形を認めないのは、hook_normalized_command が
  # 空白を含むクォート値を丸ごと消すため（`bash -c "git config alias.ci 'commit -n'"` の本体が
  # `git config alias.ci ` になる）。値の消えた書き込みを読み取りと見誤らない。キーに $ ( ` 引用符の途中混入などが入る形や、直後に値・継続の
  # \ や ` が続く形は、従来どおり書き込みとして残す。該当するキーだけを無害な語へ置き換えてから
  # 従来の判定にかける。
  marked=$(printf '%s' "$marked" | hook_sed -E \
    -e "s/(^|[[:space:]])['\"]?alias[.][A-Za-z0-9_.-]+['\"]?(\$|[;&|)])/\1KEYREAD\2/g" \
    -e "s/(^|[[:space:]])['\"]?alias[.][A-Za-z0-9_.-]+['\"]?(\$|[;&|)])/\1KEYREAD\2/g") || return 1
  local opt="${sp}(${mark}|-[^[:space:]]+(${sp}[^[:space:]-][^[:space:]]*)?|set)"
  local gopts='([[:space:]]+(-[Cc][[:space:]]+[^[:space:]]+|--[A-Za-z-]+[[:space:]]+[^[:space:]-][^[:space:]]*|-[^[:space:]]+))*'
  local pre='(^|[;&|(`{[:space:]/])git'
  local re="${pre}${gopts}${sp}config(${opt})*${sp}['\"]?alias\.[^[:space:]]"
  local readflag='(--get(-all|-regexp|-urlmatch|-color|-colorbool)?|--unset(-all)?|--list|-l|--remove-section|--rename-section)'
  # 読み取りフラグの後ろは、最初のオペランドがキーで、残りは値パターンなので全て読み取り
  # （`--get user.name alias.foo` の alias.foo は値パターン）。直後が `-` で始まるトークン（--no-get など）と、区切り文字（; & | ` ( ) < >）を含む後続は認めない。
  local read_re="^[;&|(\`{[:space:]/]?git${gopts}${sp}config(${sp}${mark})*${sp}${readflag}(${sp}${mark})*${sp}['\"]?[^-[:space:]'\"][^[:space:];\&|\`()<>]*(${sp}[^;\&|\`()<>]*)?\$"
  printf '%s' "$marked" \
    | hook_grep -oiE "$re" \
    | hook_grep -qviE "$read_re"
}

# ツール実行をブロックしてスクリプトを終了する
hook_block() {
  trap '' USR1
  if hook_is_antigravity; then
    jq -n --arg r "$1" '{decision: "deny", reason: $r}'
    exit 0
  fi
  echo "$1" >&2
  exit 2
}

# ブロックせず、ユーザーに実行可否の確認を求める。
# Claude Code は hookSpecificOutput.permissionDecision で、Antigravity は
# decision:"ask" で確認プロンプトへエスカレートできる（Antigravity は
# hook-lib.sh 冒頭のコメントのとおり {} でも確認プロンプトへ進むが、理由を
# 添えられるよう明示的に decision:"ask" を返す）。
hook_ask() {
  if hook_is_antigravity; then
    jq -n --arg r "$1" '{decision: "ask", reason: $r}'
    exit 0
  fi
  jq -n --arg r "$1" \
    '{
      "hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "ask",
        "permissionDecisionReason": $r
      }
    }'
  exit 0
}

# 何も咎めずに終了する。stdout には何も出さない。
#
# Antigravity のドキュメントは PreToolUse の decision を必須と書いているが、実測では
#   - {} を返す        → 権限確認へエスカレートし、ヘッドレスでは自動拒否される
#   - 何も出さない     → そのまま通常の権限判定に進む（期待どおり）
# となる。{"decision":"allow"} は Antigravity 自身の権限確認まで潰すので使わない。
# block 系は、走査の失敗の印（hook_scan_failed）があれば通さずに拒否する。
hook_pass() {
  if [ "${HOOK_FAIL_CLOSED:-0}" = 1 ] && [ -d "$HOOK_SCAN_FLAG" ]; then
    hook_fail_closed "コマンドの字句解析に失敗した。"
  fi
  exit 0
}
