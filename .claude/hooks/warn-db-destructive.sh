#!/usr/bin/env bash
# .claude/hooks/warn-db-destructive.sh
# DB破損につながる恐れのあるコマンド（DROP/TRUNCATE、WHERE句の無いDELETE、
# 破壊的なmigration reset/rollback、DBファイルへのrm等）を検知し、
# ブロックはせずユーザーに実行可否の確認を求める。
#
# Claude Code / Antigravity から呼ばれる（契約差は hook-lib.sh、ask の出し分けは
# hook_ask を参照）。本番/staging接続文字列は別途 block-db-prod-connection.sh が
# 常にブロックする。

. "$(dirname "${BASH_SOURCE[0]}")/hook-lib.sh" || exit 0

hook_read_input || exit 0
hook_load_command
[ -z "$CMD" ] && hook_pass

STRIPPED=$(hook_strip_heredoc_body "$CMD")

# ヒアドキュメント本体除去は「コミットメッセージ等に紛れ込んだ例示コマンド」の
# 誤検知を防ぐためのものだが、`psql dev <<'SQL' ... SQL` のように実際に実行される
# SQLがヒアドキュメント経由で渡された場合、STRIPPEDだけでは検知できず見逃しになる。
# そのため、ヒアドキュメントの受け手がシェル/DBクライアント等のインタプリタである
# 場合に限り、ヒアドキュメント本体を含む元のCMDも判定対象にする（常に連結すると
# 本体除去が無効になり、`git commit -F - <<EOF` の本文まで誤検知する。
# 詳細は hook-lib.sh の hook_interpreter_heredoc_target）。
# バックスラッシュによる行継続（rails db:\ 改行 drop 等）で判定文字列が
# 分断されると見逃すため、行継続を結合してから判定する。
# DELETE 以外の判定は改行を空白へ畳んだ CHECK_TARGET で行う（キーワードが改行で
# 分かれていても検知するため）。DELETE だけは文の境界が要るので、改行を残した
# CHECK_LINES で判定する（下の DELETE のコメント参照）。
# echo / printf / grep / git commit -m / gh pr create --body などの「文字列を出力・記録・検索するだけのコマンド」の
# 引数（`echo "DROP TABLE x"`、`git commit -m "TRUNCATE notes"`、`grep -rn "DELETE FROM" .`）はデータで、
# DB へは届かないので落とす。引数を実行しうる形（`| bash`、置換、ヒアドキュメントなど）では
# 何も落とさない（hook-lib.sh の hook_drop_data_only_args 参照）。
CHECK_LINES="$(hook_join_line_continuations "$(hook_drop_data_only_args "$(hook_interpreter_heredoc_target "$CMD" "$STRIPPED")")")"
CHECK_TARGET="$(printf '%s' "$CHECK_LINES" | tr '\n\r\t' '   ')"

REASONS=()
DB_CLIENT_RE_EARLY='\b(psql|pgcli|mysql|mycli|mariadb|sqlite3?|litecli|sqlcmd|sqlplus|usql|duckdb|clickhouse-client|cockroach|snowsql)\b'

