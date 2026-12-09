#!/bin/bash
# PreToolUse/Bash: git の検証フック(pre-commit 等)を飛ばす指定をブロックする
# 対象: --no-verify(省略形含む)、git commit の -n(-nm など結合フラグ含む)、-c core.hooksPath の上書き
# git のグローバルオプション(-C, -c)や && ; | / bash -c 経由も、コマンドをトークン分割して判定する。
set -euo pipefail
LC_ALL=C
export LC_ALL

HOOK_DIR="${BASH_SOURCE[0]%/*}"
# shellcheck source=lib/fail-closed.sh
source "$HOOK_DIR/lib/fail-closed.sh"
# shellcheck source=lib/git-command.sh
source "$HOOK_DIR/lib/git-command.sh"

hook_require_jq block-no-verify
INPUT=$(cat)
CMD=$(hook_input_field block-no-verify "$INPUT" '.tool_input.command // empty')
[ -z "$CMD" ] && exit 0

# 検証フックを持つサブコマンド
is_hooked_subcommand() {
  case "$1" in
    commit | push | merge | pull | rebase | cherry-pick | revert | am) return 0 ;;
  esac
  return 1
}

# git commit で値を取る長いオプション(次のトークンは値であってフラグではない)
commit_long_option_takes_value() {
  case "$1" in
    --message | --file | --author | --date | --reuse-message | --reedit-message | --fixup | --squash | --template | --cleanup | --pathspec-from-file | --trailer)
      return 0 ;;
  esac
  return 1
}

# --no-verify の省略形(--no-v 以上)か
is_no_verify_option() {
  local name="${1%%=*}"
  [ "${#name}" -ge 6 ] && [[ "--no-verify" == "$name"* ]]
}

# git commit の結合短縮フラグ(-nm, -anm など)に n が含まれるか。値を取るフラグ以降は値なので見ない
short_cluster_has_n() { # <引数> : 0=含む / 1=含まない / 2=末尾が値取りフラグ(次トークンを読み飛ばす)
  local flags="${1#-}" i ch
  for ((i = 0; i < ${#flags}; i++)); do
    ch=${flags:i:1}
    case "$ch" in
      n) return 0 ;;
      m | F | C | c | t)
        if [ "$i" -eq $((${#flags} - 1)) ]; then return 2; fi
        return 1 ;;
      u | S) return 1 ;;
    esac
  done
  return 1
}

block() {
  echo "[ブロック] $1 は禁止です。pre-commit 等の検証をスキップしないでください。" >&2
  echo "検証が失敗する場合は原因を修正してからコミットしてください（正本: .cursorrules）。" >&2
  exit 2
}

git_calls_collect "$CMD"

for call in ${GIT_CALLS[@]+"${GIT_CALLS[@]}"}; do
  git_call_fields "$call"
  sub=${GIT_FIELDS[1]-}
  is_hooked_subcommand "$sub" || continue

  if [ "$GIT_HOOKS_OVERRIDE" -eq 1 ]; then block "git -c core.hooksPath による hook の無効化"; fi

  nfields=${#GIT_FIELDS[@]}
  idx=2
  while [ "$idx" -lt "$nfields" ]; do
    arg=${GIT_FIELDS[idx]}
    idx=$((idx + 1))
    case "$arg" in
      --) break ;;
      --*)
        if is_no_verify_option "$arg"; then block "--no-verify"; fi
        if [ "$sub" = commit ] && [[ "$arg" != *=* ]] && commit_long_option_takes_value "$arg"; then idx=$((idx + 1)); fi
        ;;
      -?*)
        if [ "$sub" = commit ]; then
          rc=0
          short_cluster_has_n "$arg" || rc=$?
          if [ "$rc" -eq 0 ]; then block "git commit -n(--no-verify)"; fi
          if [ "$rc" -eq 2 ]; then idx=$((idx + 1)); fi
        fi
        ;;
    esac
  done
done
exit 0
