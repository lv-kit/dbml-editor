#!/usr/bin/env bash
# .claude/hooks/block-db-prod-connection.sh
# 本番/staging環境を指すDB接続文字列・ホスト指定を含むコマンドを常にブロックする。
# オーバーライド不可（ユーザー確認では解除しない）。
# Claude Code / Antigravity から呼ばれる（契約差は hook-lib.sh）。

# 「常にブロック」のガードなので、検査できない環境では fail-closed にする
# （hook-lib.sh の hook_fail_closed 参照）。hook-lib.sh 自体を読み込めない場合も同様。
HOOK_FAIL_CLOSED=1
. "$(dirname "${BASH_SOURCE[0]}")/hook-lib.sh" || {
  IFS= read -r -d '' _in
  case "$_in" in
    *'"toolCall"'*)
      printf '%s\n' '{"decision":"deny","reason":"恒常ルール違反(fail-closed): hook-lib.sh を読み込めないため検査できない。"}'
      exit 0
      ;;
  esac
  echo "恒常ルール違反(fail-closed): hook-lib.sh を読み込めないため検査できない。" >&2
  exit 2
}

hook_read_input || exit 0
hook_load_command
[ -z "$CMD" ] && hook_pass
# 巨大なコマンドは解析の途中でメモリを使い切るので、解析する前に拒否する（hook-lib.sh 参照）。
hook_reject_oversized "$CMD"

STRIPPED=$(hook_strip_heredoc_body "$CMD")

# ヒアドキュメント本体除去は「コミットメッセージやPR本文に紛れ込んだ例示コマンド」
# （`git commit -F - <<EOF`, `gh pr create --body-file - <<EOF`, `cat > notes.md <<EOF`等）
# の誤検知を防ぐためのもの。ヒアドキュメントの受け手がシェル/DBクライアントで本体が
# 実際にコマンドとして実行される場合は、本体を含む元のCMDも判定対象にする
# （詳細は hook-lib.sh の hook_interpreter_heredoc_target）。
# 判定文字列が行継続（`-h \` の次行にホスト名など）で分断されると見逃すため、
# 行継続を結合してから判定する。
# `"psql"` / `\psql` / `ps""ql` のように実行ファイルを変えないクォート・バックスラッシュは
# 判定前に外す（hook_strip_word_obfuscation。空白を含むクォートは残る）。
CHECK_TARGET="$(hook_strip_word_obfuscation "$(hook_join_line_continuations "$(hook_interpreter_heredoc_target "$CMD" "$STRIPPED")")")"
# echo / git commit -m などの「文字列を出力・記録するだけのコマンド」の引数を落とした版。
# DB クライアント名や ssh / docker の名前がコマンドとして現れることを前提にする判定
# （CLI 名と -h、host= / service=、docker -e、間接実行）はこちらで行う。引数を実行しうる形
# （`echo ... | bash`、`git bisect run`、置換、ヒアドキュメントなど）では何も落とさないので、
# CHECK_TARGET と同じになる（hook-lib.sh の hook_drop_data_only_args 参照）。
# 接続 URL・--host・PGHOST・DATABASE_URL は、コマンドに依らず文字列だけで判定するので CHECK_TARGET のまま。
EXEC_TARGET="$(hook_strip_word_obfuscation "$(hook_drop_data_only_args "$(hook_join_line_continuations "$(hook_interpreter_heredoc_target "$CMD" "$STRIPPED")")")")"

# prod / production / staging / stg を単語境界で検知する。連番付き（prod1, prod01,
# staging2）も対象にするため、語の後ろの数字は許容する。
# 境界文字に -/._: なども含める（prod-db, db.production.internal のような
# ホスト名では英数字以外の区切り文字がトークン境界になるため）。
PROD_RE='(^|[^A-Za-z0-9])(prod|production|prd|live|staging|stg)[0-9]*([^A-Za-z0-9]|$)'