# DELETE FROM ... で WHERE句が無い。
# 1コマンドに複数のDELETE文が含まれる場合があるため、`delete from` で分割した
# 各断片（次の `delete from` または区切り記号 ;&| まで）ごとに判定する
# （どれか1つにWHEREがあるだけで全体を安全と誤判定しないようにする）。
#
# 改行は SQL の文が複数行に分かれる場合（`DELETE` の次の行に `FROM`、`WHERE` だけの行）
# に限って前の行へ連結し、それ以外は別の文（別のシェルコマンド）として扱う。
# 全ての改行を空白にすると `psql -c "DELETE FROM users"` の次の行の
# `echo WHERE` が DELETE の WHERE と誤認されて見逃すため。
#
# SQL の行コメント（`--` だけで始まる行）は DELETE と FROM を分断しうる
# （`DELETE` / `-- cleanup` / `FROM users`）ので、コメント行を取り除いた版でも判定する。
# ただし取り除いた版だけで判定すると、`-- x; echo DELETE FROM users | psql` のように行頭が
# -- でもシェルとして実行される行や、閉じクォートの後ろに続くコマンドまで消えて、WHERE 無しの
# DELETE の確認を迂回できる。そのため未除去の版と除去済みの版の両方で判定し、どちらかで
# WHERE 無しの DELETE が見つかれば確認を求める（過剰検知側にだけ倒れる）。
# 行の途中の `--` は `psql --command "..."` のようなシェルのオプションでもあるため、
# 行頭のものだけをコメントとして扱う。
#
# UPDATE ... SET も同じ方式で判定する（$2=update）。WHERE の無い UPDATE は全行を書き換える。
# 文の頭は `update <表> set <列> =`（`update only <表> [as] <別名> set (<列>, ...) =` を含む）で
# 分割する。`= ` まで求めるのは、`git commit -m "update docs set up"` のような英文を拾わないため。
# 表名の前の修飾語（MySQL の `LOW_PRIORITY` / `IGNORE`、SQLite の `OR REPLACE`、PostgreSQL の `ONLY`）は
# 複数並べられる。
#
# 括弧の中（`SET a = (SELECT 1 WHERE true)` のサブクエリ）の where は、その文の WHERE ではない。
# 内側から順に括弧の組を取り除いてから where を探す。取り除くのは WHERE を減らす方向にだけ働き、
# 対応の取れない括弧は残るので、過剰検知側にだけ倒れる。
delete_without_where() {
  local kind="${2:-delete}" head_re
  if [ "$kind" = deleteloose ]; then
    # `DELETE users`（FROM を省略する方言）。FROM 付きも拾うが、同じ判定で WHERE を見る
    head_re='delete[[:space:]]+[^-[:space:];&|]+'
  elif [ "$kind" = update ]; then
    head_re='update[[:space:]]+((low_priority|ignore|only|or[[:space:]]+(rollback|abort|replace|fail|ignore))[[:space:]]+)*[^[:space:];&|]+([[:space:]]+(as[[:space:]]+)?[a-z0-9_]+)?[[:space:]]+set[[:space:]]+([(][^)]*[)]|[^=;&|[:space:]]+)[[:space:]]*='
  else
    head_re='delete[[:space:]]+from'
  fi
  printf '%s' "$1" | tr '\n\r\t' '   ' | tr '[:upper:]' '[:lower:]' | grep -qE "\\b${head_re}" || return 1
  printf '%s\n' "$1" | awk -v head_re="$head_re" -v kind="$kind" '
      function strip_parens(t) {
        while (t ~ /\([^()]*\)/) gsub(/\([^()]*\)/, " ", t)
        return t
      }
      function always_true(t) {
        return (t ~ /(^|[^a-z0-9_])where[[:space:]]+(1[[:space:]]*=[[:space:]]*1|true)[[:space:]]*[\047"`)]*[[:space:]]*(returning[^;&|]*)?$/)
      }
      function check(st,   s, n, i, seg, masked, cut_seg, cut_masked, parts) {
        s = tolower(st)
        n = split(s, parts, head_re)
        for (i = 2; i <= n; i++) {
          seg = parts[i]
          # SQL の文字列リテラルの中の where は述語ではない（SET note = <where を含む文字列> を
          # WHERE 付きと誤認しない）。ただし単引用符の組がシェルのクォート同士
          # （psql -c <SQL>; echo <where>）だと、伏せると後ろのコマンドの where が残って見逃す。
          # 伏せない版と伏せた版の両方で判定し、どちらかで WHERE が無ければ確認を求める
          # （過剰検知側にだけ倒れる）。\047 は単引用符。
          masked = seg
          gsub(/\047[^\047]*\047/, "\047\047", masked)
          # 括弧を外す処理と区切り（;&|）で切る処理は順序で結果が変わる（括弧を先に外すと区切りや
          # 引用符がずれて別の文の where を数える）。切ってから外す版と外してから切る版の両方で判定する。
          cut_seg = seg
          cut_masked = masked
          sub(/[;&|].*/, "", cut_seg)
          sub(/[;&|].*/, "", cut_masked)
          # WHERE 1=1 / WHERE true で終わる文は、全行が対象（条件を後から足す書き方の `WHERE 1=1 AND ...` は対象外）
          if (always_true(cut_seg) || always_true(cut_masked)) { print "NOWHERE"; exit }
          if (strip_parens(cut_seg) !~ /(^|[^a-z0-9_])where([^a-z0-9_=]|$)/) { print "NOWHERE"; exit }
          if (strip_parens(cut_masked) !~ /(^|[^a-z0-9_])where([^a-z0-9_=]|$)/) { print "NOWHERE"; exit }
          seg = strip_parens(seg)
          masked = strip_parens(masked)
          sub(/[;&|].*/, "", seg)
          sub(/[;&|].*/, "", masked)
          if (seg !~ /(^|[^a-z0-9_])where([^a-z0-9_=]|$)/) { print "NOWHERE"; exit }
          if (masked !~ /(^|[^a-z0-9_])where([^a-z0-9_=]|$)/) { print "NOWHERE"; exit }
        }
      }
      # 文が `update <修飾語>* <表> <別名>` の途中で終わっていて、続きの行に SET が来うるか。
      # すでに `update ... set <列> =` まで完結している文は、次の行と連結しない。
      function update_head_open(l,   tail) {
        if (!match(l, /update([[:space:]]+(low_priority|ignore|only|or[[:space:]]+(rollback|abort|replace|fail|ignore)))*([[:space:]]+[^[:space:];&|]+)?([[:space:]]+[^[:space:];&|]+)?[[:space:]]*$/)) return 0
        if (RSTART > 1 && substr(l, RSTART - 1, 1) ~ /[a-z0-9_]/) return 0
        tail = substr(l, RSTART)
        return (tail !~ ("^" head_re))
      }
      {
        lower = tolower($0)
        lstmt = tolower(stmt)
        cont = (kind == "update") \
          ? (update_head_open(lstmt) || lower ~ /^[[:space:]]*(set|where|from|returning|and|or|join|on)([^a-z0-9_=]|$)/) \
          : (lstmt ~ /delete[[:space:]]*$/ || lower ~ /^[[:space:]]*(from|where|using|returning|and|or|order|limit|join|on)([^a-z0-9_=]|$)/)
        if (stmt != "" && cont) {
          stmt = stmt " " $0
        } else {
          if (stmt != "") check(stmt)
          stmt = $0
        }
      }
      END { if (stmt != "") check(stmt) }
    ' | grep -q NOWHERE
}
DELETE_LINES="$(printf '%s\n' "$CHECK_LINES" | grep -vE '^[[:space:]]*--([[:space:]]|$)' || true)"
# 行の途中の SQL コメント（`DELETE FROM users -- WHERE id=1`、`DELETE FROM users-- WHERE`、
# `DELETE /* c */ FROM users`、MySQL の `# WHERE ...`）は WHERE を無効にしたり、DELETE と FROM を
# 分断したりする。コメントを取り除いた版も判定に加える。
# 取り除く処理は WHERE や DELETE を減らす方向にしか変わらないので、未除去の版と合わせて「どちらかで
# WHERE 無し」なら確認を求めても、過剰検知側にだけ倒れる。ただし取り除きすぎる版（`--command` を
# 行コメントと見て SQL 本文ごと消す、文字列リテラル内の `#` から先を消す、行コメント内の `/*` を
# ブロックの開始と見て後ろを消す）だけで判定すると素通りになるため、取り除く種類と順序を変えた
# 複数の版を作り、どれか1つでも WHERE 無しの DELETE を見つければ確認を求める。
strip_block_comments() {
  # PostgreSQL のブロックコメントは入れ子にできる。深さを数える。
  printf '%s' "$1" | awk 'BEGIN { RS = "\001" } {
    s = $0; out = ""; depth = 0; n = length(s)
    for (i = 1; i <= n; i++) {
      two = substr(s, i, 2)
      if (two == "/*") { depth++; i++; if (depth == 1) out = out " "; continue }
      if (depth > 0 && two == "*/") { depth--; i++; continue }
      if (depth == 0) out = out substr(s, i, 1)
    }
    printf "%s", out
  }'
}
# SQL の文字列リテラル（'...'）の外にあるコメントだけを取り除く。$2=1 ならブロックコメントを
# 入れ子にする（PostgreSQL）、0 なら最初の */ で閉じる（MySQL / SQLite 等）。他の版と違い、
# 文字列の中の `--` / `#` / `/*` を消さない（`SELECT '--'; DELETE /* c */ FROM users -- WHERE`）。
strip_sql_lexed() {
  printf '%s' "$1" | awk -v nest="$2" 'BEGIN { RS = "\001" } {
    s = $0; out = ""; n = length(s); i = 1
    while (i <= n) {
      c = substr(s, i, 1); two = substr(s, i, 2)
      if (c == "\047") {
        j = i + 1
        while (j <= n && substr(s, j, 1) != "\047") j++
        out = out substr(s, i, j - i + 1); i = j + 1; continue
      }
      if (two == "--" || c == "#") {
        while (i <= n && substr(s, i, 1) != "\n") i++
        out = out " "; continue
      }
      if (two == "/*") {
        depth = 1; i += 2
        while (i <= n && depth > 0) {
          t = substr(s, i, 2)
          if (nest && t == "/*") { depth++; i += 2 }
          else if (t == "*/") { depth--; i += 2 }
          else i++
        }
        out = out " "; continue
      }
      out = out c; i++
    }
    printf "%s", out
  }'
}
strip_dash_comments() { printf '%s' "$1" | sed -E 's/--.*$/ /'; }
strip_hash_comments() { printf '%s' "$1" | sed -E 's/#.*$//'; }
delete_without_where_any_variant() {
  local base="$1" kind="${2:-delete}" a b c
  a="$(strip_block_comments "$base")"
  b="$(strip_dash_comments "$base")"
  c="$(strip_hash_comments "$base")"
  delete_without_where "$(strip_sql_lexed "$base" 1)" "$kind" || delete_without_where "$(strip_sql_lexed "$base" 0)" "$kind" \
    || delete_without_where "$a" "$kind" || delete_without_where "$b" "$kind" || delete_without_where "$c" "$kind" \
    || delete_without_where "$(strip_dash_comments "$a")" "$kind" \
    || delete_without_where "$(strip_block_comments "$b")" "$kind" \
    || delete_without_where "$(strip_hash_comments "$(strip_dash_comments "$a")")" "$kind"
}
if delete_without_where "$CHECK_LINES" || delete_without_where "$DELETE_LINES" || delete_without_where_any_variant "$CHECK_LINES"; then
  REASONS+=("WHERE句の無いDELETE")
