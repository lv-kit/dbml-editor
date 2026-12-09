#!/bin/bash
# shellcheck shell=bash
# Bash コマンド文字列を git 呼び出し単位に分解する共通ライブラリ(source して使う)。
#
# 使い方:
#   git_calls_collect "$CMD"          # GIT_CALLS / GIT_HOOKS_OVERRIDE を設定
#   for call in "${GIT_CALLS[@]}"; do
#     IFS=$GIT_CALL_SEP read -r -a fields <<<"$call"
#     # fields[0]=作業ディレクトリ(cd / git -C を反映, 既定 ".") fields[1]=サブコマンド fields[2..]=引数
#   done
#
# 方針:
#   - クォート・エスケープ・; && || | & 改行・サブシェル・コメント・リダイレクト・ヒアドキュメントを解釈してトークン分割する。
#   - 行頭の VAR=val、env/sudo/command 等のラッパー、bash -c / eval / $(...) の中身を辿って git を見つける。
#   - git のグローバルオプション(-C, -c, --git-dir など)を読み飛ばしてサブコマンドを判定する。
#   - シェルの完全な再実装ではない。変数展開やエイリアス経由の迂回までは追わない(ガードレール用途)。
#   - macOS 標準の bash 3.2 でも動くよう、連想配列・nameref・mapfile・${var,,} は使わない。

GIT_CALL_SEP=$'\x1f'
GIT_CALLS=()
GIT_HOOKS_OVERRIDE=0
_GC_SEGMENTS=()
_GC_STDIN=()
_GC_PIPED=()
# 再帰解析(bash -c / eval / $(...) / パイプ前段など)で生成した文字列の合計文字数の予算。
# 超えたら解析を打ち切って GIT_PARSE_ABORT=1 にし、呼び出し側は fail-closed(exit 2)にする
# (トークナイザは入力長の二乗で遅くなり、タイムアウトは rc=2 にならず、保護対象コマンドが通ってしまうため)。
_GC_BUDGET=40000
GIT_PARSE_ABORT=0
# GIT_DIR= / GIT_WORK_TREE= の代入があると、git が見るリポジトリを特定できない
GIT_DIR_OVERRIDE=0
# HOME= / XDG_CONFIG_HOME= の前置があるコマンドが実行する子シェル・eval の中の git にも、その差し替えが効く
_GC_HOME_INHERIT=0