# 1) DB接続URL（postgres://, mysql://, mariadb://, mongodb://, mongodb+srv://, redis://, rediss:// 等）。
# SQLAlchemy等が使うdriver修飾スキーム（postgresql+psycopg://, mysql+pymysql:// 等）も対象にする。
# usql の短縮スキーム（pg / my / ora / oracle / cr / ch / clickhouse / mysqlx / libsql 等）も対象にする。
# 短い名前が別の語の一部（https の ps など）に当たらないよう、左に英数字が無いものだけを見る。
CONN_RE='(^|[^A-Za-z0-9])(postgres(ql)?|mysql|mysqlx|mariadb|mongodb|rediss?|cockroachdb|sqlserver|mssql|pg|my|ora|oracle|cr|ch|clickhouse|libsql)(\+[A-Za-z0-9_]+)?://[^[:space:];&|]*'
if printf '%s' "$CHECK_TARGET" | hook_grep -qiE "$CONN_RE"; then
  CONN_MATCH=$(printf '%s' "$CHECK_TARGET" | hook_grep -oiE "$CONN_RE")
  # 接続先が手元（localhost / 127.0.0.1 / ::1）のときは、パスのデータベース名（app_staging_copy_test）に
  # prod / staging が含まれても本番への接続ではない。ホスト部が手元だけのものは、クエリ（?host=prod-db）だけを見る。
  CONN_MATCH=$(printf '%s\n' "$CONN_MATCH" | awk '{
    u = $0; sub(/^[^:]*:\/\//, "", u)
    auth = u; sub(/[\/?].*$/, "", auth); sub(/^[^@]*@/, "", auth)
    h = tolower(auth); sub(/:[0-9]+$/, "", h)
    if (h == "localhost" || h == "127.0.0.1" || h == "[::1]") { q = u; if (sub(/^[^?]*\?/, "", q)) print q; next }
    print
  }' || hook_scan_failed)
  if printf '%s' "$CONN_MATCH" | hook_grep -qiE "$PROD_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境と思われるDB接続文字列（prod/production/staging）を含むコマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
fi

# 2) --host / PGHOST / PGSERVICE / DB_HOST / DATABASE_HOST などのホスト指定。
# docker run --hostname のようにコンテナ自身の名前を決めるだけのオプションは
# DB接続先ではないので対象にしない（--host の直後が = か空白のものだけを見る）。
HOSTFLAG_RE='(PGHOST|PGHOSTADDR|DB_HOST|DATABASE_HOST)[=[:space:]]+[^[:space:];&|]+'
if printf '%s' "$CHECK_TARGET" | hook_grep -qiE "$HOSTFLAG_RE"; then
  HOSTFLAG_MATCH=$(printf '%s' "$CHECK_TARGET" | hook_grep -oiE "$HOSTFLAG_RE")
  if printf '%s' "$HOSTFLAG_MATCH" | hook_grep -qiE "$PROD_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境と思われるホスト指定（prod/production/staging）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
fi

# --host / getopt の省略形（--ho / --hos）は、vite --host や npm run dev -- --host のように DB と無関係の
# コマンドでも使う。DB クライアント・マイグレーション等のコマンドと同じコマンドに現れるときだけ見る。
# echo / git commit -m などの文字列データは EXEC_TARGET で落ちている。
DBTOOL_RE="(^|[[:space:]/'\"();&|\`!])(${HOOK_DB_CLI_ALT}|pgbench|pg_isready|createdb|dropdb|createuser|dropuser|vacuumdb|reindexdb|dbmate|flyway|liquibase|goose|atlas|sqlx|diesel|alembic|knex|sequelize|typeorm|drizzle-kit|supabase|django-admin|manage\.py|prisma[[:space:]]+(migrate|db)|rails[[:space:]]+db|rake[[:space:]]+db:|mix[[:space:]]+ecto)([[:space:]'\"<>]|&>|\$)|[[:space:]]db:[a-z_:]+|ecto\.[a-z]+"
LONGHOST_RE='(^|[[:space:]])--ho(st|s)?[=[:space:]]+[^[:space:];&|]+'
if printf '%s' "$EXEC_TARGET" | hook_grep -qiE "$LONGHOST_RE" && printf '%s' "$EXEC_TARGET" | hook_grep -qiE "$DBTOOL_RE"; then
  LONGHOST_MATCH=$(printf '%s' "$EXEC_TARGET" | hook_grep -oiE "$LONGHOST_RE" | hook_sed -E 's/^[[:space:]]*--ho(st|s)?[=[:space:]]+//')
  if printf '%s' "$LONGHOST_MATCH" | hook_grep -qiE "$PROD_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境と思われるホスト指定（prod/production/staging）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
fi

# PGSERVICE=<名前>（libpq のサービス名）。echo や git commit -m の引数データ
# （`echo PGSERVICE=prod`）まで止めないよう、環境変数の代入（コマンド位置・export /
# declare -x / typeset -x・env の直後）に限る。前置きコマンドのオプション
# （env -i / sudo -u root / declare -x）は値ごと読み飛ばす。
# 値を取るオプション（前置きコマンドごとの一覧は hook-lib.sh の hook_wrap_prefix_re）の次の語だけを
# 値として読み飛ばす（`sudo -n echo PGSERVICE=prod` の echo を値と誤認しない）。
WRAP_PREFIX_RE="$(hook_wrap_prefix_re sudo env command exec)"
# export / declare -x / typeset -x / local -x は値なしの名前も並べられる
# （`export FOO PGSERVICE=prod`）ので、その分岐でだけ =値 を省略可能にする
# （コマンド位置の分岐で省略可能にすると `echo PGSERVICE=prod` の echo を名前と誤認する）。
# 前置きコマンドはパス付き（/usr/bin/env）やバックスラッシュ付き（\env）でも書けるので、
# 境界に / と \ を含める。docker run / kubectl run の `-e` / `--env` による環境変数指定も対象。
# $1: 前置きコマンド名の左境界の文字クラス、$2: コマンド位置の直前の記号クラス
pgservice_re() {
  printf '%s' '((^|'"$2"'[[:space:]]*|(^|'"$2"'[[:space:]]*)((time|then|do|else|elif|if|while|until|!)[[:space:]]+(-[A-Za-z]+[[:space:]]+)*)+|(^|'"$1"')'"${WRAP_PREFIX_RE}"')([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)*|(^|'"$1"')(export|declare|typeset|local)[[:space:]]+(-[A-Za-z-]*[[:space:]]+)*([A-Za-z_][A-Za-z0-9_]*(=[^[:space:]]*)?[[:space:]]+)*)PGSERVICE=[^[:space:];&|]+'
}
# コマンド位置の直前の記号には、case のパターン直後の ) も含める（`x)PGSERVICE=値 psql`）。
PGSERVICE_RE="$(pgservice_re '[;&|()`{[:space:]/\\]' '[;&|()`{]')"
# docker run / kubectl run 等の `-e` / `--env` による指定。grep -e / sed -e / echo -e を
# 誤検知しないよう、コンテナ・オーケストレーションの CLI を含むセグメントに限る。
# CLI 名の左境界には、空白なしで前に付く記号（`a;docker`、`$(docker`、`x)docker`、alias 値の `!docker`）も含める
# （DBCLI_RE の説明を参照）。INDIRECT_EXEC_RE / ENV_SPLIT_RE も同じ。
PGSERVICE_ENVFLAG_RE=$'(^|[[:space:]/\'";&|()`!])((docker|podman|nerdctl|finch)(-compose)?|kubectl|oc)[[:space:]][^;&|]*[[:space:]](-[A-Za-z]*e[[:space:]=]*|--env[[:space:]=]+)PGSERVICE=[^[:space:];&|]+'
PGSERVICE_QUOTED_RE=$'(^|[^A-Za-z0-9_])PGSERVICE=([^[:space:];&|\'"]*("[^"]*"|\'[^\']*\'))+[^[:space:];&|\'"]*'
# bash -c / eval / ヒアドキュメントに渡された文字列の中の代入も、同じ判定にかける
# （`bash -c 'PGSERVICE="prod db" psql'`）。入れ子は上限8段まで。
quoted_pgservice_all() {
  local text="$1" depth="${2:-0}" payload
  quoted_pgservice_values "$text"
  [ "$depth" -lt 8 ] || return 0
  while IFS= read -r -d $'\036' payload; do
    quoted_pgservice_all "$payload" $((depth + 1))
  done < <(hook_lex payload "$text")
}
# 空白を含むサービス名（pg_service.conf の `[prod service]`）はクォートされる。正規化で
# 消える前に、クォート付きで空白を含む値だけを別途判定する（クォート無しや空白無しの
# 値は正規化後の判定が受け持つので、コミットメッセージ内の `PGSERVICE=prod` は拾わない）。
# 値の一部だけクォートした形（PGSERVICE=prod" "service）も対象にするため、値はクォート断片を
# 含む語として取り出し、クォート記号を空白に置き換えてから判定する。クォートを含まない値は
# 正規化後の判定が受け持つ。
# クォートの外にある `PGSERVICE=` の値のうち、クォート断片を含むものだけを出力する
# （クォート記号は空白にする）。クォートされた文字列の内側（コミットメッセージの
# `-m "fix PGSERVICE=prod" -m "more"` など）の PGSERVICE= は代入ではないので見ない。
# 別々のクォート引数をまたいで値を取らないよう、語の境界（クォート外の空白と ; & |）で打ち切る。
quoted_pgservice_values() {
  printf '%s\n' "$1" | awk '
    {
      # 文字配列へ展開して走査する（substr で1文字ずつ読むと、長い行で二乗時間になる）
      n = split($0, ch, ""); q = ""
      for (i = 1; i <= n; i++) {
        c = ch[i]
        if (q != "") { if (c == q) q = ""; continue }
        if (c == "\\") { i++; continue }
        if (c == "\047" || c == "\"") { q = c; continue }
        if ((c != "P" && c != "p") || i + 9 > n) continue
        key = ""
        for (k = i; k <= i + 9; k++) key = key ch[k]
        if (toupper(key) != "PGSERVICE=") continue
        if (i > 1 && ch[i - 1] ~ /[A-Za-z0-9_]/) continue
        j = i + 10; v = ""; qq = ""; had = 0
        for (; j <= n; j++) {
          d = ch[j]
          if (qq == "") {
            if (d == "\047" || d == "\"") { qq = d; had = 1; v = v " "; continue }
            if (d ~ /[ \t;&|]/) break
            v = v d
          } else if (d == qq) { qq = ""; v = v " " }
          else v = v d
        }
        if (had) print v
        i = j - 1
      }
    }' || hook_scan_failed
}
# コミットメッセージ等のクォート本文（`git commit -m "env -i PGSERVICE=prod を説明"`）を
# 代入と誤認しないよう、空白を含むクォート文字列を落とした正規化後の文字列で判定する
# （代入の値は通常クォートされないか、クォートされても空白を含まない）。
# hook_normalized_command は `bash <<EOF` の本文や `bash -c` / `eval` の中身も続けて返すので、
# インタプリタ経由の代入も対象になる。
PGSERVICE_TARGET="$(hook_normalized_command "$CMD")"
if printf '%s' "$PGSERVICE_TARGET" | hook_grep -oiE "$PGSERVICE_RE" | hook_sed -E 's/^.*[Pp][Gg][Ss][Ee][Rr][Vv][Ii][Cc][Ee]=//' | hook_grep -qiE "$PROD_RE"; then
  hook_block "恒常ルール違反: 本番/staging環境と思われるサービス名（PGSERVICE）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
fi
if printf '%s' "$EXEC_TARGET" | hook_grep -oiE "$PGSERVICE_ENVFLAG_RE" | hook_sed -E 's/^.*[Pp][Gg][Ss][Ee][Rr][Vv][Ii][Cc][Ee]=//' | hook_grep -qiE "$PROD_RE"; then
  hook_block "恒常ルール違反: 本番/staging環境と思われるサービス名（PGSERVICE）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
fi
if quoted_pgservice_all "$CHECK_TARGET" | hook_grep -qiE "$PROD_RE"; then
  hook_block "恒常ルール違反: 本番/staging環境と思われるサービス名（PGSERVICE）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
fi
# ssh / su -c / runuser -c / script -c / tmux / docker exec / kubectl exec / python -c 等に渡すクォート文字列はリモートや
# 別プロセスで実行されるが、hook_normalized_command は中身を追わない（bash -c / eval /
# ヒアドキュメントのみ）。これらを含むコマンドでは、クォートを残した CHECK_TARGET にも
# クォート記号を境界に含めた判定をかける（コミットメッセージ等の誤検知はこの場合だけ許容する）。
# 間接実行の文字列では、クォート先頭の素の代入（`ssh db1 "PGSERVICE=prod psql"`）や
# クォート無し（`ssh db1 PGSERVICE=prod psql`）も対象にするため、コマンド位置の記号に
# クォートと空白を含める。`\ssh` / `"ssh"` のような難読化は hook_strip_word_obfuscation で外す。
INDIRECT_EXEC_RE=$'(^|[[:space:]/\\\'";&|()`!])(ssh|su|runuser|doas|script|tmux|screen|docker|podman|nerdctl|kubectl|oc|python[0-9.]*|ruby|node|perl|php|deno|bun|env[[:space:]]+(-[A-Za-z]*S|--s[a-z-]*))([[:space:]\'"<>]|&>|$)'
INDIRECT_TARGET="$(hook_strip_word_obfuscation "$EXEC_TARGET")"
# env -S / --split-string は、他のオプションの後ろ（`env -i -S "..."`）でも、値を連結した形
# （`-SPGSERVICE=prod psql`、`--split-string=...`）でも文字列を分割して実行する。-S 以降のセグメントに
# ある PGSERVICE= の値を判定する。
ENV_SPLIT_RE=$'(^|[[:space:]/\'";&|()`!])env[[:space:]]+([^;&|]*[[:space:]])?(-[A-Za-z]*S|--s[a-z-]*)[^;&|]*'
if printf '%s' "$INDIRECT_TARGET" | hook_grep -oiE "$ENV_SPLIT_RE" | hook_grep -oiE $'PGSERVICE=[^[:space:]\'";&|]*([\'"][^\'"]*[\'"])?[^[:space:]\'";&|]*' | hook_sed -E 's/^[Pp][Gg][Ss][Ee][Rr][Vv][Ii][Cc][Ee]=//' | hook_grep -qiE "$PROD_RE"; then
  hook_block "恒常ルール違反: 本番/staging環境と思われるサービス名（PGSERVICE）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
fi
if printf '%s' "$INDIRECT_TARGET" | hook_grep -qiE "$INDIRECT_EXEC_RE"; then
  # ssh / docker / python 等に渡す引用文字列は、hook_lex の payload では追えない。クォートの内側の
  # `PGSERVICE="foo prod"` も判定するため、クォート断片を含む値を正規表現でも読む
  # （コミットメッセージ等の誤検知は、この実行ファイルを含む場合だけ許容する）。
  if printf '%s' "$INDIRECT_TARGET" | hook_grep -oiE $'PGSERVICE=([^[:space:];&|\'"\\\\]*\\\\.)+[^[:space:];&|\'"\\\\]*' | hook_sed -E 's/^[Pp][Gg][Ss][Ee][Rr][Vv][Ii][Cc][Ee]=//' | { tr '\\\\' '  ' || hook_scan_failed; } | hook_grep -qiE "$PROD_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境と思われるサービス名（PGSERVICE）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
  if printf '%s' "$INDIRECT_TARGET" | hook_grep -oiE "$PGSERVICE_QUOTED_RE" | hook_sed -E 's/^.*[Pp][Gg][Ss][Ee][Rr][Vv][Ii][Cc][Ee]=//' | { tr "\"'" '  ' || hook_scan_failed; } | hook_grep -qiE "$PROD_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境と思われるサービス名（PGSERVICE）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
  PGSERVICE_INDIRECT_RE="$(pgservice_re $'[;&|()`{[:space:]/\\\'"]' $'[;&|()`{[:space:]\'"]')"
  if printf '%s' "$INDIRECT_TARGET" | hook_grep -oiE "$PGSERVICE_INDIRECT_RE" | hook_sed -E 's/^.*[Pp][Gg][Ss][Ee][Rr][Vv][Ii][Cc][Ee]=//' | hook_grep -qiE "$PROD_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境と思われるサービス名（PGSERVICE）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
fi

# 2b) -h や host= はDBクライアント以外でも汎用的に使われる（grep -h, rsync -h,
# Host ヘッダ等）ので、DB CLI呼び出しであることを確認できた場合に限って検知する。
# mysql等は `-hHOST` のように区切り文字無しで直接値を続けられるため、区切りは任意にする。
# `-h  prod-db`（空白が複数）も値として扱う。
# `bash -c "psql -h prod-db"` / `ssh db1 'mysql -h prod-db'` のように引用文字列の先頭に
# 置かれた CLI も認識するため、境界にクォートを含める。
# 空白なしの連結（`echo a;psql`、`a&&psql`、`a|psql`）、コマンド置換・サブシェル（`$(psql`、
# `` `psql ``、`(psql`）、git の alias 値（`alias.x='!psql ...'`）でも CLI 名はコマンド位置に来るので、
# 左境界に ; & | ( ` ! も含める。case のパターン直後（`x)psql`）のための ) も含める。
# 右境界には、CLI 名の直後に空白なしで書いたリダイレクト（`psql>out.txt -h prod-db`、
# `mysql<dump.sql -h prod-db`）の < > と、`psql&>out.txt -h prod-db` の &> も含める
# （#235、#243。INDIRECT_EXEC_RE も同じ）。
DBCLI_RE="(^|[[:space:]/'\";&|()\`!])(${HOOK_DB_CLI_ALT})([[:space:]'\"<>]|&>|\$)"
# コマンドを ; & | と改行で区切る。クォートの中の ; & | では区切らない
# （`psql -c "select 1;" "host=prod-db"` の接続文字列を別セグメントにしない）。
split_unquoted_segments() {
  printf '%s\n' "$1" | awk '
    # 文字配列へ展開して走査し、一定の長さごとに出力する。substr で1文字ずつ読んだり、
    # セグメント全体を1文字ずつ連結したりすると、長い行で二乗時間になるため。
    function add(x) { out = out x; if (++len >= 256) { printf "%s", out; out = ""; len = 0 } }
    # ch[i] が区切りではなくリダイレクトの一部の & / | か（2>&1、psql&>out.txt、>|log）。
    # hook-lib.sh の hook_drop_data_only_args と同じ扱い（#243）。
    function redir_part(i, n) {
      if (ch[i] == "&") return ((i > 1 && ch[i - 1] ~ /[<>]/ && esc_at != i - 1) || (i < n && ch[i + 1] == ">"))
      if (ch[i] == "|") return (i > 1 && ch[i - 1] == ">" && esc_at != i - 1)
      return 0
    }
    {
      n = split($0, ch, ""); q = ""; out = ""; len = 0; esc_at = 0
      for (i = 1; i <= n; i++) {
        c = ch[i]
        if (q == "") {
          if (c == "\\") { add(c (i < n ? ch[i + 1] : "")); i++; esc_at = i; continue }
          if (c == "\047" || c == "\"") q = c
          else if (redir_part(i, n)) {}
          else if (c == ";" || c == "&" || c == "|") { print out; out = ""; len = 0; continue }
        } else if (c == q) q = ""
        add(c)
      }
      print out
    }'
}
# クォートの中の改行でセグメントを分けない版。libpq の接続文字列は空白の代わりに改行でも
# キーを区切れるので、行単位で読むと `psql "dbname=app` と `host=prod-db"` が別セグメントになり、
# 後ろの行に CLI 名が無いため見逃す。`dbname =` の次の行の `and host = prod-db` も、行頭の
# キーワードを SQL の述語と誤認して外してしまう。クォート内の改行を空白に置き換えて1セグメントに
# まとめ、改行をまたいだセグメントだけを出力する（またがないものは split_unquoted_segments と同じ）。
# 行単位の版と併用し、どちらかで見つかればブロックする。閉じていないクォートは、どこまでが
# 1つの文字列か分からないので出力しない（行単位の版だけで判定する）。
# クォートの外の語頭の # から行末まではコメントなので読まない。コメントの中のクォート
# （`# don't`）を開きクォートと読むと、後ろの行の別コマンドを同じセグメントにつないでしまう。
# 入力は行ごとに読み、状態だけを次の行へ持ち越す（全体を1本の文字列にまとめて文字配列へ
# 展開すると、大きな入力でメモリを使い切る）。組み立て中のセグメントは一定の長さごとに seg に
# 貯める。全体を1文字ずつ連結すると、長いクォート（生成 SQL など）で二乗時間になるため。
split_segments_joining_quoted_newlines() {
  printf '%s\n' "$1" | awk '
    function add(x) { out = out x; if (++len >= 256) { seg[++ns] = out; out = ""; len = 0 } }
    # ch[i] が区切りではなくリダイレクトの一部の & / | か（2>&1、psql&>out.txt、>|log）。
    # hook-lib.sh の hook_drop_data_only_args と同じ扱い（#243）。
    function redir_part(i, n) {
      if (ch[i] == "&") return ((i > 1 && ch[i - 1] ~ /[<>]/ && esc_at != i - 1) || (i < n && ch[i + 1] == ">"))
      if (ch[i] == "|") return (i > 1 && ch[i - 1] == ">" && esc_at != i - 1)
      return 0
    }
    function flush(   k) {
      if (joined) { for (k = 1; k <= ns; k++) printf "%s", seg[k]; print out }
      out = ""; len = 0; ns = 0; joined = 0
    }
    {
      # 行の境目の改行。クォートの外なら区切り、中なら空白にしてつなぐ。
      # 直前の行が \ で終わっていたら（エスケープされた改行）、その場で空白にしてある。
      if (NR > 1) {
        if (escnl) escnl = 0
        else if (q == "") flush()
        else { add(" "); joined = 1 }
      }
      n = split($0, ch, ""); esc_at = 0
      for (i = 1; i <= n; i++) {
        c = ch[i]
        if (c == "\\" && q != "\047") {
          if (i < n) { add(c ch[i + 1]); i++; esc_at = i }
          else { add(c " "); escnl = 1 }
          continue
        }
        if (q == "") {
          if (c == "#" && (i == 1 || (ch[i - 1] ~ /[ \t;&|(]/ && esc_at != i - 1))) break
          if (c == "\047" || c == "\"") q = c
          else if (redir_part(i, n)) {}
          else if (c == ";" || c == "&" || c == "|") { flush(); continue }
        } else if (c == q) q = ""
        add(c)
      }
    }
    END { if (q == "") flush() }'
}
# 空白付きの `host = value` のうち、SQL の述語（`where host = production`）を判定から外す。
# 直前の語が SQL のキーワード（where / and / or / on / having / when / not）のものだけを対象にする。
# libpq の接続文字列は `キー=値` の並びで、= を持たない語を host の前に置けないため、この形は
# 接続文字列にならない。ただしキーワードの直前が = のとき（`password = and host = prod-db`）は
# キーワードが前のキーの値なので外さない。キーワードは空白の直後か先頭にある独立した語に限る
# （間にクォートと ( だけは挟める）。libpq のクォート無しの値は空白まで続き、\ は次の空白を
# エスケープするので、`dbname=add-on host = prod-db`、`dbname=a"and host = prod-db`、
# `dbname=a\ and host = prod-db` のキーワードは値の一部で、外さない。-c の値の位置は解析しない（オプション解析は
# 回帰を繰り返したため）。SQL 本文中の接続文字列（`dblink('host = prod-db')`）は
# 直前がキーワードでないので、従来どおり判定される。空白無しの `host=value` には触れない。
strip_sql_host_predicates() {
  printf '%s\n' "$1" | awk '
    BEGIN {
      # awk の正規表現は大文字小文字を無視できないので、文字クラスで書く
      re = "([Ww][Hh][Ee][Rr][Ee]|[Aa][Nn][Dd]|[Oo][Rr]|[Oo][Nn]|[Hh][Aa][Vv][Ii][Nn][Gg]|[Ww][Hh][Ee][Nn]|[Nn][Oo][Tt])[ \t]+([Hh][Oo][Ss][Tt]|[Hh][Oo][Ss][Tt][Aa][Dd][Dd][Rr]|[Ss][Ee][Rr][Vv][Ii][Cc][Ee])[ \t]*="
      mark = sprintf("%c", 1)
    }
    # 展開（$x / バッククォート）を含むセグメントは、展開後に語の並びが変わりうるので外さない
    # （`x="="; psql "password $x and host = prod-db"` は有効な接続文字列になる）。
    # 目印に使う制御文字を含むセグメントも外さない。
    /[$`]/ || index($0, mark) { print; next }
    {
      # 照合した箇所の直後に目印を置いてから分割する。照合のたびに残りの文字列を切り出すと
      # 二乗時間になるため（述語を大量に含む生成 SQL で hook が止まる）。
      line = $0
      gsub(re, "&" mark, line)
      n = split(line, part, mark)
      tail = ""; seen = 0
      for (k = 1; k < n; k++) {
        match(part[k], re)
        pre = substr(part[k], 1, RSTART - 1)
        hit = substr(part[k], RSTART)
        # 直前の文脈は末尾だけを見る。切り詰めた文脈が記号と空白だけで尽きたときは、
        # 先頭とは言えないので外さない。
        ctx = tail pre
        cut = (seen + length(pre) > length(ctx))
        sub(/["\047(]*$/, "", ctx)
        standalone = ((ctx == "" && !cut) || ctx ~ /[ \t]$/)
        sub(/[ \t]+$/, "", ctx)
        if (standalone && !(ctx == "" && cut) && ctx !~ /[=\\]$/) hit = substr(hit, 1, length(hit) - 1) "_"
        printf "%s%s", pre, hit
        seen += length(pre) + length(hit)
        tail = substr(tail pre hit, length(tail pre hit) - 199)
      }
      print part[n]
    }' || hook_scan_failed
}
# DB CLI のセグメント1つについて、CLI 固有の接続先指定に prod/staging が含まれるか。
# sqlcmd -S host / sqlplus user/pw@host / mysqlsh user@host / mongo・mongosh の位置引数 host /
# duckdb md:<db> / clickhouse-client --connection <名前>。
segment_has_prod_cli_target() {
  local seg="$1" tok skip=0 after=""
  # sqlcmd -S <サーバ> / -S<サーバ>（大文字小文字を区別する。-s は区切り文字）。
  if printf '%s' "$seg" | hook_grep -qE "(^|[^A-Za-z0-9_])sqlcmd([[:space:]]|\$)"; then
    printf '%s' "$seg" | hook_grep -oE '(^|[[:space:]])-S[=[:space:]]*[^[:space:];&|]+' \
      | hook_sed -E 's/^[[:space:]]*-S[=[:space:]]*//' | hook_grep -qiE "$PROD_RE" && return 0
  fi
  # sqlplus user/pw@host、mysqlsh user@host、mongo(sh) user:pw@host: @ より後ろをホストとして見る。
  if printf '%s' "$seg" | hook_grep -qE "(^|[^A-Za-z0-9_])(sqlplus|mysqlsh|mongo(sh)?)([[:space:]]|\$)"; then
    printf '%s' "$seg" | hook_grep -oE '[^[:space:];&|@]*@[^[:space:];&|]+' \
      | hook_sed -E 's/^[^@]*@//' | hook_grep -qiE "$PROD_RE" && return 0
  fi
  # mongo / mongosh: 位置引数が host[:port][/db]。値を取るオプションの値は読み飛ばし、残りの位置引数を全て見る。
  if printf '%s' "$seg" | hook_grep -qE "(^|[^A-Za-z0-9_])mongo(sh)?([[:space:]]|\$)"; then
    after=$(printf '%s' "$seg" | hook_sed -E 's/^.*(^|[^A-Za-z0-9_])mongo(sh)?([[:space:]]|$)//')
    for tok in $after; do
      if [ "$skip" -eq 1 ]; then skip=0; continue; fi
      case "$tok" in
        --eval|--file|-u|-p|--username|--password|--authenticationDatabase|--authenticationMechanism|--port|--tlsCAFile|--tlsCertificateKeyFile|--tlsCertificateKeyFilePassword|--tlsCRLFile|--apiVersion|--gssapiServiceName|--gssapiHostName|--config|--eval-file|--host-name) skip=1; continue ;;
        -*) continue ;;
      esac
      printf '%s' "$tok" | hook_grep -qiE "$PROD_RE" && return 0
    done
  fi
  printf '%s' "$seg" | hook_grep -oiE '(^|[^A-Za-z0-9_])md:[^[:space:];&|]+' \
    | hook_sed -E 's/^[^:]*:// ' | hook_grep -qiE "$PROD_RE" && return 0
  printf '%s' "$seg" | hook_grep -oiE -e '--connection[=[:space:]]+[^[:space:];&|]+' \
    | hook_sed -E 's/^--connection[=[:space:]]+//' | hook_grep -qiE "$PROD_RE"
}
if printf '%s' "$EXEC_TARGET" | hook_grep -qiE "$DBCLI_RE"; then
  DBCLI_HOSTFLAG_RE='(^|[[:space:]])-h[=[:space:]]*[^[:space:];&|]+'
  if printf '%s' "$EXEC_TARGET" | hook_grep -qiE "$DBCLI_HOSTFLAG_RE"; then
    # -h の値が区切り無しで直接続く場合（-hprod-db）、フラグ文字列ごと
    # PROD_RE に渡すと "h" がprodの直前に来て単語境界と誤認されないため、
    # -h と区切り記号を取り除いた値だけを判定対象にする。
    DBCLI_HOSTFLAG_MATCH=$(printf '%s' "$EXEC_TARGET" | hook_grep -oiE "$DBCLI_HOSTFLAG_RE" | hook_sed -E 's/^[[:space:]]*-h[=[:space:]]*//')
    if printf '%s' "$DBCLI_HOSTFLAG_MATCH" | hook_grep -qiE "$PROD_RE"; then
      hook_block "恒常ルール違反: 本番/staging環境と思われるホスト指定（prod/production/staging）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
    fi
  fi

  # libpq のキーワード/値形式の接続文字列（psql "host=prod-db dbname=app"）と
  # サービス名（service=prod）。値だけを PROD_RE に渡す。libpq は = の前後の空白を
  # 許容する（`host = prod-db`）ので空白も読み飛ばすが、空白付きの形は値がクォートで
  # 始まらないものだけを対象にする。SQL 本文の `WHERE host = 'prod'`（空白付き・値を
  # クォート）を接続文字列と誤認しないため。空白無しの `host='x'` は従来どおり対象。
  # SQL 本文を判定から除去する方式は、`-c` の値の語数がシェル展開で変わる形や
  # dblink / COPY FROM PROGRAM 等で接続文字列まで消す回帰を繰り返したため採らない。
  # DBクライアントを呼んでいるセグメント（; & | と改行で区切る）の中だけを見る。
  # `echo host=prod; psql "host=localhost"` のように別コマンドの host= を拾わないため。
  # セグメントの先頭のコマンド（echo / git など）だけでは除外しない。引数を実行しないと確実に言える形
  # （`echo /usr/bin/psql host=prod-db`、`git commit -m 'psql host=prod-db'`）は、EXEC_TARGET の時点で
  # 引数が落ちている（hook_drop_data_only_args）。引数が残るのは `echo "psql host=prod-db" | bash`、
  # `echo "$(psql host=prod-db)"`、`git bisect run psql host=prod-db` のように引数を実行しうる形（#236）。
  # 2つの形は別々に照合する。1本にまとめると `-v host= --dbname=host="prod-db port=5432"` の
  # ように、空白付きの形が後ろの本物の接続指定（main がブロックしていた）を値として取り込み、
  # 隠してしまう（grep -o は一度照合した範囲を再利用しない）。
  KVHOST_RE=$'(^|[^A-Za-z0-9_])(host|hostaddr|service)=[\'"]*[^[:space:];&|\'"]+'
  KVHOST_SPACED_RE=$'(^|[^A-Za-z0-9_])(host|hostaddr|service)[[:space:]]*=[[:space:]]*[^[:space:];&|\'"]+'
  # 区切りは3通りで読む。引用符の中の区切りで分けない版（`psql -c "select 1;" "host=prod-db"` の
  # 接続文字列が psql と同じセグメントに残る）と、全ての ; & | で分ける版（`echo "$(echo a; psql
  # host=prod-db)"` や `echo "a\"b"; psql host=prod-db` のように、引用符の解釈を誤っても実行される
  # 区切りを見逃さない）、引用符の中の改行でも分けない版（改行をまたぐ接続文字列）。
  # どれかで見つかればブロックする。
  # 分割に失敗したら（awk の異常終了など）、接続文字列を見ないまま通さずに拒否する。
  SEGMENTS=$(
    split_unquoted_segments "$EXEC_TARGET" || exit 1
    split_segments_joining_quoted_newlines "$EXEC_TARGET" || exit 1
    # 引用符の解釈を誤らせうる構文（$( ) / バッククォート / エスケープしたクォート）があるときだけ、
    # 全ての区切りで分ける版も読む（引用符の中の `;` を実行される区切りと誤認しないため）。
    if printf '%s' "$EXEC_TARGET" | hook_grep -qE $'\\$\\(|`|\\\\["\']'; then
      # tr は UTF-8 のロケールで多バイト文字を読むと失敗する実装がある（macOS）。置き換えるのは
      # ASCII の記号だけなので、バイト単位で動かす。
      printf '%s\n' "$EXEC_TARGET" | LC_ALL=C tr ';&|' '\n\n\n' || exit 1
    fi
  ) || hook_fail_closed "接続文字列のセグメント分割に失敗した。"
  # DB クライアントを含むセグメントだけを残す。セグメントごとに grep を起動すると、行数の多い
  # コマンド（数千行の SQL）でプロセスの起動だけに分単位の時間がかかるため、1回の grep で絞る。
  # grep の終了コード 1 は該当なし。それ以外の失敗は検査できないので拒否する。
  # -a: 現在のロケールで不正なバイト列を含む入力を、GNU grep がバイナリ扱いして行を出さないのを防ぐ。
  SEGMENTS=$(printf '%s\n' "$SEGMENTS" | grep -aiE "$DBCLI_RE") || [ $? -eq 1 ] \
    || hook_fail_closed "接続文字列のセグメント絞り込みに失敗した。"
  while IFS= read -r SEGMENT; do
    [ -n "$SEGMENT" ] || continue
    # DB クライアントの --hostname（mycli など）。同じセグメントに DB クライアントがあるときだけ見る。echo の引数でも見る（`echo 'mycli --hostname prod-db' | bash`）
    # （`docker run --hostname prod-x alpine; psql dev` の --hostname はコンテナ名）。
    if printf '%s' "$SEGMENT" | hook_grep -oiE '(^|[[:space:]])--hostname[=[:space:]]*[^[:space:];&|]+' | hook_sed -E 's/^[[:space:]]*--hostname[=[:space:]]*//' | hook_grep -qiE "$PROD_RE"; then
      hook_block "恒常ルール違反: 本番/staging環境と思われるホスト指定（prod/production/staging）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
    fi
    # CLI ごとの接続先指定（URL でも -h/--host でも host= でもない形）。
    if segment_has_prod_cli_target "$SEGMENT"; then
      hook_block "恒常ルール違反: 本番/staging環境と思われる接続先指定（prod/production/staging）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
    fi
    SPACED_SEGMENT=$(strip_sql_host_predicates "$SEGMENT")
    if printf '%s' "$SEGMENT" | hook_grep -qiE "$KVHOST_RE" || printf '%s' "$SPACED_SEGMENT" | hook_grep -qiE "$KVHOST_SPACED_RE"; then
      KVHOST_MATCH=$({ printf '%s' "$SEGMENT" | hook_grep -oiE "$KVHOST_RE"; printf '%s' "$SPACED_SEGMENT" | hook_grep -oiE "$KVHOST_SPACED_RE"; } | hook_sed -E $'s/^[^=]*=[[:space:]]*[\'"]*//')
      if printf '%s' "$KVHOST_MATCH" | hook_grep -qiE "$PROD_RE"; then
        hook_block "恒常ルール違反: 本番/staging環境と思われる接続先指定（host= / service=）を含むDB操作コマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
      fi
    fi
  done <<< "$SEGMENTS"
fi

# 3) DATABASE_URL 等の環境変数へのインライン代入
ENVVAR_RE='([A-Z_]*DATABASE[A-Z_]*|[A-Z_]*DB[A-Z_]*)_?URL=[^[:space:];&|]+'
if printf '%s' "$CHECK_TARGET" | hook_grep -qiE "$ENVVAR_RE"; then
  ENVVAR_MATCH=$(printf '%s' "$CHECK_TARGET" | hook_grep -oiE "$ENVVAR_RE")
  if printf '%s' "$ENVVAR_MATCH" | hook_grep -qiE "$PROD_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境と思われるDB接続用環境変数（prod/production/staging）を含むコマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
fi

# 4) 名前で本番へ届く形。ssh / docker / kubectl / heroku / flyctl / gcloud / aws 等で、本番らしい名前
# （prod-server、-n prod、prod-db、-a myapp-prod、prod-instance）を指して DB クライアントやマイグレーションを
# 動かすもの。コマンドの区切り（; & |）ごとに、DB 操作の語・本番らしい名前・仲介コマンドの3つが揃うかを見る。
# 変数経由（psql $PROD_URL）は静的に解決できないので対象外。
WRAPPER_RE="(^|[[:space:]/'\"();&|\`!])(ssh|mosh|kubectl|oc|docker|podman|nerdctl|heroku|flyctl|fly|gcloud|aws|az|cloud[-_]sql[-_]proxy|doppler|op|aws-vault|railway|render|vercel|supabase|pscale|turso)([[:space:]'\"<>]|&>|\$)"
CLOUDDB_RE="(pg:psql|pg:push|pg:pull|pg:reset|pg:copy|postgres[[:space:]]+connect|sql[[:space:]]+(connect|instances|import|export)|rds-data|rds[[:space:]]|rds-db|cloud[-_]sql[-_]proxy|db[[:space:]]+(push|reset|remote|dump)|pscale[[:space:]]+(shell|connect)|turso[[:space:]]+db[[:space:]]+shell)"
# フレームワークの環境指定（RAILS_ENV=production / MIX_ENV=prod / NODE_ENV=production 等）と、本番用の env ファイル
# （dotenv -e .env.production / --env-file=.env.prod）。DB 操作の語と同じコマンドにあるときだけ対象にする。
# 本番ビルド（NODE_ENV=production npm run build）まで止めないため。
FWENV_RE='(^|[^A-Za-z0-9_])(RAILS_ENV|RACK_ENV|MIX_ENV|NODE_ENV|APP_ENV|FLASK_ENV|DJANGO_ENV|ENVIRONMENT|STAGE|DEPLOY_ENV|SPRING_PROFILES_ACTIVE|LARAVEL_ENV|ASPNETCORE_ENVIRONMENT)=["'"'"']?(prod|production|prd|live|staging|stg)[0-9]*(["'"'"'[:space:];&|]|$)'
ENVFILE_RE='(^|[^A-Za-z0-9_])\.env[._-]?(prod|production|prd|live|staging|stg)[0-9]*([^A-Za-z0-9]|$)'
while IFS= read -r DB_SEG; do
  [ -z "$DB_SEG" ] && continue
  printf '%s' "$DB_SEG" | hook_grep -qiE "$PROD_RE|$ENVFILE_RE" || continue
  if printf '%s' "$DB_SEG" | hook_grep -qiE "$WRAPPER_RE" \
    && { printf '%s' "$DB_SEG" | hook_grep -qiE "$DBCLI_RE" || printf '%s' "$DB_SEG" | hook_grep -qiE "$CLOUDDB_RE|$DBTOOL_RE"; }; then
    hook_block "恒常ルール違反: 本番/staging環境と思われる名前（prod/production/staging 等）の接続先・インスタンス・コンテナ・アプリへ DB 操作を行うコマンドは実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
  if printf '%s' "$DB_SEG" | hook_grep -qiE "$FWENV_RE|$ENVFILE_RE" && printf '%s' "$DB_SEG" | hook_grep -qiE "$DBTOOL_RE|$CLOUDDB_RE"; then
    hook_block "恒常ルール違反: 本番/staging環境の指定（RAILS_ENV=production / NODE_ENV=production / .env.production 等）でDB操作・マイグレーションを実行しない。対象環境を確認し、必要ならユーザーに承認を求めること。"
  fi
done < <(printf '%s\n' "$EXEC_TARGET" | tr ';&|' '\n\n\n' | hook_grep -iE "$PROD_RE|$ENVFILE_RE" || true)
hook_pass