fi
if printf '%s' "$CHECK_TARGET" | grep -qiE "$DB_CLIENT_RE_EARLY" \
    && { delete_without_where "$CHECK_LINES" deleteloose || delete_without_where_any_variant "$CHECK_LINES" deleteloose; }; then
  REASONS+=("WHERE句の無いDELETE")
fi
if delete_without_where "$CHECK_LINES" update || delete_without_where "$DELETE_LINES" update \
    || delete_without_where_any_variant "$CHECK_LINES" update; then
  REASONS+=("WHERE句の無いUPDATE")
fi

# DROP DATABASE / TABLE / SCHEMA / COLUMN、ALTER TABLE ... DROP（COLUMN を省略した形を含む）、
# TRUNCATE [TABLE] <名前>。`db:truncate_all` 等は下の MIGRATION_RE で扱う。
# SQL のコメント（`TRUNCATE -- cleanup` 改行 `TABLE users`、`DROP /* c */ TABLE`）がキーワードの間に
# 入ると一致しないので、DELETE と同じくコメントを取り除いた版でも判定する（過剰検知側にだけ倒れる）。
#
# ALTER TABLE ... DROP のうち、列の既定値・NOT NULL 制約・IDENTITY・生成式を外すだけの形
# （`ALTER [COLUMN] <列> DROP DEFAULT` など）はデータを消さないので、その `ALTER [COLUMN] <列> DROP ...`
# の部分だけを判定前に取り除く（文中のどこかにこの語句があるだけでは取り除かない。
# 素の `ALTER TABLE t DROP <名前>` は取り除かれず検知される）。
#
# TRUNCATE は次のどちらかに限り、`echo "truncate the log"` や coreutils の
# `truncate app.log -s 0` / `truncate -s 0 app.log` を拾わない。
#   - `TRUNCATE TABLE <名前>`（TABLE を明記した SQL の形）
#   - DB クライアント（psql / mysql 等）を含むコマンドでの `TRUNCATE <名前>`、またはクライアントが
#     見えなくても SQL の形（`TRUNCATE <名前>[, ...] [RESTART|CONTINUE IDENTITY] [CASCADE|RESTRICT]` の
#     直後が文末・引用符（' " `）・バックスラッシュ（`\"` のエスケープ）・`}`（`%q{...}`）・`;` 等）で終わるもの
DROP_RE='\b(drop[[:space:]]+(database|table|schema|column|owned)\b|drop[[:space:]]+[a-z]+[^;&|]*[[:space:]]cascade\b|alter[[:space:]]+table[[:space:]]+[^;&|]*[[:space:]]drop[[:space:]]|truncate[[:space:]]+table[[:space:]]+[^-[:space:]])'
DB_CLIENT_RE='\b(psql|pgcli|mysql|mycli|mariadb|sqlite3?|litecli|sqlcmd|sqlplus|usql|duckdb|clickhouse-client|cockroach|snowsql|redis-cli|mongosh?)\b'
TRUNCATE_LOOSE_RE='\btruncate[[:space:]]+[^-[:space:]]'
TRUNCATE_NAME='[^-[:space:];&|,)'"'"'}][^[:space:];&|,)'"'"'"`}\\]*'
TRUNCATE_SQL_RE="\\btruncate[[:space:]]+(table[[:space:]]+)?(only[[:space:]]+)?${TRUNCATE_NAME}([[:space:]]*,[[:space:]]*${TRUNCATE_NAME})*([[:space:]]+(restart|continue)[[:space:]]+identity)?([[:space:]]+(cascade|restrict))?[[:space:]]*(\$|[;&|)'\"\`}\\\\])"
drop_or_truncate() {
  local t
  t="$(printf '%s' "$1" | tr '\n\r\t' '   ' | tr '[:upper:]' '[:lower:]')"
  if printf '%s' "$t" | sed -E 's/(^|[^a-z0-9_])alter[[:space:]]+(column[[:space:]]+)?[^[:space:];&|,]+[[:space:]]+drop[[:space:]]+(default|not[[:space:]]+null|identity|expression)([^a-z0-9_]|$)/ /g' | grep -qE "$DROP_RE"; then
    return 0
  fi
  if printf '%s' "$t" | grep -qE "$DB_CLIENT_RE"; then
    printf '%s' "$t" | grep -qE "$TRUNCATE_LOOSE_RE"
  else
    printf '%s' "$t" | grep -qE "$TRUNCATE_SQL_RE"
  fi
}
if drop_or_truncate "$CHECK_LINES" || drop_or_truncate "$(strip_sql_lexed "$CHECK_LINES" 1)" \
    || drop_or_truncate "$(strip_sql_lexed "$CHECK_LINES" 0)" \
    || drop_or_truncate "$(strip_block_comments "$(strip_dash_comments "$CHECK_LINES")")"; then
  REASONS+=("DROP DATABASE/TABLE/SCHEMA/COLUMN、ALTER TABLE ... DROP または TRUNCATE")