# 解決できない形(変数・~・-、基準が "?")は "?" を返す。呼び出し側は「対象リポジトリを特定できない」として扱う
_gc_join_dir() { # <基準> <追加>
  if [ "$1" = "?" ]; then printf '?'; return 0; fi
  case "$2" in
    # 空の cd は何もしない
    '') printf '%s' "$1" ;;
    '$'* | *'$'* | '~'* | -) printf '?' ;;
    # コマンド置換(引用符の中でも)と、ブレース展開は、移動先が 1 つに決まらない
    *'`'* | *'{'*'}'*) printf '?' ;;
    # pushd +1 / -1 は、ディレクトリスタックの位置。グロブ(* ? [)は、実際の移動先が 1 つに決まらない
    [+-][0-9]* | *[*?[]*) printf '?' ;;
    /*) printf '%s' "$2" ;;
    *) if [ "$1" = "." ]; then printf '%s' "$2"; else printf '%s/%s' "$1" "$2"; fi ;;
  esac
}

# 検証 hook を持つ git のサブコマンド
_gc_is_hooked_subcommand() { # <サブコマンド>
  case "$1" in
    commit | push | merge | pull | rebase | cherry-pick | revert | am) return 0 ;;
  esac
  return 1
}

_gc_is_hookspath() {
  case "$1" in
    [Cc][Oo][Rr][Ee].[Hh][Oo][Oo][Kk][Ss][Pp][Aa][Tt][Hh]*) return 0 ;;
  esac
  return 1
}

# 文字列をトークン化し、コマンド区切りごとの GIT_CALL_SEP 区切り文字列を _GC_SEGMENTS に入れる
_gc_tokenize() {
  local s="$1" n=${#1} i=0 c next tok="" intok=0 redirect=0 hd_wait=0 hs_wait=0 heredocs="" hd_index="" rest body op j
  local seg_stdin="" hd_text="" hd_pos pipe_pending=0 prev seg_has_hd=0 pipe_opaque=0 opaque_soft=0 paren_kinds="" paren_kind soft_ok=0 tok_head bt_open=0 bt_assign=0 seg_word glue_pending=0 asg_now=0 paren_asg="" pa prefix_ok=1 sub_close=-2 prefix_stack="" bt_prefix=1 s_nc
  local -a seg=()
  _GC_SEGMENTS=()
  _GC_STDIN=()
  _GC_PIPED=()

  _gc_flush_tok() {
    if [ "$intok" -eq 1 ]; then
      if [ "$redirect" -eq 1 ]; then
        redirect=0
      elif [ "$hs_wait" -eq 1 ]; then
        seg_stdin="${seg_stdin}${tok}"$'\n'
        hs_wait=0
      elif [ "$hd_wait" -eq 1 ]; then
        heredocs="${heredocs}${tok}${GIT_CALL_SEP}"
        hd_index="${hd_index}${#_GC_SEGMENTS[@]}${GIT_CALL_SEP}"
        seg_has_hd=1
        hd_wait=0
      else
        tok=${tok//$'\n'/$'\x1e'}
        tok=${tok//$GIT_CALL_SEP/}
        # 代入の値の中の置換の直後に続いた語(x=$(date).json)は代入の値の続きなので、コマンドに見えないよう代入の形にする
        if [ "$glue_pending" -eq 1 ]; then tok="_g=$tok"; glue_pending=0; fi
        # 単純コマンドの中に、代入・ラッパー以外の語(引数やコマンド名)が現れたら、以降の代入風の語は前置ではない
        case "$tok" in
          env | sudo | doas | nice | nohup | command | exec | time | builtin | -* | _g=*) ;;
          *) if ! [[ "$tok" =~ ^[A-Za-z_][A-Za-z0-9_]*(\[[^]]*\])?[+]?= ]]; then prefix_ok=0; fi ;;
        esac
        seg+=("$tok")
        # 置換の後ろに語が続く(x=$(date) echo hi | ...)なら、パイプ前段はその語のコマンドなので再現できる
        if [ "$opaque_soft" -eq 1 ]; then pipe_opaque=0; opaque_soft=0; fi
      fi
    fi
    tok=""
    intok=0
  }
  _gc_flush_seg() {
    _gc_flush_tok
    glue_pending=0
    if [ "${#seg[@]}" -gt 0 ] || [ "$seg_has_hd" -eq 1 ]; then
      local joined="" IFS=$GIT_CALL_SEP
      if [ "${#seg[@]}" -gt 0 ]; then joined="${seg[*]}"; fi
      _GC_SEGMENTS+=("$joined")
      _GC_STDIN+=("$seg_stdin")
      _GC_PIPED+=("$pipe_pending")
      pipe_pending=0
      seg_has_hd=0
      seg=()
    fi
    seg_stdin=""
  }

  while [ "$i" -lt "$n" ]; do
    c=${s:i:1}
    next=${s:i+1:1}
    if [ "$c" = "&" ] && [ "$next" = ">" ]; then c=">"; fi
    case "$c" in
      "'")
        rest=${s:i+1}
        if [[ "$rest" == *"'"* ]]; then body=${rest%%"'"*}; i=$((i + ${#body} + 2)); else body=$rest; i=$n; fi
        tok+="${body//$/$'\x1d'}"
        intok=1
        ;;
      '"')
        intok=1
        i=$((i + 1))
        while [ "$i" -lt "$n" ]; do
          c=${s:i:1}
          if [ "$c" = '"' ]; then break; fi
          if [ "$c" = "\\" ]; then
            next=${s:i+1:1}
            case "$next" in
              '$') tok+=$'\x1d'; i=$((i + 2)); continue ;;
              '"' | "\\" | '`') tok+="$next"; i=$((i + 2)); continue ;;
            esac
          fi
          tok+="$c"
          i=$((i + 1))
        done
        i=$((i + 1))
        ;;
      "\\")
        if [ "$next" = $'\n' ]; then
          # 行継続は bash が先に取り除くので、置換の閉じの直後の位置を 2 文字進める
          if [ "$sub_close" -eq $((i - 1)) ]; then sub_close=$((i + 1)); fi
        elif [ "$next" = '$' ]; then
          tok+=$'\x1d'
          intok=1
        else
          tok+="$next"
          intok=1
        fi
        i=$((i + 2))
        ;;
      ' ' | $'\t')
        _gc_flush_tok
        i=$((i + 1))
        ;;
      '#')
        if [ "$intok" -eq 0 ] && [ "$sub_close" -ne $((i - 1)) ]; then
          rest=${s:i}
          body=${rest%%$'\n'*}
          i=$((i + ${#body}))
        else
          # 置換の閉じの直後の # を語の文字として読む。case パターンの ) を閉じと取り違えている可能性があるので、case を含むなら止める
          if [ "$sub_close" -eq $((i - 1)) ]; then
            s_nc=${s//$'\\\n'/}
            if [[ "$s_nc" =~ (^|[^A-Za-z0-9_])case[^A-Za-z0-9_] ]]; then GIT_PARSE_ABORT=1; fi
          fi
          tok+="$c"
          i=$((i + 1))
        fi
        ;;
      '>' | '<')
        if [ "$next" = "(" ] && [ "$intok" -eq 1 ] && [[ "$tok" == *= ]]; then
          # x=<(cmd) の <( は、代入の値の中のプロセス置換。語を分けずに ( の処理へ渡す
          tok+="$c"
          i=$((i + 1))
          continue
        fi
        if [ "$intok" -eq 1 ] && [[ "$tok" =~ ^[0-9]+$ ]]; then tok=""; intok=0; else _gc_flush_tok; fi
        j=$((i + 1))
        while [ "$j" -lt "$n" ]; do
          case "${s:j:1}" in
            '<' | '>' | '&' | '|') j=$((j + 1)) ;;
            '-') if [ "${s:i:2}" = "<<" ] && [ "$j" -eq $((i + 2)) ]; then j=$((j + 1)); else break; fi ;;
            *) break ;;
          esac
        done
        op=${s:i:j-i}
        case "$op" in
          '<<' | '<<-') hd_wait=1 ;;
          '<<<') hs_wait=1 ;;
          *)
            # <( と >( はプロセス置換。括弧の中身はコマンドなのでリダイレクト先として捨てない
            if [ "${s:j:1}" != "(" ]; then redirect=1; else redirect=0; fi
            ;;
        esac
        i=$j
        ;;
      $'\n')
        _gc_flush_seg
        prefix_ok=1
        pipe_opaque=0
        i=$((i + 1))
        while [ -n "$heredocs" ]; do
          body=${heredocs%%"$GIT_CALL_SEP"*}
          heredocs=${heredocs#*"$GIT_CALL_SEP"}
          hd_pos=${hd_index%%"$GIT_CALL_SEP"*}
          hd_index=${hd_index#*"$GIT_CALL_SEP"}
          hd_text=""
          while [ "$i" -lt "$n" ]; do
            rest=${s:i}
            op=${rest%%$'\n'*}
            i=$((i + ${#op} + 1))
            if [ "${op#"${op%%[!$'\t']*}"}" = "$body" ]; then break; fi
            hd_text="${hd_text}${op}"$'\n'
          done
          # 本文は、その heredoc を受けるコマンド(シェルなら実行される)の標準入力として記録する
          _GC_STDIN[hd_pos]="${_GC_STDIN[hd_pos]-}${hd_text}"
        done
        ;;
      ';' | '&' | '|' | '(' | ')' | '`')
        # $( の直前までが、代入だけ(x=$(date) cmd のような前置)なら、置換の後ろに語が続いたとき前段を再現できる(soft)。
        # 引数が続く形(printf x $(true) echo | bash)は、その語が前段に見えてしまうので、soft にしない
        soft_ok=0
        if [ "$c" = "(" ] && [ "$i" -gt 0 ] && [ "${s:i-1:1}" = '$' ]; then
          tok_head=${tok%'$'}
          if [[ "$tok_head" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; then
            soft_ok=1
            for seg_word in ${seg[@]+"${seg[@]}"}; do
              if ! [[ "$seg_word" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; then soft_ok=0; break; fi
            done
          fi
        fi
        # 代入の前置(env / sudo などのラッパーと、その後ろの代入を含む)の中の置換かどうか。
        # 置換の閉じの直後に語が続く形は、その語が代入の値の続きになる(x=$(true)echo git push の git がコマンド)
        asg_now=0
        if { [ "$c" = "(" ] && [ "$i" -gt 0 ] && [[ "${s:i-1:1}" == [\$\<\>] ]]; } || { [ "$c" = '`' ] && [ "$bt_open" -eq 0 ]; }; then
          tok_head=$tok
          if [ "$c" = "(" ]; then tok_head=${tok%?}; fi
          if [[ "$tok_head" =~ ^[A-Za-z_][A-Za-z0-9_]*(\[[^]]*\])?[+]?= ]] || [ "$glue_pending" -eq 1 ]; then
            asg_now=$prefix_ok
            # 引数の位置(前置ではない)で代入風の語の中の置換の直後に語が続く形は、前段を再現できないので止める
            if [ "$prefix_ok" -eq 0 ]; then asg_now=2; fi
          fi
        fi
        _gc_flush_seg
        case "$c" in
          ';' | '&' | '|') prefix_ok=1 ;;
        esac
        # 単独の | は次のコマンドへ出力を渡す(|| は含まない)
        if [ "$c" = "|" ]; then
          prev=""
          if [ "$i" -gt 0 ]; then prev=${s:i-1:1}; fi
          if [ "$next" != "|" ] && [ "$prev" != "|" ]; then
            pipe_pending=1
            if [ "$pipe_opaque" -eq 1 ]; then pipe_pending=2; fi
          fi
          pipe_opaque=0
          opaque_soft=0
        elif [ "$c" = "(" ]; then
          prev=""
          if [ "$i" -gt 0 ]; then prev=${s:i-1:1}; fi
          paren_asg="${paren_asg}${asg_now}"
          case "$prev" in '$' | '<' | '>') prefix_stack="${prefix_stack}${prefix_ok}"; prefix_ok=1 ;; esac
          case "$prev" in
            '$') if [ "$soft_ok" -eq 1 ]; then paren_kinds="${paren_kinds}s"; else paren_kinds="${paren_kinds}t"; fi ;;
            '<' | '>') paren_kinds="${paren_kinds}t" ;;
            *) paren_kinds="${paren_kinds}p"; prefix_ok=1 ;;
          esac
          pipe_opaque=0
        elif [ "$c" = ")" ]; then
          # サブシェル ( ... ) の後ろ(リダイレクトを挟んでもよい)から単独の | までは、パイプ前段の中身を再現できない。
          # $( ... ) と <( ... ) は置換なので、代入の前置(x=$(date) cmd | ...)などを誤って止めない
          paren_kind=""
          pa=0
          if [ -n "$paren_kinds" ]; then paren_kind=${paren_kinds: -1}; paren_kinds=${paren_kinds%?}; fi
          if [ -z "$paren_kind" ] || [ "$paren_kind" = p ]; then
            # 対のない ) や、サブシェルの ) は、case パターンか、case を含む置換の閉じかもしれない。閉じかもしれない位置として記録し、直後の # で判定する
            if [ -z "$paren_kind" ]; then sub_close=$i; fi
            # case を含む入力で、直後に区切りでない文字が続く(esac)echo git ... のように、閉じの後ろの語が代入の値の続きになる)形は、前置の判定ができないので止める
            case "$next" in
              '' | ' ' | $'\t' | $'\n' | ';' | '|' | '&' | ')' | '<' | '>') ;;
              [0-9]*)
                # ) の直後の 2>&1 のような fd 番号付きリダイレクトは、区切りとして扱う
                rest=${s:i+1}
                if [[ "$rest" =~ ^[0-9]+[\<\>] ]]; then :; else
                  s_nc=${s//$'\\\n'/}
                  if [[ "$s_nc" =~ (^|[^A-Za-z0-9_])case[^A-Za-z0-9_] ]]; then GIT_PARSE_ABORT=1; fi
                fi ;;
              *)
                s_nc=${s//$'\\\n'/}
                if [[ "$s_nc" =~ (^|[^A-Za-z0-9_])case[^A-Za-z0-9_] ]]; then GIT_PARSE_ABORT=1; fi ;;
            esac
          fi
          if [ -n "$paren_asg" ]; then pa=${paren_asg: -1}; paren_asg=${paren_asg%?}; fi
          # $( ... ) / <( ... ) を閉じた直後の # は、語の途中なのでコメントではない
          if [ "$paren_kind" = s ] || [ "$paren_kind" = t ]; then
            sub_close=$i
            if [ -n "$prefix_stack" ]; then prefix_ok=${prefix_stack: -1}; prefix_stack=${prefix_stack%?}; fi
          fi
          pipe_opaque=1
          if [ "$paren_kind" = "s" ]; then
            opaque_soft=1
            :
          else
            opaque_soft=0
          fi
          if [ "$pa" -ge 1 ]; then
            case "$next" in
              '' | ' ' | $'\t' | $'\n' | ';' | '|' | '&' | ')' | '<' | '>') ;;
              *) if [ "$pa" -eq 2 ]; then GIT_PARSE_ABORT=1; else glue_pending=1; fi ;;
            esac
          fi
        elif [ "$c" = '`' ]; then
          # バッククォートの置換。閉じの後ろから単独の | までは、前段の中身を再現できない
          if [ "$bt_open" -eq 1 ]; then
            pipe_opaque=1
            bt_open=0
            sub_close=$i
            prefix_ok=$bt_prefix
            if [ "$bt_assign" -ge 1 ]; then
              case "$next" in
                '' | ' ' | $'\t' | $'\n' | ';' | '|' | '&' | ')' | '<' | '>') ;;
                *) if [ "$bt_assign" -eq 2 ]; then GIT_PARSE_ABORT=1; else glue_pending=1; fi ;;
              esac
            fi
          else
            bt_assign=$asg_now
            bt_prefix=$prefix_ok
            prefix_ok=1
            bt_open=1
            pipe_opaque=0
          fi
          opaque_soft=0
        else
          # 次のコマンドへ進む区切り(; &)では、opaque を解除する
          pipe_opaque=0
          opaque_soft=0
        fi
        i=$((i + 1))
        ;;
      '$')
        if [ "$next" = '"' ]; then
          i=$((i + 1))
        elif [ "$next" = "'" ]; then
          # ANSI-C クォート $'...': 主要なエスケープを展開する
          intok=1
          i=$((i + 2))
          while [ "$i" -lt "$n" ]; do
            c=${s:i:1}
            if [ "$c" = "'" ]; then break; fi
            if [ "$c" = "\\" ]; then
              next=${s:i+1:1}
              case "$next" in
                n) tok+=$'\n'; i=$((i + 2)) ;;
                t) tok+=$'\t'; i=$((i + 2)) ;;
                r) tok+=$'\r'; i=$((i + 2)) ;;
                x)
                  body=""
                  j=$((i + 2))
                  while [ "${#body}" -lt 2 ] && [[ "${s:j:1}" =~ [0-9A-Fa-f] ]]; do body+=${s:j:1}; j=$((j + 1)); done
                  if [ -n "$body" ]; then printf -v op '%b' "\\x$body"; tok+="$op"; else tok+='\x'; fi
                  i=$j ;;
                [0-7])
                  body=""
                  j=$((i + 1))
                  while [ "${#body}" -lt 3 ] && [[ "${s:j:1}" =~ [0-7] ]]; do body+=${s:j:1}; j=$((j + 1)); done
                  printf -v op '%b' "\\0$body"
                  tok+="$op"
                  i=$j ;;
                *) tok+="$next"; i=$((i + 2)) ;;
              esac
              continue
            fi
            tok+="$c"
            i=$((i + 1))
          done
          i=$((i + 1))
        else
          tok+="$c"
          intok=1
          i=$((i + 1))
        fi
        ;;
      *)
        tok+="$c"
        intok=1
        i=$((i + 1))
        ;;
    esac
  done
  _gc_flush_seg
}

# GIT_CONFIG_KEY_n=core.hooksPath / GIT_CONFIG_PARAMETERS に hooksPath を含む代入は、-c と同じく hook を無効化できる
_gc_note_assignment() { # <VAR=value>
  case "$1" in
    GIT_CONFIG_KEY_*=*) if _gc_is_hookspath "${1#*=}"; then GIT_HOOKS_OVERRIDE=1; fi ;;
    GIT_CONFIG_PARAMETERS=*[Cc][Oo][Rr][Ee].[Hh][Oo][Oo][Kk][Ss][Pp][Aa][Tt][Hh]*) GIT_HOOKS_OVERRIDE=1 ;;
    # 設定ファイルの差し替え(中身に hooksPath を書ける)。/dev/null での無効化は hooksPath を設定しないので許可する
    GIT_CONFIG_GLOBAL=* | GIT_CONFIG_SYSTEM=*) if [ -n "${1#*=}" ] && [ "${1#*=}" != "/dev/null" ]; then GIT_HOOKS_OVERRIDE=1; fi ;;
    # HOME / XDG_CONFIG_HOME の差し替え(別の設定ファイルを読ませる)。その git 呼び出しだけに効くので、_gc_collect のローカル変数に印を付ける
    HOME=* | HOME+=* | XDG_CONFIG_HOME=* | XDG_CONFIG_HOME+=*) seg_override=1 ;;
    GIT_DIR=* | GIT_WORK_TREE=*) GIT_DIR_OVERRIDE=1 ;;
  esac
}

# 文字列に変数展開・コマンド置換があるか(シェルへ渡ると展開されて、静的には中身を再現できない)
_gc_has_expansion() { # <文字列>
  local re='[$][({A-Za-z_@*#?!0-9-]|`'
  [[ "$1" =~ $re ]]
}

# 大文字小文字を区別しないファイルシステム(macOS の APFS など)では BASH や GIT も実行できるので、小文字に揃える
_gc_lower() { # <文字列>: 結果を _GC_LOWER に入れる
  if [[ "$1" == *[A-Z]* ]]; then _GC_LOWER=$(printf '%s' "$1" | tr 'A-Z' 'a-z'); else _GC_LOWER=$1; fi
}
_GC_LOWER=""


# 呼び出し元の toks / k / nt を使い、コマンド位置(代入・予約語・ラッパーの後ろ)まで k を進める
# xargs を見つけたら、呼び出し元の xargs_seen / xargs_target(_gc_collect のローカル変数)に印を付ける
# (再帰呼び出しで上書きされないよう、グローバル変数にはしない)
_gc_command_start() {
  local t tw
  xargs_seen=0
  xargs_ph='{}'
  xargs_replace=0
  while [ "$k" -lt "$nt" ]; do
    t=${toks[k]}
    if [[ "$t" =~ ^[A-Za-z_][A-Za-z0-9_]*[+]?= ]]; then _gc_note_assignment "$t"; k=$((k + 1)); continue; fi
    # /usr/bin/env や ENV(大文字小文字を区別しないファイルシステム)も、env として扱う
    _gc_lower "${t##*/}"
    tw=$_GC_LOWER
    case "$tw" in
      time)
        k=$((k + 1))
        while [ "$k" -lt "$nt" ] && [ "${toks[k]}" = "-p" ]; do k=$((k + 1)); done
        continue ;;
      command | builtin | exec | nohup | setsid)
        k=$((k + 1))
        while [ "$k" -lt "$nt" ]; do
          case "${toks[k]}" in
            -a) if [ "$tw" = exec ]; then k=$((k + 2)); else k=$((k + 1)); fi ;;
            -[A-Za-z]*a) if [ "$tw" = exec ]; then k=$((k + 2)); else k=$((k + 1)); fi ;;
            -?* | --) k=$((k + 1)) ;;
            *) break ;;
          esac
        done
        continue ;;
      busybox)
        # busybox <applet> ...: applet(sh / xargs / env など)をコマンドとして扱う
        k=$((k + 1)); continue ;;
      '{' | '}' | '!' | if | then | else | elif | fi | while | until | do | done)
        k=$((k + 1)); continue ;;
      sudo | doas | env | nice | timeout | xargs | stdbuf | ionice)
        k=$((k + 1)); _gc_skip_wrapper_options "$tw"
        # xargs のオプションを読み飛ばした位置が、実行されるコマンドの先頭
        if [ "$tw" = xargs ]; then xargs_seen=1; xargs_target=$k; fi
        continue ;;
    esac
    break
  done
}

