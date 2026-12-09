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
STRIPPED=$(printf '%s' "$CMD" | tr '\n' '\001' | sed -E "s/'[^']*'//g; s/\"[^\"]*\"//g" | tr '\001' ';')
RAW_LOWER=$(printf '%s' "$CMD" | tr 'A-Z' 'a-z')

# 引用符で囲んだ設定値(git -c "core.hooksPath=...")と環境変数は、引用符を除く前の文字列で調べる
if printf '%s' "$RAW_LOWER" | grep -Eq '(^|[[:space:]])-c[[:space:]]*["'"'"']?core\.hookspath'; then
  block "git -c core.hooksPath による hook の無効化は禁止です。"
fi
if printf '%s' "$RAW_LOWER" | grep -Eq 'git_config_(key_[0-9]+|parameters)=["'"'"']?[^[:space:]]*hookspath'; then
  block "GIT_CONFIG_* による core.hooksPath の差し替えは禁止です。"
fi

# 区切りごとに、git を含む呼び出しを判定する
while IFS= read -r seg; do
  # git の語(パス付きも可)が無い区切りは対象外
  printf '%s' "$seg" | grep -Eq '(^|[[:space:]/])git([[:space:]]|$)' || continue

  # --no-verify(省略形 --no-v 以降)。引数の位置を問わず、git のどのサブコマンドでも止める
  if printf '%s' "$seg" | grep -Eiq '(^|[[:space:]])--no-v[a-z-]*'; then
    block "--no-verify による検証 hook の回避は禁止です。"
  fi
  # git commit の -n(--no-verify の短縮形)。-nm や -anm のように他のフラグと結合した形も止める
  if printf '%s' "$seg" | grep -Eq '(^|[[:space:]/])git([[:space:]]+(-[Cc][[:space:]]*[^[:space:]]+|--?[A-Za-z][^[:space:]]*))*[[:space:]]+commit([[:space:]]|$)' &&
    printf '%s' "$seg" | grep -Eq '[[:space:]]-[A-Za-mo-z]*n[A-Za-z]*([[:space:]]|$)'; then
    block "git commit -n(--no-verify)による検証 hook の回避は禁止です。"
  fi
  # git config による core.hooksPath の書き換え(読み取りと --unset は許可)
  if printf '%s' "$seg" | grep -Eiq '[[:space:]]config([[:space:]]|$)' && printf '%s' "$seg" | grep -Eiq 'hookspath'; then
    if ! printf '%s' "$seg" | grep -Eq '[[:space:]](--get|--get-all|--get-regexp|--list|-l|--unset|--unset-all|get|list|unset)([[:space:]]|$)'; then
      block "git config による core.hooksPath の書き換えは禁止です。"
    fi
  fi
done < <(printf '%s\n' "$STRIPPED" | tr ';&|' '\n\n\n')

exit 0