fi

# 破壊的なmigration reset/rollback系コマンド
# （`manage.py migrate <app> zero` のようにアプリ名を挟む形、supabase db reset、
#  ecto.drop/ecto.reset、dotnet ef database drop、artisan db:wipe / migrate:refresh、
#  rails db:truncate_all / db:purge / db:schema:load / db:structure:load、sequelize db:migrate:undo:all、
#  typeorm schema:drop、drizzle-kit drop、prisma の --accept-data-loss を含む）
MIGRATION_RE='(db:reset|db:drop|db:migrate:redo|db:wipe|db:truncate_all|db:purge|db:(schema|structure):load|db:migrate:undo:all|schema:drop|drizzle-kit[[:space:]]+drop|--accept-data-loss|migrate[[:space:]]+reset|migrate:reset|migrate:refresh|migrate:rollback[[:space:]]+--all|migrate:fresh|downgrade[[:space:]]+base|flyway[[:space:]]+clean|migrate[[:space:]]+([A-Za-z0-9_.-]+[[:space:]]+)?zero|manage\.py[[:space:]]+flush|db[[:space:]]+push[^;&|]*--force-reset|supabase[[:space:]]+db[[:space:]]+reset|ecto\.(drop|reset)|ef[[:space:]]+database[[:space:]]+drop|django-admin[[:space:]]+(flush|sqlflush)|db:rollback[[:space:]]+[^;&|]*STEP=|alembic[[:space:]]+([^;&|]*[[:space:]])?downgrade[[:space:]]|diesel[[:space:]]+(database[[:space:]]+reset|migration[[:space:]]+(redo|revert)))'
if printf '%s' "$CHECK_TARGET" | grep -qiE "$MIGRATION_RE"; then
  REASONS+=("破壊的なmigration reset/rollback")
