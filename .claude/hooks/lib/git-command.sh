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

_gc_join_dir() { # <基準> <追加>
  case "$2" in
    /*) printf '%s' "$2" ;;
    *) if [ "$1" = "." ]; then printf '%s' "$2"; else printf '%s/%s' "$1" "$2"; fi ;;
  esac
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
  local seg_stdin="" hd_text="" hd_pos pipe_pending=0 prev seg_has_hd=0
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
        seg+=("$tok")
      fi
    fi
    tok=""
    intok=0
  }
  _gc_flush_seg() {
    _gc_flush_tok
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
        tok+="$body"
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
              '"' | "\\" | '$' | '`') tok+="$next"; i=$((i + 2)); continue ;;
            esac
          fi
          tok+="$c"
          i=$((i + 1))
        done
        i=$((i + 1))
        ;;
      "\\")
        if [ "$next" = $'\n' ]; then
          :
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
        if [ "$intok" -eq 0 ]; then
          rest=${s:i}
          body=${rest%%$'\n'*}
          i=$((i + ${#body}))
        else
          tok+="$c"
          i=$((i + 1))
        fi
        ;;
      '>' | '<')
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
        _gc_flush_seg
        # 単独の | は次のコマンドへ出力を渡す(|| は含まない)
        if [ "$c" = "|" ]; then
          prev=""
          if [ "$i" -gt 0 ]; then prev=${s:i-1:1}; fi
          if [ "$next" != "|" ] && [ "$prev" != "|" ]; then pipe_pending=1; fi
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
  esac
}

# 呼び出し元の toks / k / nt を使い、コマンド位置(代入・予約語・ラッパーの後ろ)まで k を進める
_gc_command_start() {
  local t
  while [ "$k" -lt "$nt" ]; do
    t=${toks[k]}
    if [[ "$t" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; then _gc_note_assignment "$t"; k=$((k + 1)); continue; fi
    case "$t" in
      time)
        k=$((k + 1))
        while [ "$k" -lt "$nt" ] && [ "${toks[k]}" = "-p" ]; do k=$((k + 1)); done
        continue ;;
      '{' | '}' | '!' | if | then | else | elif | fi | while | until | do | done | command | builtin | exec | nohup | setsid)
        k=$((k + 1)); continue ;;
      sudo | doas | env | nice | timeout | xargs | stdbuf | ionice)
        k=$((k + 1)); _gc_skip_wrapper_options "$t"; continue ;;
    esac
    break
  done
}

# 呼び出し元の toks / k / nt を使い、ラッパーのオプションを読み飛ばして k を進める
_gc_skip_wrapper_options() { # <ラッパー名>
  local wrapper="$1" t
  while [ "$k" -lt "$nt" ]; do
    t=${toks[k]}
    if [ "$wrapper" = env ] && [[ "$t" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; then _gc_note_assignment "$t"; k=$((k + 1)); continue; fi
    case "$t" in
      -u | -g | -h | -p | -C | -D | -R | -T | -r | -t | -U | -n | -I | -L | -P | -s | -d | -E | -c | -k | --signal)
        k=$((k + 2)) ;;
      -*) k=$((k + 1)) ;;
      *) break ;;
    esac
  done
  if [ "$wrapper" = timeout ] && [ "$k" -lt "$nt" ]; then k=$((k + 1)); fi
}

# printf の書式を展開する。フィールド幅・精度に 4 桁以上の数(または * に渡す 4 桁以上の引数)があると、
# 巨大な文字列を作って hook が長時間止まる(タイムアウトは rc=2 にならず、後ろの保護対象コマンドが通る)。
# そのため、大きな数は 1 に置き換えてから展開する(引数が 200 個を超える場合は検査できないものとして中止する)。
# 結果は _GC_PRINTF_OUT に入れ、展開できなければ 1 を返す。
_GC_PRINTF_OUT=""
_gc_printf_expand() { # <書式> <引数...>
  local format="$1" arg
  local -a args=()
  shift
  local wide='(%[^a-zA-Z%]*)[0-9]{4,}' number='^[[:space:]]*[-+]?([0-9]+|0[xX][0-9a-fA-F]+)[[:space:]]*$' count=0
  while [[ "$format" =~ $wide ]]; do
    format=${format/"${BASH_REMATCH[0]}"/"${BASH_REMATCH[1]}1"}
  done
  # * は幅・精度を引数から取る。10 進・16 進・符号付き・先頭空白など形式を問わず、数値風の引数はすべて 1 にする
  # (書式は引数を使い切るまで繰り返されるので、引数の数にも上限を設ける)
  for arg in "$@"; do
    count=$((count + 1))
    if [ "$count" -gt 200 ]; then GIT_PARSE_ABORT=1; return 1; fi
    if [[ "$format" == *"*"* ]] && [[ "$arg" =~ $number ]]; then args+=(1); else args+=("$arg"); fi
  done
  if [ "${#args[@]}" -gt 0 ]; then
    printf -v _GC_PRINTF_OUT -- "$format" "${args[@]}" 2>/dev/null
  else
    printf -v _GC_PRINTF_OUT -- "$format" 2>/dev/null
  fi
}

# パイプ前段 1 セグメントが、後段のシェルへ渡す文字列を作る(printf は書式、echo は -e 相当のエスケープを展開)
# 呼び出し元の segs / stdins を参照する(動的スコープ)
# 結果は _GC_PIPE_TEXT に入れる(サブシェルにすると GIT_PARSE_ABORT などの状態が失われる)
_GC_PIPE_TEXT=""
_gc_pipe_source_text() { # <セグメント番号>
  local idx="$1" first_token j text="" out k nt
  local -a toks=() fargs=()
  IFS=$GIT_CALL_SEP read -r -a toks <<<"${segs[idx]}" || true
  nt=${#toks[@]}
  k=0
  # 先頭の代入・予約語・ラッパー(command / env / nice -n 5 / sudo -u root など)を飛ばして、実際のコマンドを見つける
  _gc_command_start
  first_token=${toks[k]-}
  j=$((k + 1))
  case "${first_token##*/}" in
    printf)
      if [ "${toks[j]-}" = "--" ]; then j=$((j + 1)); fi
      while [ "$j" -lt "$nt" ]; do fargs+=("${toks[j]}"); j=$((j + 1)); done
      if [ "${#fargs[@]}" -gt 0 ]; then
        text=${fargs[*]}
        if _gc_printf_expand "${fargs[@]}"; then text=$_GC_PRINTF_OUT; fi
      fi
      ;;
    echo)
      while [[ "${toks[j]-}" =~ ^-[neE]+$ ]]; do j=$((j + 1)); done
      while [ "$j" -lt "$nt" ]; do text="$text ${toks[j]}"; j=$((j + 1)); done
      if printf -v out '%b' "$text" 2>/dev/null; then text=$out; fi
      ;;
    *)
      while [ "$j" -lt "$nt" ]; do text="$text ${toks[j]}"; j=$((j + 1)); done
      ;;
  esac
  # 空白の連続は意味を変えずに圧縮する(printf の幅指定などで膨らんだ空白でトークナイザを遅くしない。切り詰めは後ろのコマンドを見失うので行わない)
  text=${text//$'\t'/ }
  while [[ "$text" == *"  "* ]]; do text=${text//  / }; done
  _GC_PIPE_TEXT="${stdins[idx]-}"$'\n'"$text"
}

# <コマンド文字列> <深さ> <作業ディレクトリ>
_gc_collect() {
  local cmd="$1" depth="$2" cwd="$3"
  cmd=${cmd//$'\x1e'/$'\n'}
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

  local seg t base inner j a sub gdir stdin_text cur_no piped_text piped_idx group_start group_end group_open m nest
  local -a toks rec
  for seg in ${segs[@]+"${segs[@]}"}; do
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
    if [ "$k" -ge "$nt" ]; then continue; fi

    base=${toks[k]##*/}
    case "$base" in
      cd)
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do
          a=${toks[j]}
          case "$a" in
            -P | -L | -e | -@ | --) j=$((j + 1)) ;;
            *) break ;;
          esac
        done
        if [ "$j" -lt "$nt" ]; then
          a=${toks[j]}
          case "$a" in
            - | '~'* | '$'*) ;;
            *) cwd=$(_gc_join_dir "$cwd" "$a") ;;
          esac
        fi
        ;;
      bash | sh | zsh | dash | ksh)
        # here-string / heredoc で渡された本文はシェルが実行する
        if [ -n "$stdin_text" ]; then _gc_collect "$stdin_text" $((depth + 1)) "$cwd"; fi
        # パイプで渡された場合は、前段の標準入力と引数(echo "..." | bash 等)をスクリプトとして扱う
        # (多段パイプは、パイプで繋がる前段をすべてさかのぼる)
        piped_idx=$cur_no
        while [ "${pipeds[piped_idx]-0}" = 1 ] && [ "$piped_idx" -gt 0 ]; do
          group_end=$((piped_idx - 1))
          group_start=$group_end
          case "${segs[group_end]}" in
            '}') group_open='{' ;;
            'done') group_open='for while until' ;;
            'fi') group_open='if' ;;
            'esac') group_open='case' ;;
            *) group_open='' ;;
          esac
          if [ -n "$group_open" ]; then
            # 同じ終端語が現れるたびに深さを増やし、開始語で減らして、対応する開始位置を探す
            nest=0
            for ((m = group_end - 1; m >= 0; m--)); do
              if [ "${segs[m]}" = "${segs[group_end]}" ]; then
                nest=$((nest + 1))
              else
                case " $group_open " in
                  *" ${segs[m]%%"$GIT_CALL_SEP"*} "*)
                    if [ "$nest" -eq 0 ]; then group_start=$m; break; fi
                    nest=$((nest - 1)) ;;
                esac
              fi
            done
          fi
          for ((m = group_start; m <= group_end; m++)); do
            _gc_pipe_source_text "$m"
            _gc_collect "$_GC_PIPE_TEXT" $((depth + 1)) "$cwd"
          done
          piped_idx=$group_start
        done
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do
          a=${toks[j]}
          if [[ "$a" =~ ^-[A-Za-z]*c[A-Za-z]*$ ]] && [ $((j + 1)) -lt "$nt" ]; then
            _gc_collect "${toks[j+1]}" $((depth + 1)) "$cwd"
            break
          fi
          j=$((j + 1))
        done
        ;;
      export | declare | typeset | readonly | local)
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do _gc_note_assignment "${toks[j]}"; j=$((j + 1)); done
        ;;
      eval)
        inner=""
        j=$((k + 1))
        while [ "$j" -lt "$nt" ]; do inner="$inner ${toks[j]}"; j=$((j + 1)); done
        _gc_collect "$inner" $((depth + 1)) "$cwd"
        ;;
      git)
        gdir=$cwd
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
            --git-dir | --work-tree | --namespace | --super-prefix | --attr-source) j=$((j + 2)) ;;
            -*) j=$((j + 1)) ;;
            *) break ;;
          esac
        done
        sub=${toks[j]-}
        if [ "$sub" = config ]; then
          # 読み取り・削除系以外で core.hooksPath を指定する書き込みは、hook の無効化とみなす
          local cfg_read=0 cfg_hit=0 cfg_first=1 m
          for ((m = j + 1; m < nt; m++)); do
            case "${toks[m]}" in
              --get | --get-all | --get-regexp | --list | -l | --unset | --unset-all | --show-origin | --default) cfg_read=1 ;;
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
}

git_calls_collect() { # <コマンド文字列>
  GIT_CALLS=()
  GIT_HOOKS_OVERRIDE=0
  GIT_PARSE_ABORT=0
  _GC_BUDGET=40000
  _gc_collect "$1" 0 "."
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
