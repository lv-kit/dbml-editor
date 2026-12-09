#!/bin/bash
# PreToolUse/Bash: git の検証 hook を飛ばす操作(--no-verify、commit -n、core.hooksPath の書き換え)をブロックする。
#
# 設計: コマンド文字列を解釈して迂回を追わない。引用符の中身を除き、; & | と改行で区切った
# git の呼び出し 1 つごとに、正規表現で判定するだけにする。次の迂回は止められない(既知の限界)。
#   bash -c "git commit --no-verify"、変数経由の引数、別名(alias)、別の Bash 呼び出しで設定した環境変数など
# 実行時の検証は .githooks(pre-commit / pre-push)と GitHub の branch protection が担う。
set -euo pipefail
LC_ALL=C
export LC_ALL

HOOK_DIR="${BASH_SOURCE[0]%/*}"
# shellcheck source=lib/fail-closed.sh
source "$HOOK_DIR/lib/fail-closed.sh"

hook_require_jq block-no-verify
INPUT=$(cat)
CMD=$(hook_input_field block-no-verify "$INPUT" '.tool_input.command // empty')
[ -z "$CMD" ] && exit 0

block() { # <理由>
  echo "[ブロック] $1" >&2
  echo "検証が失敗する場合は原因を修正してからコミットしてください（正本: .cursorrules）。" >&2
  exit 2
}

# 引用符(単一・二重)の中身を空にし、改行を ; に揃える。複数行にまたがる引用も扱うため、改行は一度 \001 にする
# 正規化: まず \\(エスケープしたバックスラッシュの組)を除く(偶数個で終わる行の次の行は、行継続ではなく別のコマンド)。
# 次に、行継続(バックスラッシュ + 改行)は行をつなぐ。残ったバックスラッシュは、シェルが取り除くので除く
# (git \config や core.hooks\Path は、git には config / core.hooksPath として届く)。改行は \001 に一度置き換える
CMD_JOINED=$(printf '%s' "$CMD" | tr '\n' '\001' | sed -E $'s/\\\\\\\\//g; s/\\\\\001//g')
STRIPPED=$(printf '%s' "$CMD_JOINED" | sed -E "s/'[^']*'//g; s/\"[^\"]*\"//g" | tr -d '\\' | tr '\001' ';')
RAW_LOWER=$(printf '%s' "$CMD_JOINED" | tr -d '\\' | tr '\001' ' ' | tr 'A-Z' 'a-z')

# 引用符で囲んだ設定値(git -c "core.hooksPath=...")と環境変数は、引用符を除く前の文字列で調べる
if printf '%s' "$RAW_LOWER" | grep -Eq '(^|[[:space:]])-c[[:space:]]*["'"'"']?core\.hookspath'; then
  block "git -c core.hooksPath による hook の無効化は禁止です。"
fi
if printf '%s' "$RAW_LOWER" | grep -Eq '(^|[[:space:]])--config-env[[:space:]=]*["'"'"']?core\.hookspath'; then
  block "git --config-env による core.hooksPath の差し替えは禁止です。"
fi
if printf '%s' "$RAW_LOWER" | grep -Eq 'git_config_(key_[0-9]+|parameters)=["'"'"']?[^[:space:]]*hookspath'; then
  block "GIT_CONFIG_* による core.hooksPath の差し替えは禁止です。"
fi

# 区切りごとに、git を含む呼び出しを判定する
while IFS= read -r seg; do
  # git の語(パス付きも可)が無い区切りは対象外
  printf '%s' "$seg" | grep -Eiq '(^|[[:space:]/\\])git([[:space:]]|$)' || continue

  # --no-verify(省略形 --no-v 以降)。引数の位置を問わず、git のどのサブコマンドでも止める
  if printf '%s' "$seg" | grep -Eiq '(^|[[:space:]])--no-v(e|er|eri|erif|erify)?([[:space:]=]|$)'; then
    block "--no-verify による検証 hook の回避は禁止です。"
  fi
  # git commit の -n(--no-verify の短縮形)。-nm や -anm のように他のフラグと結合した形も止める
  if printf '%s' "$seg" | grep -Eiq '(^|[[:space:]/\\])git([[:space:]]+(-[Cc][[:space:]]*[^[:space:]]+|--?[A-Za-z][^[:space:]]*))*[[:space:]]+commit([[:space:]]|$)' &&
    printf '%s' "$seg" | grep -Eq '[[:space:]]-[A-Za-mo-z]*n[A-Za-z]*([[:space:]]|$)'; then
    block "git commit -n(--no-verify)による検証 hook の回避は禁止です。"
  fi
  # git config: core.hooksPath の変更・削除と、core セクションの削除・改名を止める。
  # 拒否する形を列挙せず、許可する形を限定する。読み取りの形(場所・形式のオプション、読み取り操作、名前 1 つ)に
  # 完全に一致するときだけ許可し、core.hooksPath に触れるそれ以外の git config はすべて拒否する。
  read -r -a seg_words <<<"$seg" || true
  # git の位置やグローバルオプションは解釈しない。区切りの中で、最初に語として完全一致する config の後ろを、引数として判定する
  cfg_at=-1
  for ((i = 0; i < ${#seg_words[@]}; i++)); do
    if [ "${seg_words[i]}" = config ]; then cfg_at=$i; break; fi
  done
  if [ "$cfg_at" -ge 0 ]; then
      cfg_args=("${seg_words[@]:cfg_at+1}")
      has_hookspath=0
      has_section_op=0
      has_core=0
      allowed=1
      names=0
      for w in ${cfg_args[@]+"${cfg_args[@]}"}; do
        lw=$(printf '%s' "$w" | tr 'A-Z' 'a-z')
        # 名前の後ろの語は、-で始まっていても値(git は名前の後ろをオプションとして解釈しない)なので、読み取りの形ではない
        if [ "$names" -ge 1 ]; then allowed=0; fi
        case "$lw" in
          *hookspath*) has_hookspath=1; names=$((names + 1)) ;;
        esac
        case "$lw" in
          remove-section | rename-section | --remove-section | --rename-section) has_section_op=1 ;;
          core) has_core=1 ;;
        esac
        case "$lw" in
          # 場所・形式・読み取りのオプションと操作だけが、読み取りの形に含まれる
          --global | --local | --system | --worktree | --show-origin | --show-scope | --type=* | -z | --null | --name-only | --includes | --no-includes | --bool | --int | --path | --get | --get-all | --get-regexp | --get-urlmatch | --list | -l | get | list | --all | --regexp | --show-names | --value=*) ;;
          *hookspath*) ;;
          *) allowed=0 ;;
        esac
      done
      if [ "$has_section_op" -eq 1 ] && [ "$has_core" -eq 1 ]; then
        block "git config による core セクションの削除・改名(core.hooksPath の削除を含む)は禁止です。"
      fi
      if [ "$has_hookspath" -eq 1 ] && { [ "$allowed" -eq 0 ] || [ "$names" -ne 1 ]; }; then
        block "git config による core.hooksPath の変更・削除は禁止です(許可するのは、名前 1 つの読み取りだけ)。"
      fi
  fi
done < <(printf '%s\n' "$STRIPPED" | tr ';&|' '\n\n\n')

exit 0