fi

# DB クライアントへ渡す SQL ファイルの名前が破壊的な操作を示すもの（psql -f drop.sql / mysql < reset.sql）。
# 中身はここでは読めないので、名前（drop / truncate / reset / wipe / purge / destroy / teardown）で確認を求める。
if printf '%s' "$CHECK_TARGET" | grep -qiE "$DB_CLIENT_RE_EARLY"; then
  if printf '%s' "$CHECK_TARGET" | grep -qiE '((-f|--file)[=[:space:]]*|<[[:space:]]*)[^[:space:];&|]*(drop|truncate|reset|wipe|purge|destroy|teardown)[^[:space:];&|]*\.sql([[:space:]'"'"'"]|$)'; then
    REASONS+=("破壊的な操作を示す名前のSQLファイルの実行")
  fi
fi

# DBファイル（.sqlite/.sqlite3/.db/.sql）への rm
if printf '%s' "$CHECK_TARGET" | grep -qiE '(^|[;&|[:space:]])rm([[:space:]]+-[a-zA-Z]+)*[[:space:]]'; then
  if printf '%s' "$CHECK_TARGET" | grep -qiE '\.(sqlite3?|db|sql)([[:space:]]|$|['"'"'"])'; then
    REASONS+=("DBファイル(.sqlite/.db/.sql)へのrm")
  fi