# 呼び出し元の toks / k / nt を使い、ラッパーのオプションを読み飛ばして k を進める
# 値を取るオプションはラッパーごとに異なる(例: -E は xargs では値を取るが sudo では取らない)
_gc_skip_wrapper_options() { # <ラッパー名>
  local wrapper="$1" t value_short="" value_long="" rest
  case "$wrapper" in
    sudo | doas)
      value_short=" -u -g -h -p -C -D -R -T -r -t -U "
      value_long=" --user --group --host --prompt --chdir --chroot --role --type --other-user --close-from --command-timeout " ;;
    env) value_short=" -u -C -S "; value_long=" --unset --chdir --split-string " ;;
    nice) value_short=" -n "; value_long=" --adjustment " ;;
    timeout) value_short=" -s -k "; value_long=" --signal --kill-after " ;;
    xargs)
      # -i / -l / -e と --replace / --max-lines / --eof の値は省略可能(次のトークンは値ではない)
      value_short=" -a -d -E -I -L -n -P -s "
      value_long=" --arg-file --delimiter --max-args --max-procs --max-chars " ;;
    stdbuf) value_short=" -i -o -e "; value_long=" --input --output --error " ;;
    ionice) value_short=" -c -n -p -P -u "; value_long=" --class --classdata --pid --pgid --uid " ;;
  esac
  local i ch flags
  while [ "$k" -lt "$nt" ]; do
    t=${toks[k]}
    if [ "$wrapper" = env ] && [[ "$t" =~ ^[A-Za-z_][A-Za-z0-9_]*[+]?= ]]; then _gc_note_assignment "$t"; k=$((k + 1)); continue; fi
    case "$t" in
      --) k=$((k + 1)); break ;;
      --replace=*) xargs_ph=${t#*=}; xargs_replace=1; k=$((k + 1)) ;;
      --replace) xargs_ph='{}'; xargs_replace=1; k=$((k + 1)) ;;
      --split-string=*) _gc_collect "${t#*=}" $((depth + 1)) "$cwd"; k=$((k + 1)) ;;
      --split-string) _gc_collect "${toks[k+1]-}" $((depth + 1)) "$cwd"; k=$((k + 2)) ;;
      --*=*) k=$((k + 1)) ;;
      --*)
        case "$value_long" in
          *" $t "*) k=$((k + 2)) ;;
          *) k=$((k + 1)) ;;
        esac ;;
      -?*)
        # 短いオプションの結合(-Eu など)。値を取る文字が末尾ならその値は次のトークン、途中なら残りが値(-uroot)
        flags=${t#-}
        k=$((k + 1))
        for ((i = 0; i < ${#flags}; i++)); do
          ch=${flags:i:1}
          # xargs の -I<文字列> / -i[<文字列>]: 置換モード(1 行 = 1 回の実行)で、{} の代わりに使う文字列
          if [ "$wrapper" = xargs ] && { [ "$ch" = I ] || [ "$ch" = i ]; }; then
            xargs_replace=1
            rest=${flags:i+1}
            if [ -n "$rest" ]; then
              xargs_ph=$rest
            elif [ "$ch" = I ]; then
              xargs_ph=${toks[k]-}
              k=$((k + 1))
            else
              xargs_ph='{}'
            fi
            break
          fi
          case "$value_short" in
            *" -$ch "*)
              if [ "$wrapper" = env ] && [ "$ch" = S ]; then
                if [ "$i" -eq $((${#flags} - 1)) ]; then _gc_collect "${toks[k]-}" $((depth + 1)) "$cwd"; k=$((k + 1)); else _gc_collect "${flags:i+1}" $((depth + 1)) "$cwd"; fi
              elif [ "$i" -eq $((${#flags} - 1)) ]; then
                k=$((k + 1))
              fi
              break ;;
          esac
        done ;;
      *) break ;;
    esac
  done
  if [ "$wrapper" = timeout ] && [ "$k" -lt "$nt" ]; then k=$((k + 1)); fi
}

# パイプで後段のシェルへ渡される前段 1 セグメントの内容を、_GC_PIPE_TEXT に入れる。
# 解析できるのは、単純な echo(オプション -n -e -E は可)と、引数なしの cat(heredoc / here-string の内容)だけ。
# それ以外(printf、グループ、ラッパー付き、ファイル引数付きの cat など)は、中身を正しく再現できないので、
# 検査できないものとして GIT_PARSE_ABORT=1 にする(fail-closed)。
# 引数なしの cat は入力をそのまま後段へ流すので、_GC_PIPE_CONTINUE=1 にして、さらに前段をさかのぼらせる。
_GC_PIPE_TEXT=""
_GC_PIPE_CONTINUE=0
# 前段の中身に変数展開・コマンド置換があって再現できなかったか(単に前段が再現できない形のときとは区別する)
_GC_PIPE_EXPANSION=0
# echo の引数を %b で解釈する前の生のテキスト(bash の echo は -e が無ければ解釈しないが、sh / dash の echo は解釈するので、両方を検査する)
_GC_PIPE_TEXT_RAW=""
# -c の文字列が、受け取った標準入力を使いうる形(シェル・source・eval・cat・read・/dev/stdin・{}・. など)かを判定する正規表現
# (シェル名などは単語の境界で判定する。hash の sh や category の cat には一致させない)
_GC_STDIN_USE_RE='(^|[^[:alnum:]_.-])(bash|sh|zsh|dash|ksh|csh|tcsh|fish|mksh|ash|ksh93|hush|rbash|rksh|busybox|source|eval|exec|cat|read|readarray|mapfile|xargs)($|[^[:alnum:]_-])|/dev/(stdin|fd)|/proc/|[{][}]|(^|[[:space:]])[.][[:space:]]|[$][@*]|[$][({]|`|(^|[;&|(])[[:space:]]*[$]'
_gc_pipe_source_text() { # <セグメント番号> (呼び出し元の segs / stdins を参照する)
  local idx="$1" first_token j text="" out nt
  local -a toks=()
  _GC_PIPE_TEXT=""
  _GC_PIPE_TEXT_RAW=""
  _GC_PIPE_CONTINUE=0
  _GC_PIPE_EXPANSION=0
  IFS=$GIT_CALL_SEP read -r -a toks <<<"${segs[idx]}" || true
  nt=${#toks[@]}
  first_token=${toks[0]-}
  j=1
  case "${first_token##*/}" in
    echo)
      while [[ "${toks[j]-}" =~ ^-[neE]+$ ]]; do j=$((j + 1)); done
      while [ "$j" -lt "$nt" ]; do
        # 変数展開・コマンド置換(単一引用符の中も、シェルへ渡れば展開される)は、中身を再現できない
        if _gc_has_expansion "${toks[j]//$'\x1d'/\$}"; then GIT_PARSE_ABORT=1; _GC_PIPE_EXPANSION=1; return 0; fi
        text="$text ${toks[j]}"
        j=$((j + 1))
      done
      _GC_PIPE_TEXT_RAW="${stdins[idx]-}"$'\n'"$text"
      if printf -v out '%b' "$text" 2>/dev/null; then text=$out; fi
      ;;
    cat)
      # 引数なし(または - / -u だけ)の cat は、入力をそのまま後段へ流す
      if [ "$nt" -ne 1 ] && ! { [ "$nt" -eq 2 ] && { [ "${toks[1]}" = "-" ] || [ "${toks[1]}" = "-u" ]; }; }; then GIT_PARSE_ABORT=1; return 0; fi
      # cat は入力をそのまま後段へ流す。heredoc / here-string の変数展開は、シェルが展開した結果を再現できない
      if _gc_has_expansion "${stdins[idx]//$'\x1d'/\$}"; then GIT_PARSE_ABORT=1; _GC_PIPE_EXPANSION=1; return 0; fi
      _GC_PIPE_CONTINUE=1
      ;;
    *)
      GIT_PARSE_ABORT=1
      return 0
      ;;
  esac
  _GC_PIPE_TEXT="${stdins[idx]-}"$'\n'"$text"
  if [ -z "$_GC_PIPE_TEXT_RAW" ]; then _GC_PIPE_TEXT_RAW=$_GC_PIPE_TEXT; fi
}

# xargs が入力から取り除く引用符・バックスラッシュを取り除く(1 つの引数として)。結果は _GC_UNQ に入れる
_GC_UNQ=""
_gc_xargs_unquote() { # <文字列>
  local in="$1" out="" q="" i=0 n=${#1} c
  while [ "$i" -lt "$n" ]; do
    c=${in:i:1}
    if [ "$q" = "'" ]; then
      if [ "$c" = "'" ]; then q=""; else out+="$c"; fi
    elif [ "$q" = '"' ]; then
      if [ "$c" = '"' ]; then q=""
      elif [ "$c" = "\\" ] && [ $((i + 1)) -lt "$n" ]; then i=$((i + 1)); out+="${in:i:1}"
      else out+="$c"; fi
    else
      case "$c" in
        "'" | '"') q=$c ;;
        "\\") i=$((i + 1)); out+="${in:i:1}" ;;
        *) out+="$c" ;;
      esac
    fi
    i=$((i + 1))
  done
  _GC_UNQ=$out
}

# 呼び出し元の toks / nt / xargs_target / xargs_replace / xargs_ph / depth / cwd を使い、xargs が <内容> を引数にして実行するコマンドを組み立てて検査する
_gc_xargs_build_and_collect() { # <内容>
  local content="$1" line value w quoted m text
  local -a lines=()
  content=${content//$'\x1d'/\$}
  if [ "$xargs_replace" -eq 1 ]; then
    # 置換モード: 1 行 = 1 回の実行。行の前後の空白と引用符・バックスラッシュを取り除いて、置換文字列を置き換える
    while IFS= read -r value || [ -n "$value" ]; do
      value=${value#"${value%%[![:space:]]*}"}
      value=${value%"${value##*[![:space:]]}"}
      if [ -n "$value" ]; then lines+=("$value"); fi
    done <<<"$content"
    for value in ${lines[@]+"${lines[@]}"}; do
      _gc_xargs_unquote "$value"
      line=""
      for ((m = xargs_target; m < nt; m++)); do
        w=${toks[m]}
        w=${w//"$xargs_ph"/$_GC_UNQ}
        quoted=${w//\'/\'\\\'\'}
        line="$line '$quoted'"
      done
      _gc_collect "$line" $((depth + 1)) "$cwd"
    done
  else
    # 通常モード: 内容を空白・タブ・改行で語に分けて末尾に足す(引用符・バックスラッシュはトークナイザが取り除く)。
    # 内容の ; | & < > ( ) は xargs にとってはただの文字なので、コマンドの区切りと解釈させない
    line=""
    for ((m = xargs_target; m < nt; m++)); do
      quoted=${toks[m]//\'/\'\\\'\'}
      line="$line '$quoted'"
    done
    text=${content//[;|&<>()]/ }
    _gc_collect "$line ${text//$'\n'/ }" $((depth + 1)) "$cwd"
  fi
}

# <コマンド文字列> <深さ> <作業ディレクトリ>
_gc_collect() {
  local cmd="$1" depth="$2" cwd="$3"
  cmd=${cmd//$'\x1e'/$'\n'}
  cmd=${cmd//$'\x1d'/\$}
  if [ "$depth" -gt 4 ]; then GIT_PARSE_ABORT=1; return 0; fi
  if [ "$depth" -gt 0 ]; then
    _GC_BUDGET=$((_GC_BUDGET - ${#cmd}))
    if [ "$_GC_BUDGET" -lt 0 ]; then GIT_PARSE_ABORT=1; return 0; fi
  fi
  _gc_tokenize "$cmd"
  local -a segs=() stdins=() pipeds=()
  local item seg_no=0
  for item in ${_GC_SEGMENTS[@]+"${_GC_SEGMENTS[@]}"}; do segs+=("$item"); done
  for item in ${_GC_STDIN[@]+"${_GC_STDIN[@]}"}; do stdins+=("$item"); done
  for item in ${_GC_PIPED[@]+"${_GC_PIPED[@]}"}; do pipeds+=("$item"); done

  local seg t base inner j a sub gdir stdin_text cur_no piped_idx shell_reads_stdin
  local cd_unknown=0 xargs_unknown_risky=0 xargs_seen=0 xargs_target=0 xargs_ph="{}" xargs_replace=0 xargs_before xargs_content xargs_content_raw xargs_idx xargs_risky xargs_base m script_lc seg_override=0
  local inherit_base=$_GC_HOME_INHERIT
  local -a toks rec
  for seg in ${segs[@]+"${segs[@]}"}; do
    # HOME= / XDG_CONFIG_HOME= の前置は、そのセグメントだけに効く(後続のセグメントへ漏らさない)
    _GC_HOME_INHERIT=$inherit_base
    seg_override=0
    cur_no=$seg_no
    stdin_text=${stdins[cur_no]-}
    seg_no=$((seg_no + 1))
    toks=()
    IFS=$GIT_CALL_SEP read -r -a toks <<<"$seg" || true
    local nt=${#toks[@]} k=0

    # 引用符内のコマンド置換($(...) / バッククォート)を再帰解析する
    for t in ${toks[@]+"${toks[@]}"}; do
      case "$t" in
        *'$('*) inner=${t#*'$('}; inner=${inner%)*}; _gc_collect "$inner" $((depth + 1)) "$cwd" ;;
        *'`'*) inner=${t#*'`'}; inner=${inner%'`'*}; _gc_collect "$inner" $((depth + 1)) "$cwd" ;;
      esac
    done

    # コマンド位置を探す(代入・予約語・ラッパーを飛ばす)
    _gc_command_start
    # HOME= / XDG_CONFIG_HOME= の前置があれば、このセグメントが実行する子シェル・eval の中の git にも効かせる
    if [ "$seg_override" -eq 1 ]; then _GC_HOME_INHERIT=1; fi
    # コマンドを伴わない代入(HOME=/x;)は、HOME が常に export されているので、以降のすべてのコマンドに効く
    if [ "$k" -ge "$nt" ] && [ "$seg_override" -eq 1 ]; then GIT_HOOKS_OVERRIDE=1; fi
    # 構文上の代入ではなく、組み込みコマンドや for で HOME / XDG_CONFIG_HOME(や、それを指す名前参照)を書き換える形も同様
    if [ "$k" -lt "$nt" ]; then
      case "${toks[k]}" in
        read | printf | mapfile | readarray | getopts | declare | local | typeset | export | for | select)
          for t in "${toks[@]:k+1}"; do
            case "${t#*=}" in HOME | XDG_CONFIG_HOME) GIT_HOOKS_OVERRIDE=1 ;; esac
            case "$t" in HOME | XDG_CONFIG_HOME | HOME=* | XDG_CONFIG_HOME=*) GIT_HOOKS_OVERRIDE=1 ;; esac
          done ;;
      esac
    fi

    # xargs が前段(単純な echo / 引数なしの cat。cat は透過なのでさらに前段へ)や here-string / heredoc の内容を、
    # 引数にして実行するコマンドを組み立てて検査する(-I / -i / --replace は 1 行 = 1 回)。
    # 前段を再現できない場合(ls | xargs rm など)は、検査も中止もしない。変数展開があって再現できない場合は、
    # git・シェル・env・ラッパーなど、実行を左右するコマンドが対象のときだけ中止する
    if [ "$xargs_seen" -eq 1 ]; then
      xargs_before=$GIT_PARSE_ABORT
      xargs_content=""
      xargs_content_raw=""
      xargs_risky=0
      xargs_unknown_risky=0
      # 実際に実行されるコマンド(ラッパーを飛ばした後。env -S などで残らなければ xargs の直後の語)
      if [ "$k" -lt "$nt" ]; then _gc_lower "${toks[k]}"; else _gc_lower "${toks[xargs_target]-}"; fi
      _gc_lower "${_GC_LOWER##*/}"
      xargs_base=$_GC_LOWER
      case "$xargs_base" in
        git | bash | sh | zsh | dash | ksh | csh | tcsh | fish | mksh | ash | ksh93 | hush | rbash | rksh | busybox | env | sudo | doas | eval | exec | command | builtin | nohup | setsid | stdbuf | ionice | nice | timeout | time | xargs)
          xargs_risky=1
          xargs_unknown_risky=1
          # git でも、hook を持たないサブコマンド(add / checkout / branch / status など)は、前段を再現できなくても止めない
          if [ "$xargs_base" = git ] && [ "$k" -lt "$nt" ]; then
            m=$((k + 1))
            while [ "$m" -lt "$nt" ]; do
              case "${toks[m]}" in
                -C | -c | --git-dir | --work-tree | --namespace | --super-prefix | --attr-source | --config-env) m=$((m + 2)) ;;
                -*) m=$((m + 1)) ;;
                *) break ;;
              esac
            done
            # サブコマンドが無い(前段から渡される)場合は、hook 対象かどうか分からないので止める側に倒す
            if [ "$m" -ge "$nt" ] || [[ "${toks[m]-}" == *"$xargs_ph"* ]] || _gc_is_hooked_subcommand "${toks[m]-}"; then :; else xargs_unknown_risky=0; fi
          fi ;;
      esac
      if [ "${pipeds[cur_no]-0}" != 0 ] && [ "$cur_no" -gt 0 ]; then
        xargs_idx=$cur_no
        while [ "${pipeds[xargs_idx]-0}" != 0 ] && [ "$xargs_idx" -gt 0 ]; do
          if [ "${pipeds[xargs_idx]}" = 2 ]; then
            # 前段が ( ... ) や置換で終わるコマンド: 再現できない
            xargs_content=""; xargs_content_raw=""
            if [ "$xargs_unknown_risky" -eq 1 ]; then GIT_PARSE_ABORT=1; fi
            break
          fi
          xargs_idx=$((xargs_idx - 1))
          _gc_pipe_source_text "$xargs_idx"
          if [ "$GIT_PARSE_ABORT" -ne "$xargs_before" ]; then
            xargs_content=""; xargs_content_raw=""
            # 展開があって再現できない前段は、実行を左右するコマンドなら止める。それ以外の再現できない前段は、
            # hook 対象のサブコマンドの git・シェルなど(xargs_unknown_risky)のときだけ止める(ls | xargs rm は止めない)
            if [ "$_GC_PIPE_EXPANSION" -eq 1 ] && [ "$xargs_risky" -eq 1 ]; then :
            elif [ "$xargs_unknown_risky" -eq 1 ]; then :
            else GIT_PARSE_ABORT=$xargs_before; fi
            break
          fi
          xargs_content="$xargs_content"$'\n'"$_GC_PIPE_TEXT"
          xargs_content_raw="$xargs_content_raw"$'\n'"$_GC_PIPE_TEXT_RAW"
          if [ "$_GC_PIPE_CONTINUE" -eq 0 ]; then break; fi
        done
      elif [ -n "$stdin_text" ]; then
        if _gc_has_expansion "${stdin_text//$'\x1d'/\$}"; then
          if [ "$xargs_risky" -eq 1 ]; then GIT_PARSE_ABORT=1; fi
        else
          xargs_content=$stdin_text
          xargs_content_raw=$stdin_text
        fi
      fi
      if [ -n "$xargs_content" ] && [ "$GIT_PARSE_ABORT" -eq 0 ]; then
        _gc_xargs_build_and_collect "$xargs_content"
        if [ "$xargs_content_raw" != "$xargs_content" ]; then _gc_xargs_build_and_collect "$xargs_content_raw"; fi
      fi
    fi
    if [ "$k" -ge "$nt" ]; then continue; fi

    base=${toks[k]##*/}
    _gc_lower "$base"
    base=$_GC_LOWER
    case "$base" in
      cd | pushd | popd)
        j=$((k + 1))
        cd_unknown=0
        if [ "$base" = popd ]; then cwd="?"; fi
        while [ "$j" -lt "$nt" ]; do
          a=${toks[j]}
          case "$a" in
            -P | -L | -e | -@ | --) j=$((j + 1)) ;;
            # pushd -n はディレクトリを移動せずスタックだけを変える。実際の作業ディレクトリは変わらないが、追わない
            -n) cd_unknown=1; j=$((j + 1)) ;;
            *) break ;;
          esac
        done
        if [ "$j" -lt "$nt" ]; then
          # 変数・~・- を含む移動先は解決できない("?")。pushd / popd も、戻り先を追わないので同様
          cwd=$(_gc_join_dir "$cwd" "${toks[j]}")
          if [ "$cd_unknown" -eq 1 ]; then cwd="?"; fi
        else
          # 引数なしの cd は $HOME、引数なしの pushd はスタックの入れ替え
          cwd="?"
        fi
        ;;
      bash | sh | zsh | dash | ksh | csh | tcsh | fish | mksh | ash | ksh93 | hush | rbash | rksh)
        # シェルが呼ばれたら、引数に関わらず、here-string / heredoc / パイプで渡された内容を検査する
        # (bash /dev/stdin、bash -s arg、bash --rcfile F など、スクリプトを標準入力から読む形は多く、引数からは判定しきれない)。
        # ただし -c の文字列がシェル・source・eval・cat・/dev/stdin・{} などを使わないときは、標準入力を引き継がないので検査しない
        shell_has_c=0
        shell_c_script=""
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do
          a=${toks[j]}
          if [[ "$a" =~ ^-[A-Za-z]*c[A-Za-z]*$ ]]; then
            shell_has_c=1
            if [ $((j + 1)) -lt "$nt" ]; then
              shell_c_script=${toks[j+1]}
              _gc_collect "$shell_c_script" $((depth + 1)) "$cwd"
            fi
            break
          fi
          case "$a" in
            -o | +o | -O | +O | --rcfile | --init-file) j=$((j + 2)); continue ;;
          esac
          j=$((j + 1))
        done
        shell_reads_stdin=1
        if [ "$shell_has_c" -eq 1 ] && [ -n "$shell_c_script" ]; then
          _gc_lower "${shell_c_script//$'\x1d'/\$}"
          script_lc=$_GC_LOWER
          if ! [[ "$script_lc" =~ $_GC_STDIN_USE_RE ]]; then shell_reads_stdin=0; fi
        fi
        if [ "$shell_reads_stdin" -eq 1 ]; then
          if [ -n "$stdin_text" ]; then
            # here-string / heredoc に変数展開・コマンド置換があると、シェルが展開した結果は静的には再現できない
            if _gc_has_expansion "${stdin_text//$'\x1d'/\$}"; then GIT_PARSE_ABORT=1; else _gc_collect "$stdin_text" $((depth + 1)) "$cwd"; fi
          fi
          # パイプで渡された前段の内容(echo "..." | bash など)。再現できない前段は検査できないものとして止める
          piped_idx=$cur_no
          while [ "${pipeds[piped_idx]-0}" != 0 ] && [ "$piped_idx" -gt 0 ] && [ "$GIT_PARSE_ABORT" -eq 0 ]; do
            # 前段が ( ... ) のサブシェルのときは、中身を再現できない
            if [ "${pipeds[piped_idx]}" = 2 ]; then GIT_PARSE_ABORT=1; break; fi
            piped_idx=$((piped_idx - 1))
            _gc_pipe_source_text "$piped_idx"
            if [ "$GIT_PARSE_ABORT" -eq 1 ]; then break; fi
            _gc_collect "$_GC_PIPE_TEXT" $((depth + 1)) "$cwd"
            if [ "$_GC_PIPE_TEXT_RAW" != "$_GC_PIPE_TEXT" ]; then _gc_collect "$_GC_PIPE_TEXT_RAW" $((depth + 1)) "$cwd"; fi
            if [ "$_GC_PIPE_CONTINUE" -eq 0 ]; then break; fi
          done
        fi
        ;;
      export | declare | typeset | readonly | local)
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do _gc_note_assignment "${toks[j]}"; j=$((j + 1)); done
        # export した HOME 等は後続のコマンドにも効く
        if [ "$seg_override" -eq 1 ]; then GIT_HOOKS_OVERRIDE=1; fi
        ;;
      eval)
        inner=""
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do inner="$inner ${toks[j]}"; j=$((j + 1)); done
        _gc_collect "$inner" $((depth + 1)) "$cwd"
        # eval の中の cd / pushd / popd は、以降のコマンドの作業ディレクトリを変える(追わない)
        if [[ "$inner" =~ (^|[^[:alnum:]_])(cd|pushd|popd)($|[^[:alnum:]_-]) ]]; then cwd="?"; fi
        ;;
      git)
        gdir=$cwd
        # HOME= / XDG_CONFIG_HOME= の前置は、この git 呼び出しの設定ファイルを差し替える
        # GIT_DIR= / GIT_WORK_TREE= の代入があると、対象リポジトリを特定できない
        if [ "$GIT_DIR_OVERRIDE" -eq 1 ]; then gdir="?"; fi
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do
          a=${toks[j]}
          case "$a" in
            -C) gdir=$(_gc_join_dir "$gdir" "${toks[j+1]-}"); j=$((j + 2)) ;;
            -c)
              if _gc_is_hookspath "${toks[j+1]-}"; then GIT_HOOKS_OVERRIDE=1; fi
              j=$((j + 2)) ;;
            --config-env)
              if _gc_is_hookspath "${toks[j+1]-}"; then GIT_HOOKS_OVERRIDE=1; fi
              j=$((j + 2)) ;;
            --config-env=*)
              if _gc_is_hookspath "${a#*=}"; then GIT_HOOKS_OVERRIDE=1; fi
              j=$((j + 1)) ;;
            --git-dir | --work-tree) gdir="?"; j=$((j + 2)) ;;
            --git-dir=* | --work-tree=*) gdir="?"; j=$((j + 1)) ;;
            --namespace | --super-prefix | --attr-source) j=$((j + 2)) ;;
            -*) j=$((j + 1)) ;;
            *) break ;;
          esac
        done
        sub=${toks[j]-}
        # HOME= / XDG_CONFIG_HOME= の差し替えは、この呼び出しが検証 hook を持つサブコマンドのときだけ、hook の無効化とみなす
        # (HOME=/tmp/h git status && git commit のように、後続の呼び出しへは広げない)
        if { [ "$seg_override" -eq 1 ] || [ "$_GC_HOME_INHERIT" -eq 1 ]; } && _gc_is_hooked_subcommand "$sub"; then GIT_HOOKS_OVERRIDE=1; fi
        if [ "$sub" = config ]; then
          # 読み取り・削除系以外で core.hooksPath を指定する書き込みは、hook の無効化とみなす
          local cfg_read=0 cfg_hit=0 cfg_first=1 m
          for ((m = j + 1; m < nt; m++)); do
            case "${toks[m]}" in
              --get | --get-all | --get-regexp | --list | -l | --unset | --unset-all) cfg_read=1 ;;
              # 値を取るオプションの値は、位置引数(サブコマンド・キー)と数えない
              -f | --file | --blob | --type | --default | --comment) m=$((m + 1)) ;;
              -*) ;;
              *)
                # git 2.46 以降のサブコマンド(get / list / unset など)は、config 直後の最初の位置引数のときだけ読み取り
                if [ "$cfg_first" -eq 1 ]; then
                  cfg_first=0
                  case "${toks[m]}" in get | get-all | get-regexp | list | unset | unset-all) cfg_read=1 ;; esac
                fi
                if _gc_is_hookspath "${toks[m]}"; then cfg_hit=1; fi ;;
            esac
          done
          if [ "$cfg_hit" -eq 1 ] && [ "$cfg_read" -eq 0 ]; then GIT_HOOKS_OVERRIDE=1; fi
        fi
        if [ -n "$sub" ]; then
          rec=("$gdir" "$sub")
          j=$((j + 1))
          while [ "$j" -lt "$nt" ]; do rec+=("${toks[j]}"); j=$((j + 1)); done
          local IFS=$GIT_CALL_SEP
          GIT_CALLS+=("${rec[*]}")
        fi
        ;;
    esac
  done
  _GC_HOME_INHERIT=$inherit_base
}