fi

# DBファイル（.sqlite/.sqlite3/.db）を rm 以外で壊す操作: truncate、`>` / `: >` による上書き、
# dd of=、mv。`.sql` はダンプの出力先（`pg_dump > dump.sql`）として普通に使うので対象にしない。
# `>>`（追記）と `2>`（fd の指定）は上書きではないので除く。
DBFILE_RE='[^[:space:];&|]*\.(sqlite3?|db)([[:space:]]|$|['"'"'"])'
if printf '%s' "$CHECK_TARGET" | grep -qiE "(^|[;&|[:space:]])(truncate([[:space:]]+-[^[:space:]]+)*|mv([[:space:]]+-[^[:space:]]+)*)[[:space:]]+([^;&|]*[[:space:]])?${DBFILE_RE}" \
    || printf '%s' "$CHECK_TARGET" | grep -qiE "(^|[^>0-9&])>[[:space:]]*${DBFILE_RE}" \
    || printf '%s' "$CHECK_TARGET" | grep -qiE "(^|[;&|[:space:]])dd[[:space:]]+[^;&|]*of=${DBFILE_RE}"; then
  REASONS+=("DBファイル(.sqlite/.db)のtruncate/上書き/dd/mv")
fi

# データディレクトリ・ボリュームの削除（rm -r pgdata / data/postgres、docker volume rm|prune、
# docker compose down -v）。拡張子が無いので名前で判定する。
if printf '%s' "$CHECK_TARGET" | grep -qiE '(^|[;&|[:space:]])rm[[:space:]]+(-[a-zA-Z]+[[:space:]]+)*-[a-zA-Z]*r[a-zA-Z]*[[:space:]]+([^;&|]*[[:space:]])?[^[:space:];&|]*(pgdata|pg_data|data/(postgres(ql)?|mysql|mariadb|mongo(db)?))(/|[[:space:]]|$|['"'"'"])' \
    || printf '%s' "$CHECK_TARGET" | grep -qiE '\b(docker|podman)(-compose)?[[:space:]]+(volume[[:space:]]+(rm|remove|prune)\b|compose[[:space:]]+[^;&|]*down[[:space:]]+[^;&|]*(-v\b|--volumes\b))' \
    || printf '%s' "$CHECK_TARGET" | grep -qiE '\bdocker-compose[[:space:]]+[^;&|]*down[[:space:]]+[^;&|]*(-v\b|--volumes\b)' \
    || printf '%s' "$CHECK_TARGET" | grep -qiE '\b(docker|podman)[[:space:]]+system[[:space:]]+prune[^;&|]*[[:space:]]--volumes\b'; then
  REASONS+=("DBデータボリューム/ディレクトリの削除")
fi

# クラウドDB・マネージドDBの削除、liquibase dropAll。
if printf '%s' "$CHECK_TARGET" | grep -qiE '\baws[[:space:]]+(rds[[:space:]]+delete-db-(instance|cluster|snapshot|cluster-snapshot)|dynamodb[[:space:]]+delete-table|docdb[[:space:]]+delete-db-(instance|cluster)|redshift[[:space:]]+delete-cluster)\b|\bgcloud[[:space:]]+(sql[[:space:]]+(instances|databases)[[:space:]]+delete|spanner[[:space:]]+(databases|instances)[[:space:]]+delete|firestore[[:space:]]+databases[[:space:]]+delete)\b|\bfirebase[[:space:]]+firestore:delete\b|\bliquibase[[:space:]]+([^;&|]*[[:space:]])?dropAll\b'; then
  REASONS+=("クラウドDB削除/liquibase dropAll")
fi

# dropdb / mysqladmin drop / mongo dropDatabase() 等のDB削除系CLI
if printf '%s' "$CHECK_TARGET" | grep -qiE '(\bdropdb\b|mysqladmin[[:space:]]+([a-zA-Z-]+[[:space:]]+)*drop\b|dropDatabase[[:space:]]*\()'; then
  REASONS+=("DB削除系CLIコマンド(dropdb/mysqladmin drop/dropDatabase)")
fi

# redis の全キー削除（FLUSHALL / FLUSHDB）と、mongo shell のコレクション全削除
# （db.<名前>.drop() / deleteMany({}) / remove({})）。df.drop(columns) のような
# 無関係な .drop( を拾わないよう、db.<名前>.drop() の形に限る。
if printf '%s' "$CHECK_TARGET" | grep -qiE '(\bflush(all|db)\b|\bdb\.[A-Za-z0-9_.]+\.drop[[:space:]]*\([[:space:]]*\)|\bdb\.getCollection\([^)]*\)\.drop[[:space:]]*\(|\b(deleteMany|remove)[[:space:]]*\([[:space:]]*\{[[:space:]]*\}[[:space:]]*\))'; then
  REASONS+=("redis FLUSHALL/FLUSHDB または mongo のコレクション全削除")
fi

[ "${#REASONS[@]}" -eq 0 ] && hook_pass

REASON_TEXT="${REASONS[0]}"
for r in "${REASONS[@]:1}"; do
  REASON_TEXT="${REASON_TEXT} / ${r}"
done

hook_ask "DB破損の恐れがあるコマンドを検知した（${REASON_TEXT}）。実行前に内容を確認し、ユーザーの許可を得ること。"