git_calls_collect() { # <コマンド文字列>
  GIT_CALLS=()
  GIT_HOOKS_OVERRIDE=0
  GIT_PARSE_ABORT=0
  GIT_DIR_OVERRIDE=0
  _GC_HOME_INHERIT=0
  _GC_BUDGET=40000
  # パーサの内部記号(0x1d / 0x1e / 0x1f)が入力に含まれると、引用符や区切りの判定を狂わせられる。通常のコマンドには現れないので止める
  if [[ "$1" == *$'\x1d'* || "$1" == *$'\x1e'* || "$1" == *$'\x1f'* ]]; then GIT_PARSE_ABORT=1; fi
  if [ "$GIT_PARSE_ABORT" -eq 0 ]; then _gc_collect "$1" 0 "."; fi
  # 展開が複雑すぎて検査できない場合は、通さずにブロックする(fail-closed)
  if [ "$GIT_PARSE_ABORT" -eq 1 ]; then
    echo "[ブロック] コマンドの展開が複雑すぎる(ネストが深い、または展開結果が大きい)ため検査できません。コマンドを分けて実行してください。" >&2
    exit 2
  fi
}

# 呼び出し 1 件を fields 配列(グローバル GIT_FIELDS)へ展開する
git_call_fields() { # <call>
  GIT_FIELDS=()
  IFS=$GIT_CALL_SEP read -r -a GIT_FIELDS <<<"$1" || true
}
